import { readZip, ZipError, type ZipEntry } from './zip'
import { parseDocument, deepAll, find, els, text, type XElement } from './xml-tree'
import { convertStorage } from './confluence-convert'
import type { WikiExport, WikiPage, WikiPicture } from './model'

/**
 * Reads a Confluence space export (Space tools -> Content tools -> Export -> XML): a ZIP with `entities.xml` and `attachments/<pageId>/<attachmentId>/<version>`.
 * Only the current version of each page is imported (history stays in Confluence). Pictures are kept, other attachments are listed in the report.
 */
const IMAGE = /\.(png|jpe?g|gif|webp)$/i

const prop = (o: XElement, name: string) => els(o, 'property').find((p) => p.attrs.name === name)
const propText = (o: XElement, name: string) => { const p = prop(o, name); return p ? text(p).trim() : '' }
const propRef = (o: XElement, name: string) => { const p = prop(o, name); const id = p && find(p, 'id'); return id ? text(id).trim() : '' }
const idOf = (o: XElement) => { const id = find(o, 'id'); return id ? text(id).trim() : '' }

export function readConfluenceExport(zip: Buffer): WikiExport {
  const entries = readZip(zip)
  const ent = entries.find((e) => /(^|\/)entities\.xml$/.test(e.name))
  if (!ent) throw new ZipError('entities.xml not found: this is not a Confluence XML space export')
  const xml = ent.read().toString('utf8')

  // Only Page, BodyContent and Attachment objects are parsed; the rest of entities.xml (users, spaces, labels, …) is skipped cheaply.
  const pages = new Map<string, { title: string; parent: string; status: string; historic: boolean }>()
  const bodies = new Map<string, string>() // page id -> storage body
  const atts: { id: string; pageId: string; title: string; version: number; original: string; status: string }[] = []
  for (const chunk of xml.split(/(?=<object class=")/)) {
    const m = /^<object class="(Page|BodyContent|Attachment)"/.exec(chunk)
    if (!m) continue
    const obj = deepAll(parseDocument(chunk.replace(/<\/object>[\s\S]*$/, '</object>')), 'object')[0]
    if (!obj) continue
    if (m[1] === 'Page') {
      pages.set(idOf(obj), { title: propText(obj, 'title'), parent: propRef(obj, 'parent'), status: propText(obj, 'contentStatus'), historic: !!propRef(obj, 'originalVersion') })
    } else if (m[1] === 'BodyContent') {
      const pid = propRef(obj, 'content')
      if (pid && propText(obj, 'bodyType') !== '1') bodies.set(pid, propText(obj, 'body'))
    } else {
      atts.push({ id: idOf(obj), pageId: propRef(obj, 'content'), title: propText(obj, 'title'), version: Number(propText(obj, 'attachmentVersion') || propText(obj, 'version') || 1), original: propRef(obj, 'originalVersion'), status: propText(obj, 'contentStatus') })
    }
  }

  const files = new Map<string, ZipEntry[]>() // "<pageId>/<attachmentId>" -> version files
  for (const e of entries) {
    const f = /^attachments\/(\d+)\/(\d+)\/(\d+)$/.exec(e.name)
    if (f) { const k = `${f[1]}/${f[2]}`; (files.get(k) ?? files.set(k, []).get(k)!).push(e) }
  }
  const newest = (pageId: string, ids: string[]): ZipEntry | undefined => {
    const all = ids.flatMap((i) => files.get(`${pageId}/${i}`) ?? [])
    return all.sort((a, b) => Number(b.name.split('/').pop()) - Number(a.name.split('/').pop()))[0]
  }

  const out: WikiPage[] = []
  const live = (id: string) => { const p = pages.get(id); return !!p && !p.historic && p.status !== 'deleted' && p.status !== 'draft' && !!p.title }
  for (const [id, p] of pages) {
    if (!live(id)) continue
    const conv = convertStorage(bodies.get(id) ?? '')
    const pictures: WikiPicture[] = []
    const skipped: string[] = []
    const warnings = [...conv.warnings]
    const own = atts.filter((a) => a.pageId === id && a.status !== 'deleted' && !a.original) // newer versions point back at the original
    for (const a of own) {
      const file = newest(id, [a.id, ...atts.filter((b) => b.original === a.id).map((b) => b.id)])
      if (!IMAGE.test(a.title)) { skipped.push(a.title); continue }
      if (!file) { warnings.push(`The file "${a.title}" is missing in the export`); continue }
      if (conv.pictures.includes(a.title)) pictures.push({ name: a.title, bytes: file.read() })
    }
    const missing = conv.pictures.filter((n) => !pictures.some((x) => x.name === n))
    for (const n of missing) if (!own.some((a) => a.title === n)) warnings.push(`The picture "${n}" is not in the export`)
    out.push({ key: id, title: p.title, parentKey: p.parent && live(p.parent) ? p.parent : null, body: conv.markdown, pictures, skippedFiles: skipped, warnings })
  }
  return { source: 'confluence', space: null, pages: out }
}
