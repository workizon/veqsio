import { readZip, ZipError, type ZipEntry } from './zip'
import { parseDocument, deepAll, find, els, text, type XElement } from './xml-tree'
import { convertStorage } from './confluence-convert'
import type { WikiExport, WikiFile, WikiPage, WikiPicture } from './model'

/**
 * Reads a Confluence space export (Space tools -> Content tools -> Export -> XML): a ZIP with `entities.xml` and `attachments/<pageId>/<attachmentId>/<version>`.
 * Only the current version of each page is imported (history stays in Confluence). Pictures go into the pages, other files are attached to them.
 * Pages that are restricted in Confluence (directly or through a parent) are marked, so that the import does not publish them.
 */
const IMAGE = /\.(png|jpe?g|gif|webp)$/i

const prop = (o: XElement, name: string) => els(o, 'property').find((p) => p.attrs.name === name)
const propText = (o: XElement, name: string) => { const p = prop(o, name); return p ? text(p).trim() : '' }
const propRef = (o: XElement, name: string) => { const p = prop(o, name); const id = p && find(p, 'id'); return id ? text(id).trim() : '' }
const idOf = (o: XElement) => { const id = find(o, 'id'); return id ? text(id).trim() : '' }

/** What both ways of reading Confluence (the XML export and the REST API) hand to `buildPage`. */
export interface ConfluencePage { id: string; title: string; parentKey: string | null; position?: number; storage: string; restricted: boolean }
export interface ConfluenceFile { id: string; name: string; version: number; size: number; load: () => Promise<Buffer> }

export function buildPage(p: ConfluencePage, files: ConfluenceFile[], spaceKey: string): WikiPage {
  const conv = convertStorage(p.storage, { spaceKey: spaceKey || undefined })
  const pictures: WikiPicture[] = []
  const attached: WikiFile[] = []
  const warnings = [...conv.warnings]
  for (const a of files) {
    if (conv.pictures.includes(a.name) && IMAGE.test(a.name)) {
      pictures.push({ name: a.name, key: `${a.id}:${a.version}`, load: a.load })
    } else {
      attached.push({ name: a.name, key: a.id, version: a.version, size: a.size, load: a.load })
    }
  }
  for (const n of conv.pictures) if (!files.some((a) => a.name === n)) warnings.push(`The picture "${n}" is not in the export`)
  return { key: p.id, title: p.title, parentKey: p.parentKey, position: p.position, restricted: p.restricted, body: conv.markdown, pictures, files: attached, skippedFiles: [], warnings }
}

/** Order among siblings as in Confluence; pages without a position keep their order at the end. */
export const byPosition = (a: { position?: number }, b: { position?: number }) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER)

export function readConfluenceExport(zip: Buffer): WikiExport {
  const entries = readZip(zip)
  const ent = entries.find((e) => /(^|\/)entities\.xml$/.test(e.name))
  if (!ent) {
    if (entries.some((e) => /(^|\/)index\.html$/.test(e.name))) throw new ZipError('This is an HTML export of Confluence. Export the space as XML instead.')
    throw new ZipError('entities.xml not found: this is not a Confluence XML space export')
  }
  const xml = ent.read().toString('utf8')

  // Only the object classes needed are parsed; the rest of entities.xml (users, labels, …) is skipped cheaply.
  const pages = new Map<string, { title: string; parent: string; status: string; historic: boolean; position?: number }>()
  const bodies = new Map<string, string>() // page id -> storage body
  const atts: { id: string; pageId: string; title: string; version: number; original: string; status: string }[] = []
  const viewRestricted = new Set<string>()
  let spaceKey = ''
  let blogs = 0
  for (const chunk of xml.split(/(?=<object class=")/)) {
    const m = /^<object class="(Page|BlogPost|BodyContent|Attachment|Space|ContentPermissionSet)"/.exec(chunk)
    if (!m) continue
    const end = chunk.lastIndexOf('</object>')
    if (end < 0) continue
    const obj = deepAll(parseDocument(chunk.slice(0, end + 9)), 'object')[0]
    if (!obj) continue
    if (m[1] === 'Page') {
      const position = propText(obj, 'position')
      pages.set(idOf(obj), { title: propText(obj, 'title'), parent: propRef(obj, 'parent'), status: propText(obj, 'contentStatus'), historic: !!propRef(obj, 'originalVersion'), position: position ? Number(position) : undefined })
    } else if (m[1] === 'BlogPost') {
      if (!propRef(obj, 'originalVersion') && propText(obj, 'contentStatus') === 'current') blogs++
    } else if (m[1] === 'Space') {
      spaceKey ||= propText(obj, 'key')
    } else if (m[1] === 'ContentPermissionSet') {
      const owner = propRef(obj, 'owningContent')
      if (owner && propText(obj, 'type').toLowerCase() === 'view') viewRestricted.add(owner)
    } else if (m[1] === 'BodyContent') {
      const pid = propRef(obj, 'content')
      if (pid && propText(obj, 'bodyType') !== '1') bodies.set(pid, propText(obj, 'body'))
    } else {
      atts.push({ id: idOf(obj), pageId: propRef(obj, 'content') || propRef(obj, 'containerContent'), title: propText(obj, 'title') || propText(obj, 'fileName'), version: Number(propText(obj, 'attachmentVersion') || propText(obj, 'version') || 1), original: propRef(obj, 'originalVersion'), status: propText(obj, 'contentStatus') })
    }
  }

  const files = new Map<string, ZipEntry[]>() // "<pageId>/<attachmentId>" -> version files
  for (const e of entries) {
    const f = /^(?:[^/]+\/)?attachments\/(\d+)\/(\d+)\/(\d+)$/.exec(e.name)
    if (f) { const k = `${f[1]}/${f[2]}`; (files.get(k) ?? files.set(k, []).get(k)!).push(e) }
  }
  const versionOf = (e: ZipEntry) => Number(e.name.split('/').pop())
  const newest = (pageId: string, ids: string[]): ZipEntry | undefined => ids.flatMap((i) => files.get(`${pageId}/${i}`) ?? []).sort((a, b) => versionOf(b) - versionOf(a))[0]

  const restricted = (id: string) => { // a restriction on any ancestor (imported or not) applies
    const seen = new Set<string>()
    for (let x = id; x && !seen.has(x); x = pages.get(x)?.parent ?? '') { if (viewRestricted.has(x)) return true; seen.add(x) }
    return false
  }
  const out: WikiPage[] = []
  const live = (id: string) => { const p = pages.get(id); return !!p && !p.historic && p.status !== 'deleted' && p.status !== 'draft' && !!p.title }
  for (const [id, p] of pages) {
    if (!live(id)) continue
    const own: ConfluenceFile[] = []
    const missing: string[] = []
    for (const a of atts.filter((a) => a.pageId === id && a.status !== 'deleted' && !a.original && a.title)) { // newer versions point back at the original
      const file = newest(id, [a.id, ...atts.filter((b) => b.original === a.id).map((b) => b.id)])
      if (file) own.push({ id: a.id, name: a.title, version: versionOf(file), size: file.size, load: async () => file.read() })
      else missing.push(a.title)
    }
    const page = buildPage({ id, title: p.title, parentKey: p.parent && live(p.parent) ? p.parent : null, position: p.position, storage: bodies.get(id) ?? '', restricted: restricted(id) }, own, spaceKey)
    page.skippedFiles.push(...missing)
    for (const n of missing) page.warnings.push(`The file "${n}" is missing in the export`)
    out.push(page)
  }
  out.sort(byPosition)
  const notes = blogs ? [`${blogs} blog post(s) are not imported`] : []
  return { source: 'confluence', space: spaceKey || null, pages: out, notes, refSpace: spaceKey || 'unknown' }
}
