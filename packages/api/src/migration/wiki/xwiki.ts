import { readZip, ZipError } from './zip'
import { parseDocument, deepAll, find, els, text, type XElement } from './xml-tree'
import { CHILDREN } from './model'
import type { WikiExport, WikiPage, WikiPicture } from './model'

/**
 * Reads an XWiki export (XAR = ZIP with `package.xml` and one XML file per page: `<Space>/<Page>/WebHome.xml`, attachments base64 inside the page XML).
 * Page bodies are XWiki syntax 2.1 (the default); other syntaxes are kept as plain text with a warning. Only the current version is imported.
 */
const IMAGE = /\.(png|jpe?g|gif|webp)$/i

/** XWiki syntax 2.1 -> Markdown. Covers headings, emphasis, lists, tables, links, images, code and the common info/warning macros. */
export function convertXWiki(src: string): { markdown: string; pictures: string[]; warnings: string[] } {
  const pictures: string[] = []
  const warnings: string[] = []
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w) }
  const unesc = (s: string) => s.replace(/~(.)/g, '$1')

  function inline(s: string): string {
    return s
      .replace(/\{\{\{([\s\S]*?)\}\}\}/g, (_, c: string) => '`' + c.replace(/`/g, "'") + '`')
      .replace(/\[\[image:([^\]|]+?)(?:\|\|[^\]]*)?\]\]/g, (_, n: string) => img(n))
      .replace(/\[\[([^\]]*?)>>([^\]]+?)\]\]/g, (_, label: string, target: string) => link(label, target))
      .replace(/\[\[([^\]>]+?)\]\]/g, (_, target: string) => link('', target))
      .replace(/\*\*(.+?)\*\*/g, '**$1**')
      .replace(/(^|[^:*])\/\/(.+?)\/\/(?!\/)/g, '$1*$2*')
      .replace(/--(.+?)--/g, '~~$1~~')
      .replace(/__(.+?)__/g, '$1') // underline has no Markdown form
      .replace(/##(.+?)##/g, (_, c: string) => '`' + c.replace(/`/g, "'") + '`')
      .replace(/\^\^(.+?)\^\^/g, '$1').replace(/,,(.+?),,/g, '$1') // super/subscript have no Markdown form
      .replace(/\\\\/g, '  \n')
  }
  function img(ref: string): string {
    let name = ref.trim().replace(/^image:/, '')
    if (/^https?:\/\//.test(name)) return `![](${name})`
    name = name.split('@').pop()!.split('?')[0].trim() // "Space.Page@file.png" -> "file.png"
    pictures.push(name)
    return `![${name}](attachment:${encodeURI(name)})`
  }
  function link(label: string, target: string): string {
    const t = target.split('||')[0].trim()
    const l = inline(label.replace(/^\s+|\s+$/g, ''))
    if (/^(https?:|mailto:)/.test(t)) return `[${l || t}](${t})`
    const a = /^(?:attach:|url:)?(.+)$/.exec(t.replace(/^doc:/, ''))
    const page = (a?.[1] ?? t).replace(/[#?].*$/, '').split('.').pop()!.replace(/^.*[:@]/, '')
    if (!page) return l
    return `[${l || page}](veqsio-page:${encodeURIComponent(page === 'WebHome' ? (a?.[1] ?? t).split('.').slice(-2, -1)[0] ?? page : page)})`
  }

  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  const macroStart = /^\{\{(\w+)((?:\s+[\w-]+="[^"]*")*)\s*\}\}(.*)$/
  while (i < lines.length) {
    const line = lines[i]
    // macros: {{code language="js"}}…{{/code}}, {{info}}…{{/info}}
    const mm = macroStart.exec(line)
    if (mm && !/\/\}\}\s*$/.test(line)) {
      const name = mm[1]; const params = mm[2]
      const closing = new RegExp(`\\{\\{/${name}\\}\\}`)
      const body: string[] = []
      let j = i
      if (closing.test(mm[3])) body.push(mm[3].replace(new RegExp(`\\{\\{/${name}\\}\\}.*$`), ''))
      else {
        if (mm[3]) body.push(mm[3])
        j = i + 1
        while (j < lines.length && !closing.test(lines[j])) { body.push(lines[j]); j++ }
        const tail = j < lines.length ? lines[j].replace(new RegExp(`\\{\\{/${name}\\}\\}.*$`), '') : ''
        if (tail) body.push(tail)
      }
      i = j + 1
      const inner = body.join('\n')
      if (name === 'code' || name === 'html' || name === 'plantuml') {
        const lang = /language="([\w+#-]+)"/.exec(params)?.[1] ?? ''
        if (name !== 'code') warn(`The "${name}" macro was kept as a code block`)
        out.push('```' + lang + '\n' + inner.replace(/\n+$/, '') + '\n```')
      } else if (['info', 'warning', 'error', 'success'].includes(name)) {
        out.push(`:::${name}\n${convertXWiki(inner).markdown}\n:::`)
      } else if (name === 'box' || name === 'groovy' || name === 'velocity' || name === 'python') {
        warn(`The "${name}" macro has no equivalent: its text was kept`)
        out.push(convertXWiki(inner).markdown)
      } else {
        warn(`The "${name}" macro has no equivalent and was skipped`)
      }
      continue
    }
    if (/^\{\{(toc|tocTree|id|comment)\b[^}]*\/\}\}\s*$/.test(line)) { i++; continue } // the outline of a page is shown automatically
    if (/^\{\{(children|documentTree)\b[^}]*\/\}\}\s*$/.test(line)) { out.push(CHILDREN); i++; continue }
    const h = /^(={1,6})\s*(.*?)\s*=*\s*$/.exec(line)
    if (h && line.trim()) { out.push(`${'#'.repeat(h[1].length)} ${inline(h[2])}`); i++; continue }
    if (/^----+\s*$/.test(line)) { out.push('---'); i++; continue }
    // lists: "* a", "** b", "1. a", "11. b", "1*. mixed"
    const li = /^(\s*)((?:[*]+|(?:1\.)+|[*1.]+))\s+(.*)$/.exec(line)
    if (li && /^[*1.]+$/.test(li[2])) {
      const depth = li[2].replace(/\./g, '').length
      const ordered = /1\.?$/.test(li[2]) // the last level decides: "11*." is a bullet, "***1." a numbered item
      out.push(`${'  '.repeat(Math.max(0, depth - 1))}${ordered ? '1.' : '-'} ${inline(li[3])}`)
      // keep list items tight: join with the previous list line
      i++; continue
    }
    if (/^>\s?/.test(line)) { out.push(line.replace(/^>\s?/, '> ')); i++; continue }
    // tables: |=head|=head  /  |cell|cell
    if (/^\|/.test(line)) {
      const rows: string[][] = []
      let headed = false
      while (i < lines.length && /^\|/.test(lines[i])) {
        const cells = lines[i].replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
        if (cells.some((c) => c.startsWith('='))) headed = true
        rows.push(cells.map((c) => inline(c.replace(/^=/, '')).replace(/\|/g, '\\|')))
        i++
      }
      const w = Math.max(...rows.map((r) => r.length))
      const pad = (r: string[]) => `| ${[...r, ...Array(w - r.length).fill('')].join(' | ')} |`
      const head = headed ? rows[0] : Array(w).fill('')
      out.push([pad(head), `|${' --- |'.repeat(w)}`, ...(headed ? rows.slice(1) : rows).map(pad)].join('\n'))
      continue
    }
    out.push(inline(unesc(line)))
    i++
  }
  // lists must stay contiguous: re-join list lines that were separated by the blank-line join below
  let md = ''
  for (let k = 0; k < out.length; k++) {
    const cur = out[k]; const prev = out[k - 1]
    const isList = (s: string | undefined) => !!s && /^\s*(-|\d+\.) /.test(s)
    md += k === 0 ? cur : (isList(cur) && isList(prev) ? '\n' : '\n\n') + cur
  }
  return { markdown: md.replace(/\n{3,}/g, '\n\n').trim(), pictures: [...new Set(pictures)], warnings }
}

const fieldOf = (o: XElement, tag: string) => { const e = find(o, tag); return e ? text(e) : '' }

export function readXWikiExport(zip: Buffer): WikiExport {
  const entries = readZip(zip)
  if (!entries.some((e) => /(^|\/)package\.xml$/.test(e.name))) throw new ZipError('package.xml not found: this is not an XWiki XAR export')
  const out: WikiPage[] = []
  const byKey = new Set<string>()
  const docs: { key: string; space: string; name: string; parent: string; title: string; syntax: string; body: string; atts: { name: string; content: string }[]; hidden: boolean }[] = []
  for (const e of entries) {
    if (!e.name.endsWith('.xml') || /(^|\/)package\.xml$/.test(e.name) || e.name.startsWith('META-INF/')) continue
    const root = deepAll(parseDocument(e.read().toString('utf8')), 'xwikidoc')[0]
    if (!root) continue
    const space = fieldOf(root, 'web'), name = fieldOf(root, 'name')
    if (!name) continue
    const atts = els(root, 'attachment').map((a) => ({ name: fieldOf(a, 'filename'), content: fieldOf(a, 'content') })).filter((a) => a.name)
    const lang = fieldOf(root, 'language').trim(); const defLang = fieldOf(root, 'defaultLanguage').trim()
    // a translation repeats the document with its own <language>; the original has none (or the default one) — keep one document per page
    if (lang && defLang && lang !== defLang) continue
    if (docs.some((d) => d.key === `${space}.${name}`)) continue
    docs.push({ key: `${space}.${name}`, space, name, parent: fieldOf(root, 'parent').trim(), title: fieldOf(root, 'title').trim(), syntax: fieldOf(root, 'syntaxId').trim() || 'xwiki/2.1', body: fieldOf(root, 'content'), atts, hidden: fieldOf(root, 'hidden').trim() === 'true' })
  }
  for (const d of docs) byKey.add(d.key)
  for (const d of docs) {
    if (d.hidden || d.space.startsWith('XWiki') || d.space === 'XWiki' || d.name === 'WebPreferences') continue
    const warnings: string[] = []
    let body: string; let refs: string[] = []
    if (d.syntax.startsWith('xwiki/2')) { const c = convertXWiki(d.body); body = c.markdown; refs = c.pictures; warnings.push(...c.warnings) }
    else if (d.syntax.startsWith('markdown')) body = d.body.trim()
    else { body = d.body.trim(); warnings.push(`The syntax "${d.syntax}" is not converted: the text was kept as it is`) }
    const pictures: WikiPicture[] = []; const skipped: string[] = []
    for (const a of d.atts) {
      if (!IMAGE.test(a.name)) { skipped.push(a.name); continue }
      if (refs.includes(a.name) || d.syntax.startsWith('markdown')) { try { pictures.push({ name: a.name, bytes: Buffer.from(a.content, 'base64') }) } catch { /* damaged attachment: reported below */ } }
    }
    for (const n of refs) if (!pictures.some((p) => p.name === n)) warnings.push(`The picture "${n}" is not attached to this page`)
    // WebHome is the page of its space: its parent is the space's parent document, other pages hang under <space>.WebHome
    const home = `${d.space}.WebHome`
    // nested pages: "A.B.WebHome" is the page B below "A.WebHome"; "A.B" (a terminal page) is a child of "A.WebHome"
    const up = d.space.includes('.') ? `${d.space.slice(0, d.space.lastIndexOf('.'))}.WebHome` : null
    const parent = d.name === 'WebHome'
      ? (up && byKey.has(up) ? up : (d.parent && byKey.has(d.parent) && d.parent !== d.key ? d.parent : null))
      : (byKey.has(home) ? home : (d.parent && byKey.has(d.parent) ? d.parent : null))
    out.push({ key: d.key, title: d.title || (d.name === 'WebHome' ? d.space.split('.').pop()! : d.name), parentKey: parent, body, pictures, skippedFiles: skipped, warnings })
  }
  return { source: 'xwiki', space: null, pages: out }
}
