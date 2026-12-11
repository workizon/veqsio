import { and, eq, isNull } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../../db'
import { uploadFile } from '../../storage/service'
import { sniff } from '../rest/avatars'
import { diffSummary } from '../../pages/diff'
import { nextPosition } from '../../pages/tree'
import { PAGE_IMAGE_MAX_BYTES, imageNameFromKey, pageImageScope, pageImageUrl } from '../../pages/images'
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
export function resolveBody(body: string, pictureUrls: Map<string, string>, titleToId: Map<string, number>, children: { id: number; title: string }[] = []): { body: string; broken: number } {
  let broken = 0
  let b = body.replace(/\]\(attachment:([^)\s]+)\)/g, (m, enc: string) => {
    let name = enc; try { name = decodeURI(enc) } catch { /* keep */ }
    const url = pictureUrls.get(name)
    return url ? `](${url})` : m
  })
  // a picture that could not be stored becomes its alt text
  b = b.replace(/!\[([^\]]*)\]\(attachment:[^)]*\)/g, (_, alt: string) => (alt ? `*[image: ${alt}]*` : ''))
  b = b.split(CHILDREN).join(children.length ? children.map((c) => `- [${c.title.replace(/([\[\]])/g, '\\$1')}](/pages/${c.id})`).join('\n') : '').replace(/\n{3,}/g, '\n\n')
  b = b.replace(/\[([^\]]*)\]\(veqsio-page:([^)\s]+)\)/g, (_, label: string, enc: string) => {
    let t = enc; try { t = decodeURIComponent(enc) } catch { /* keep */ }
    const id = titleToId.get(t.toLowerCase())
    if (id) return `[${label}](/pages/${id})`
    broken++
    return label
  })
  return { body: b.length > MAX_BODY ? b.slice(0, MAX_BODY) : b, broken }
}

export async function importWiki(exp: WikiExport, opts: { userId: number; projectId: number | null; parentId: number | null }): Promise<WikiImportReport> {
  const report: WikiImportReport = { source: exp.source, pages: 0, pictures: 0, skippedFiles: [], warnings: [], brokenLinks: 0, notes: exp.notes ?? [] }
  const ordered = orderPages(exp.pages)
  const idOfKey = new Map<string, number>()
  const titleToId = new Map<string, number>()
  const created: { page: WikiPage; id: number }[] = []
  const scope = opts.projectId === null ? isNull(schema.pages.projectId) : eq(schema.pages.projectId, opts.projectId)

  for (const p of ordered) {
    const parentId = (p.parentKey && idOfKey.get(p.parentKey)) || opts.parentId
    const title = p.title.slice(0, 255)
    const id = await db.transaction(async (tx) => {
      const siblings = await tx.select({ position: schema.pages.position }).from(schema.pages)
        .where(and(scope, parentId ? eq(schema.pages.parentId, parentId) : isNull(schema.pages.parentId)))
      const [row] = await tx.insert(schema.pages).values({ projectId: opts.projectId, parentId: parentId ?? null, title, body: '', authorId: opts.userId, updatedBy: opts.userId, position: nextPosition(siblings) }).returning({ id: schema.pages.id })
      return row.id
    })
    idOfKey.set(p.key, id)
    if (!titleToId.has(title.toLowerCase())) titleToId.set(title.toLowerCase(), id)
    created.push({ page: p, id })
  }

  for (const { page, id } of created) {
    const urls = new Map<string, string>()
    for (const pic of page.pictures) {
      const mime = pic.bytes.length <= PAGE_IMAGE_MAX_BYTES ? sniff(pic.bytes.subarray(0, 16)) : null
      if (!mime) { report.warnings.push({ page: page.title, message: `The picture "${pic.name}" was skipped (not PNG, JPEG, GIF or WebP, or over 10 MB)` }); continue }
      const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]
      const up = await uploadFile(pageImageScope(id), 'images', pic.bytes, `x.${ext}`, mime)
      const name = imageNameFromKey(up.storageKey)
      if (name) { urls.set(pic.name, pageImageUrl(id, name)); report.pictures++ }
    }
    const kids = created.filter((x) => idOfKey.get(x.page.parentKey ?? '') === id).map((x) => ({ id: x.id, title: x.page.title }))
    const r = resolveBody(page.body, urls, titleToId, kids)
    report.brokenLinks += r.broken
    await db.transaction(async (tx) => {
      await tx.update(schema.pages).set({ body: r.body }).where(eq(schema.pages.id, id))
      await tx.insert(schema.pageVersions).values({ pageId: id, version: 1, title: page.title.slice(0, 255), body: r.body, authorId: opts.userId, addedLines: diffSummary('', r.body).added, removedLines: 0 })
    })
    for (const f of page.skippedFiles) report.skippedFiles.push({ page: page.title, file: f })
    for (const w of page.warnings) report.warnings.push({ page: page.title, message: w })
    report.pages++
  }
  return report
}
