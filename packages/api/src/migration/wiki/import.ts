import { unpublishHidden } from '../../pages/publish'
import { and, eq, isNull } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../../db'
import { uploadFile } from '../../storage/service'
import { sniff } from '../rest/avatars'
import { diffSummary } from '../../pages/diff'
import { nextPosition } from '../../pages/tree'
import { PAGE_IMAGE_MAX_BYTES, imageNameFromKey, pageImageScope, pageImageUrl } from '../../pages/images'
import { addAttachments, adopt, findRefs, imageRef, restrictToImporter, saveRef, type ExistingPage } from './rerun'
import { CHILDREN, type WikiExport, type WikiPage } from './model'

export interface WikiImportReport {
  source: string
  pages: number
  pictures: number
  /** files that stay behind (not pictures) */
  skippedFiles: { page: string; file: string }[]
  /** per page, things that were not converted */
  warnings: { page: string; message: string }[]
  /** `veqsio-page:` links whose target is not in the export (shown as plain text) */
  brokenLinks: number
  /** about the export as a whole */
  notes: string[]
  /** repeated imports: pages whose text changed, pages left as they are, and pages kept because they were edited here */
  updated: number
  unchanged: number
  kept: number
  /** pages that are new (preview: would be created) */
  created: number
  /** files attached to pages (preview: would be considered) */
  attachments: number
  /** pages that only the importing administrator can see, because the source restricted them */
  restricted: number
  titles: string[]
  cancelled?: boolean
}
export interface WikiImportOptions {
  userId: number
  projectId: number | null
  parentId: number | null
  /** convert and compare only, write nothing */
  dryRun?: boolean
  onProgress?: (done: number, total: number) => Promise<void> | void
  isCancelled?: () => Promise<boolean>
}

const MAX_BODY = 200_000

/** Pages in parent-first order; a parent that is missing or would make a cycle turns the page into a top-level one. */
export function orderPages(pages: WikiPage[]): WikiPage[] {
  const byKey = new Map(pages.map((p) => [p.key, p]))
  const done = new Set<string>(); const out: WikiPage[] = []
  const visit = (p: WikiPage, trail: Set<string>) => {
    if (done.has(p.key)) return
    const parent = p.parentKey ? byKey.get(p.parentKey) : undefined
    if (parent && !trail.has(parent.key)) visit(parent, new Set([...trail, p.key]))
    done.add(p.key); out.push(p)
  }
  for (const p of pages) visit(p, new Set())
  return out
}

/** Replaces the placeholders the converters leave: picture references and links to other imported pages. Pure. */
export function resolveBody(body: string, pictureUrls: Map<string, string>, titleToId: Map<string, number>, children: { id: number; title: string }[] = []): { body: string; broken: number; truncated?: boolean } {
  let broken = 0
  let b = body.replace(/\]\(attachment:([^)\s]+)\)/g, (m, enc: string) => {
    let name = enc; try { name = decodeURI(enc) } catch { /* keep */ }
    const url = pictureUrls.get(name)
    return url ? `](${url})` : m
  })
  // a picture that could not be stored becomes its alt text
  b = b.replace(/!\[([^\]]*)\]\(attachment:[^)]*\)/g, (_, alt: string) => (alt ? `*[image: ${alt}]*` : ''))
  // and a link to a file that could not be stored keeps its label
  b = b.replace(/\[((?:\\.|[^\]\\])*)\]\(attachment:[^)\s]*\)/g, '$1')
  b = b.split(CHILDREN).join(children.length ? children.map((c) => `- [${c.title.replace(/([\[\]])/g, '\\$1')}](/pages/${c.id})`).join('\n') : '').replace(/\n{3,}/g, '\n\n')
  b = b.replace(/\[((?:\\.|[^\]\\])*)\]\(veqsio-page:([^)\s]+)\)/g, (_, label: string, enc: string) => {
    let t = enc; try { t = decodeURIComponent(enc) } catch { /* keep */ }
    const id = titleToId.get(t.toLowerCase())
    if (id) return `[${label}](/pages/${id})`
    broken++
    return label
  })
  return { body: b.length > MAX_BODY ? b.slice(0, MAX_BODY) : b, broken, ...(b.length > MAX_BODY ? { truncated: true } : {}) }
}

export async function importWiki(exp: WikiExport, opts: WikiImportOptions): Promise<WikiImportReport> {
  const report: WikiImportReport = { source: exp.source, pages: 0, pictures: 0, skippedFiles: [], warnings: [], brokenLinks: 0, notes: [...(exp.notes ?? [])], updated: 0, unchanged: 0, kept: 0, created: 0, attachments: 0, restricted: 0, titles: [] }
  const ordered = orderPages(exp.pages)
  const ns = exp.refSpace ? `${opts.projectId ?? 'ws'}:${exp.refSpace}` : null
  const existing: Map<string, ExistingPage> = ns ? await findRefs(exp.source, ns, ordered.map((p) => p.key), opts.projectId) : new Map()
  const idOfKey = new Map<string, number>()
  const titleToId = new Map<string, number>()
  const scope = opts.projectId === null ? isNull(schema.pages.projectId) : eq(schema.pages.projectId, opts.projectId)
  const restricted = ordered.filter((p) => p.restricted).length
  if (restricted) report.notes.push(`${restricted} page(s) are restricted in the source. Only you (and administrators) will see them: set their restrictions again in Veqsio.`)
  if (ns && opts.projectId === null) report.notes.push('Workspace pages are visible to every signed-in user. Space permissions of the source are not imported: choose a project to limit who can read them.')

  if (opts.dryRun) {
    for (const [i, p] of ordered.entries()) titleToId.set(p.title.slice(0, 255).toLowerCase(), titleToId.get(p.title.slice(0, 255).toLowerCase()) ?? i + 1)
    for (const p of ordered) {
      const e = existing.get(p.key)
      if (!e) report.created++
      else if (e.edited || e.archived) report.kept++
      else report.updated++
      report.pictures += p.pictures.length
      report.attachments += p.files?.length ?? 0
      report.brokenLinks += resolveBody(p.body, new Map(), titleToId).broken
      addPageNotes(report, p)
    }
    report.pages = ordered.length
    report.restricted = restricted
    report.titles = ordered.slice(0, 50).map((p) => p.title)
    return report
  }

  const todo: { page: WikiPage; id: number; before: ExistingPage | null }[] = []
  for (const p of ordered) {
    if (await opts.isCancelled?.()) { report.cancelled = true; break }
    const title = p.title.slice(0, 255)
    const before = existing.get(p.key) ?? null
    let id = before?.id
    if (id === undefined) {
      const parentId = (p.parentKey && idOfKey.get(p.parentKey)) || opts.parentId
      id = await db.transaction(async (tx) => {
        const siblings = await tx.select({ position: schema.pages.position }).from(schema.pages)
          .where(and(scope, parentId ? eq(schema.pages.parentId, parentId) : isNull(schema.pages.parentId)))
        const [row] = await tx.insert(schema.pages).values({ projectId: opts.projectId, parentId: parentId ?? null, title, body: '', authorId: opts.userId, updatedBy: opts.userId, position: nextPosition(siblings) }).returning({ id: schema.pages.id })
        // in the same transaction: a restricted page is never visible, not even for a moment
        if (p.restricted) await restrictToImporter(tx, row.id, opts.userId)
        if (ns) await saveRef(tx, exp.source, 'wiki_page', `${ns}:${p.key}`, row.id, adopt(1, !!p.restricted))
        return row.id
      })
    } else if (p.restricted && !before!.restricted) {
      await restrictToImporter(db, id, opts.userId) // newly restricted in the source
      await unpublishHidden(id)
      await saveRef(db, exp.source, 'wiki_page', `${ns}:${p.key}`, id, adopt(before!.importedVersion, true))
      before!.restricted = true
    }
    idOfKey.set(p.key, id)
    if (!titleToId.has(title.toLowerCase())) titleToId.set(title.toLowerCase(), id)
    todo.push({ page: p, id, before })
  }

  let done = 0
  for (const { page, id, before } of todo) {
    if (await opts.isCancelled?.()) { report.cancelled = true; break }
    await opts.onProgress?.(done++, todo.length)
    const title = page.title.slice(0, 255)
    try {
      if (before && (before.edited || before.archived)) {
        report.kept++
        report.warnings.push({ page: title, message: before.archived ? 'Archived in Veqsio: left as it is' : 'Edited in Veqsio since the last import: the text was left as it is' })
      }
      const keep = !!before && (before.edited || before.archived)
      const urls = new Map<string, string>()
      if (!keep) {
        for (const pic of page.pictures) {
          const refId = ns && pic.key ? `${ns}:${page.key}:${pic.key}` : null
          const known = refId ? await imageRef(exp.source, refId, id) : null
          if (known) { urls.set(pic.name, pageImageUrl(id, known)); continue }
          let bytes: Buffer
          try { bytes = pic.load ? await pic.load() : pic.bytes! }
          catch (e) { report.warnings.push({ page: title, message: `The picture "${pic.name}" could not be read (${reason(e)})` }); continue }
          const mime = bytes.length <= PAGE_IMAGE_MAX_BYTES ? sniff(bytes.subarray(0, 16)) : null
          if (!mime) { report.warnings.push({ page: title, message: `The picture "${pic.name}" was skipped (not PNG, JPEG, GIF or WebP, or over 10 MB)` }); continue }
          const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]
          const up = await uploadFile(pageImageScope(id), 'images', bytes, `x.${ext}`, mime).catch(() => null)
          if (!up) { report.warnings.push({ page: title, message: `The picture "${pic.name}" could not be stored` }); continue }
          const name = imageNameFromKey(up.storageKey)
          if (name) {
            urls.set(pic.name, pageImageUrl(id, name)); report.pictures++
            if (refId) await saveRef(db, exp.source, 'wiki_image', refId, id, name)
          }
        }
      }
      if (page.files?.length && !before?.archived) {
        const a = await addAttachments({ source: exp.source, ns, pageId: id, projectId: opts.projectId, userId: opts.userId, files: page.files })
        report.attachments += a.added
        for (const [n, url] of a.urls) if (!urls.has(n)) urls.set(n, url)
        for (const w of a.warnings) report.warnings.push({ page: title, message: w })
      }
      if (!keep) {
        // the titles of restricted children must not appear in a page that more people can read
        const kids = todo.filter((x) => !x.page.restricted && idOfKey.get(x.page.parentKey ?? '') === id).map((x) => ({ id: x.id, title: x.page.title }))
        const r = resolveBody(page.body, urls, titleToId, kids)
        report.brokenLinks += r.broken
        if (r.truncated) report.warnings.push({ page: title, message: `The text is longer than ${MAX_BODY} characters and was cut off` })
        const outcome = await db.transaction(async (tx) => {
          const [row] = await tx.select({ body: schema.pages.body, title: schema.pages.title, version: schema.pages.version }).from(schema.pages).where(eq(schema.pages.id, id)).for('update')
          if (before && row.body === r.body && row.title === title) return 'unchanged' as const
          if (before && row.version !== before.importedVersion) return 'kept' as const // saved while the import was running
          const version = before ? row.version + 1 : 1
          await tx.update(schema.pages).set({ title, body: r.body, version, updatedBy: opts.userId, updatedAt: new Date() }).where(eq(schema.pages.id, id))
          const d = diffSummary(row.body, r.body)
          await tx.insert(schema.pageVersions).values({ pageId: id, version, title, body: r.body, authorId: opts.userId, addedLines: d.added, removedLines: d.removed })
          if (ns) await saveRef(tx, exp.source, 'wiki_page', `${ns}:${page.key}`, id, adopt(version, !!(page.restricted || before?.restricted)))
          return before ? 'updated' as const : 'created' as const
        })
        report[outcome]++
      }
      addPageNotes(report, page)
      report.pages++
    } catch (e) {
      console.error(`[wiki import] page ${id} failed:`, e)
      report.warnings.push({ page: title, message: 'This page could not be imported; run the import again' })
    }
  }
  report.restricted = todo.filter((x) => x.page.restricted).length
  report.titles = todo.slice(0, 50).map((x) => x.page.title)
  return report
}

const reason = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : 'unknown error')
function addPageNotes(report: WikiImportReport, p: WikiPage) {
  for (const f of p.skippedFiles) report.skippedFiles.push({ page: p.title, file: f })
  for (const w of p.warnings) report.warnings.push({ page: p.title, message: w })
}
