import { readZip, ZipError, type ZipEntry } from './zip'
import { CHILDREN, type WikiExport, type WikiPage, type WikiPicture } from './model'

/**
 * A ZIP of Markdown files (a zipped folder): Outline, BookStack, Wiki.js and GitBook exports, an Obsidian vault or a docs folder, and the Markdown
 * export of Notion. The folder tree becomes the page tree: `Folder.md` or `Folder/index.md` (or README.md, _index.md) is the page of its folder; a folder
 * without such a file becomes an empty page that lists its children. Relative links between files become links between pages, relative pictures
 * are uploaded. Notion's ` <32 hex characters>` suffix in file names is removed.
 */
const IMAGE = /\.(png|jpe?g|gif|webp)$/i
const MD = /\.(md|markdown)$/i
const INDEX = /^(index|readme|_index)\.(md|markdown)$/i
const NOTION_ID = /\s+[0-9a-f]{32}$/i

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const stem = (p: string) => baseOf(p).replace(/\.[^.]+$/, '')
const clean = (s: string) => s.replace(NOTION_ID, '').trim()

/** Resolves `ref` (as written in a file in `dir`) to a path inside the archive; null for URLs and for paths that leave it. */
export function resolveRef(dir: string, ref: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('#') || ref.startsWith('//')) return null
  let r = ref.split('#')[0].split('?')[0]
  try { r = decodeURIComponent(r) } catch { /* keep as written */ }
  if (!r) return null
  const parts = (r.startsWith('/') ? [] : dir ? dir.split('/') : []) as string[]
  for (const seg of r.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') { if (!parts.length) return null; parts.pop() } else parts.push(seg)
  }
  return parts.join('/')
}

function frontMatter(src: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src)
  if (!m) return { meta: {}, body: src }
  const meta: Record<string, string> = {}
  for (const l of m[1].split(/\r?\n/)) { const kv = /^([\w-]+):\s*(.*)$/.exec(l); if (kv) meta[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, '').trim() }
  return { meta, body: src.slice(m[0].length) }
}

export function readMarkdownExport(zip: Buffer): WikiExport {
  const all = readZip(zip).filter((e) => !/(^|\/)__MACOSX\//.test(e.name) && !baseOf(e.name).startsWith('.'))
  const mdEntries = all.filter((e) => MD.test(e.name))
  if (!mdEntries.length) throw new ZipError('No Markdown files found in the archive')
  // a single wrapping folder (the export's own root) is dropped
  const first = mdEntries[0].name.split('/')[0]
  const prefix = mdEntries.every((e) => e.name.includes('/') && e.name.split('/')[0] === first) ? first + '/' : ''
  const norm = (n: string) => (prefix && n.startsWith(prefix) ? n.slice(prefix.length) : n)
  const files = new Map<string, ZipEntry>(all.map((e) => [norm(e.name), e]))
  const mdPaths = [...files.keys()].filter((p) => MD.test(p)).sort()
  const mdSet = new Set(mdPaths)
  const byBase = new Map<string, string[]>() // for Obsidian-style [[name]] / ![[file]]
  for (const p of files.keys()) { const k = baseOf(p).toLowerCase(); (byBase.get(k) ?? byBase.set(k, []).get(k)!).push(p) }

  // the page that stands for a folder
  const folderPage = (dir: string): string | null => {
    if (!dir) return mdPaths.find((p) => !p.includes('/') && INDEX.test(p)) ?? null // a top-level index/README is the home page
    const sibling = [`${dir}.md`, `${dir}.markdown`].find((p) => mdSet.has(p))
    if (sibling) return sibling
    return mdPaths.find((p) => dirOf(p) === dir && INDEX.test(baseOf(p))) ?? null
  }

  const pages = new Map<string, WikiPage>()
  const titleOf = new Map<string, string>()
  const parsed = new Map<string, { title: string; body: string }>()
  for (const p of mdPaths) {
    const { meta, body } = frontMatter(files.get(p)!.read().toString('utf8'))
    let title = meta.title || ''
    let text = body
    if (!title) { const h = /^\s*#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(body); if (h) { title = h[1].trim(); text = body.slice(h[0].length) } }
    if (!title) title = INDEX.test(baseOf(p)) && dirOf(p) ? clean(baseOf(dirOf(p))) : clean(stem(p))
    title = title.replace(/\s+/g, ' ').slice(0, 255)
    parsed.set(p, { title, body: text })
    titleOf.set(p, title)
  }
  const folders = new Map<string, string>() // synthetic pages of folders that have no page of their own: dir -> key
  /** The folder this page is the page of (`Folder.md`, `Folder/index.md`), or null. */
  const ownDir = (p: string): string | null => {
    const d = dirOf(p)
    if (INDEX.test(baseOf(p)) && d && folderPage(d) === p) return d
    const sib = p.replace(/\.[^.]+$/, '')
    return folderPage(sib) === p ? sib : null
  }
  /** Key of the page that stands for `dir` (its own page or a synthetic one). */
  const pageOfDir = (dir: string): string | null => {
    const fp = folderPage(dir)
    if (fp) return fp
    if (!dir) return null
    const key = `dir:${dir}`
    folders.set(dir, key)
    return key
  }
  const parentKeyOf = (p: string): string | null => {
    const own = ownDir(p)
    const up = pageOfDir(own ? dirOf(own) : dirOf(p))
    return up === p ? null : up
  }

  for (const p of mdPaths) {
    const info = parsed.get(p)!
    const dir = dirOf(p)
    const pictures: WikiPicture[] = []; const skipped: string[] = []; const warnings: string[] = []
    const used = new Set<string>()
    const lines = info.body.split(/\r?\n/)
    let fence = false
    const pageLink = (target: string, label: string) => {
      const t = target && mdSet.has(target) ? titleOf.get(target)! : null
      return t ? `[${label || t}](veqsio-page:${encodeURIComponent(t)})` : null
    }
    const out = lines.map((line) => {
      if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return line }
      if (fence) return line
      return line
        // Obsidian embeds and wiki links
        .replace(/!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g, (m, name: string) => {
          const cand = byBase.get(baseOf(name.trim()).toLowerCase())?.find((x) => IMAGE.test(x))
          if (!cand) { warnings.push(`The embed "${name}" was not found`); return '' }
          used.add(cand); return `![${baseOf(cand)}](attachment:${encodeURI(cand)})`
        })
        .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (m, name: string, label?: string) => {
          const n = name.trim()
          const cand = [...mdSet].find((x) => clean(stem(x)).toLowerCase() === n.toLowerCase() || stem(x).toLowerCase() === n.toLowerCase())
          return (cand && pageLink(cand, label?.trim() ?? '')) || (label?.trim() || n)
        })
        .replace(/(!?)\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g, (m, bang: string, label: string, raw: string) => {
          const ref = raw.replace(/^<|>$/g, '')
          const path = resolveRef(dir, ref)
          if (path === null) return m // an URL or an anchor
          if (bang) {
            if (files.has(path) && IMAGE.test(path)) { used.add(path); return `![${label}](attachment:${encodeURI(path)})` }
            warnings.push(`The picture "${ref}" is not in the archive`)
            return label ? `*[image: ${label}]*` : ''
          }
          if (mdSet.has(path)) return pageLink(path, label) ?? label
          if (files.has(path)) { skipped.push(path); return label }
          return label
        })
    })
    for (const u of used) pictures.push({ name: u, bytes: files.get(u)!.read() })
    pages.set(p, { key: p, title: info.title, parentKey: parentKeyOf(p), body: out.join('\n').trim(), pictures, skippedFiles: [...new Set(skipped)], warnings: [...new Set(warnings)] })
  }
  // synthetic folder pages (their own parents may be synthetic too, so keep going until nothing new appears)
  const done = new Set<string>()
  while (true) {
    const todo = [...folders].filter(([d]) => !done.has(d))
    if (!todo.length) break
    for (const [dir, key] of todo) {
      done.add(dir)
      pages.set(key, { key, title: clean(baseOf(dir)), parentKey: pageOfDir(dirOf(dir)), body: CHILDREN, pictures: [], skippedFiles: [], warnings: [] })
    }
  }
  return { source: 'markdown', space: null, pages: [...pages.values()] }
}
