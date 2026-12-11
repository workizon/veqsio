import { readZip, ZipError } from './zip'
import { parseDocument, deepAll, find, els, text, type XElement } from './xml-tree'
import type { WikiExport, WikiPage } from './model'

/**
 * MediaWiki XML export (Special:Export, or dumpBackup.php; the XML itself or a ZIP that holds it). Markup as described in the MediaWiki help pages
 * Help:Formatting, Help:Links, Help:Tables and Help:Images. Only pages of the main namespace are imported, one revision per page (the newest).
 * Files are not part of an XML export (it carries their description pages only), so pictures cannot be imported: they stay in the text as a note.
 */
const TEMPLATE = /\{\{[^{}]*\}\}/

export function convertWikitext(src: string): { markdown: string; warnings: string[] } {
  const warnings: string[] = []
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w) }
  const stash: string[] = []
  const keep = (s: string) => { stash.push(s); return `\u0001${stash.length - 1}\u0002` }
  const unkeep = (s: string): string => { let r = s; for (let i = 0; i < 5 && /\u0001\d+\u0002/.test(r); i++) r = r.replace(/\u0001(\d+)\u0002/g, (_, n) => stash[Number(n)]); return r }

  let t = src.replace(/\r\n?/g, '\n')
  t = t.replace(/<!--[\s\S]*?-->/g, '')
  // verbatim / code blocks first: nothing inside them is markup
  t = t.replace(/<nowiki\s*>([\s\S]*?)<\/nowiki\s*>/gi, (_, c: string) => keep(esc(c)))
  t = t.replace(/<nowiki\s*\/>/gi, '')
  t = t.replace(/<pre[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_, c: string) => keep(`\n\n${fence('', c.replace(/^\n/, ''))}\n\n`))
  // <syntaxhighlight> and <source> belong to an extension (not covered by the help pages): kept as code blocks
  t = t.replace(/<(syntaxhighlight|source)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (_, _n: string, attrs: string, c: string) => keep(`\n\n${fence(/lang\s*=\s*"?([\w+#-]+)/i.exec(attrs)?.[1]?.toLowerCase() ?? '', c.replace(/^\n/, ''))}\n\n`))
  // footnotes, galleries: no equivalent
  if (/<ref\b/i.test(t)) { warn('Footnotes (<ref>) were removed'); t = t.replace(/<ref\b[^>]*\/>/gi, '').replace(/<ref\b[^>]*>[\s\S]*?<\/ref\s*>/gi, '') }
  t = t.replace(/<references\s*\/?>/gi, '')
  if (/<gallery\b/i.test(t)) { warn('A <gallery> was removed (files are not part of an XML export)'); t = t.replace(/<gallery\b[^>]*>[\s\S]*?<\/gallery\s*>/gi, '') }
  // templates and parser functions: innermost first
  for (let i = 0; i < 20 && TEMPLATE.test(t); i++) {
    t = t.replace(/\{\{([^{}]*)\}\}/g, (_, body: string) => { warn(`The template or magic word "{{${body.split('|')[0].trim().slice(0, 40)}}}" was removed`); return '' })
  }
  t = t.replace(/__(NOTOC|TOC|FORCETOC|NOEDITSECTION|NOGALLERY)__/g, '') // the outline of a page is shown automatically
  t = t.replace(/<\/?(center|div|span|small|big|u|ins|sub|sup|font|abbr|cite|p)\b[^>]*>/gi, '')
  t = t.replace(/<br\s*\/?>/gi, '\u0003')

  function esc(s: string) { return s.replace(/([\\`*_[\]<>|~])/g, '\\$1') }
  function fence(lang: string, c: string) { const b = c.replace(/\n+$/, ''); const f = /`{3,}/.test(b) ? '````' : '```'; return `${f}${lang}\n${b}\n${f}` }

  /** Links, external links, bare addresses and code spans are set aside, the rest of the text is escaped, then emphasis is applied. */
  function inline(line: string): string {
    let s = line
    // [[...]] with nesting (a File: caption can hold links)
    let out = ''
    for (let i = 0; i < s.length;) {
      if (s.startsWith('[[', i)) {
        let depth = 0; let j = i
        for (; j < s.length; j++) {
          if (s.startsWith('[[', j)) { depth++; j++ } else if (s.startsWith(']]', j)) { depth--; j++; if (depth === 0) break }
        }
        if (depth === 0 && j < s.length) { out += internal(s.slice(i + 2, j - 1)); i = j + 1; continue }
      }
      out += s[i++]
    }
    s = out
    s = s.replace(/\[((?:https?|ftp|mailto):[^\s\]]+|\/\/[^\s\]]+)(?:\s+([^\]]*))?\]/g, (_, url: string, label?: string) => keep(`[${esc((label ?? '').trim()) || url}](${url.startsWith('//') ? 'https:' + url : url})`))
    s = s.replace(/(^|[\s(])((?:https?|ftp):\/\/[^\s<>\]\u0001]+)/g, (_, pre: string, url: string) => pre + keep(`[${url}](${url})`))
    s = s.replace(/<code>([\s\S]*?)<\/code>|<tt>([\s\S]*?)<\/tt>/gi, (_, a?: string, b?: string) => keep('`' + (a ?? b ?? '').replace(/`/g, "'") + '`'))
    s = s.replace(/<(s|del|strike)>([\s\S]*?)<\/\1>/gi, (_, _t: string, c: string) => `~~${c}~~`)
    s = esc2(s)
    s = s.replace(/'''''([^']+?)'''''/g, '***$1***').replace(/'''([^']+?)'''/g, '**$1**').replace(/''([^']+?)''/g, '*$1*')
    return unkeep(s.replace(/\u0003/g, '  \n'))
  }
  /** escapes everything except the placeholders, `~~` strike markers and apostrophes */
  function esc2(s: string) { return s.replace(/([\\`*_[\]<>|])/g, '\\$1') }

  function internal(body: string): string {
    const [targetRaw, ...rest] = body.split('|')
    let target = targetRaw.trim(); const label = rest.join('|').trim()
    if (/^:?(category):/i.test(target)) return target.startsWith(':') ? keep(esc(label || target.replace(/^:?category:/i, ''))) : '' // membership is dropped
    if (/^(file|image|media):/i.test(target) || /^:(file|image):/i.test(target)) {
      if (/^media:/i.test(target) || target.startsWith(':')) return keep(esc(label || target.replace(/^:?\w+:/, '')))
      warn(`A picture (${target.replace(/^\w+:/, '').slice(0, 40)}) is not part of an XML export and was replaced by a note`)
      const parts = rest.map((x) => x.trim()).filter((x) => x && !/^(thumb|thumbnail|frame|framed|frameless|border|left|right|center|none|baseline|sub|super|top|text-top|middle|bottom|text-bottom|upright.*|\d*x?\d+px|link=.*|alt=.*|page=.*|class=.*|lang=.*)$/i.test(x))
      return keep(`*[image: ${esc(parts[parts.length - 1] ?? target.replace(/^\w+:/, ''))}]*`)
    }
    if (target.startsWith(':')) target = target.slice(1)
    if (/^[a-z][a-z-]*:/i.test(target) && !/^(help|project|talk):/i.test(target)) return keep(esc(label || target.split(':').slice(1).join(':'))) // interwiki / interlanguage
    const [page, anchor] = target.split('#')
    if (!page) return keep(esc(label || anchor || ''))
    const name = page.replace(/_/g, ' ').trim()
    const shown = label || (anchor ? `${name}#${anchor}` : name)
    return keep(`[${esc(shown)}](veqsio-page:${encodeURIComponent(name)})`)
  }

  function table(lines: string[]): string {
    const rows: { head: boolean; cells: string[] }[] = []
    let cur: { head: boolean; cells: string[] } | null = null
    let caption = ''
    const cellText = (raw: string) => {
      // "attributes | content": a single pipe outside a link, with attribute-like text before it
      const m = /^((?:[^|[]|\[\[[^\]]*\]\])*?)\|(?!\|)([\s\S]*)$/.exec(raw)
      if (m && /^\s*(?:[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"']+)\s*)+$/.test(m[1])) {
        if (/(col|row)span/i.test(m[1])) warn('Merged table cells (colspan/rowspan) were split')
        return m[2].trim()
      }
      return raw.trim()
    }
    for (const l of lines) {
      if (/^\|\+/.test(l)) { caption = cellText(l.slice(2)); continue }
      if (/^\|-/.test(l)) { cur = null; continue }
      const isHead = l.startsWith('!'); const isCell = l.startsWith('|') && !l.startsWith('|}')
      if (isHead || isCell) {
        if (!cur) { cur = { head: isHead, cells: [] }; rows.push(cur) }
        const parts = l.slice(1).split(isHead ? /!!|\|\|/ : /\|\|/)
        for (const p of parts) cur.cells.push(inline(cellText(p)).replace(/\n/g, ' '))
      } else if (cur && cur.cells.length && l.trim()) {
        cur.cells[cur.cells.length - 1] += ' ' + inline(l.trim())
      }
    }
    if (!rows.length) return ''
    const w = Math.max(...rows.map((r) => r.cells.length))
    const pad = (r: string[]) => `| ${[...r, ...Array(w - r.length).fill('')].join(' | ')} |`
    const headed = rows[0].head
    const md = [pad(headed ? rows[0].cells : Array(w).fill('')), `|${' --- |'.repeat(w)}`, ...(headed ? rows.slice(1) : rows).map((r) => pad(r.cells))].join('\n')
    return (caption ? `**${inline(caption)}**\n\n` : '') + md
  }

  const lines = t.split('\n')
  const out: string[] = []
  let para: string[] = []
  const flush = () => { if (para.length) { out.push(inline(para.join(' '))); para = [] } }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l.startsWith('{|')) {
      flush(); const tl: string[] = []
      for (i++; i < lines.length && !lines[i].startsWith('|}'); i++) tl.push(lines[i])
      const md = table(tl); if (md) out.push(md); continue
    }
    if (!l.trim()) { flush(); continue }
    const h = /^(={1,6})\s*(.*?)\s*\1\s*$/.exec(l)
    if (h) { flush(); out.push(`${'#'.repeat(h[1].length)} ${inline(h[2])}`); continue }
    if (/^-{4,}\s*$/.test(l)) { flush(); out.push('---'); continue }
    const li = /^([*#:;]+)\s*(.*)$/.exec(l)
    if (li) {
      flush()
      const marks = li[1]; const depth = marks.replace(/[:;]/g, '').length
      const last = marks[marks.length - 1]
      if (last === ';') { out.push(`**${inline(li[2])}**`); continue }
      if (last === ':') { out.push(inline(li[2])); continue }
      const item = `${'  '.repeat(Math.max(0, depth - 1))}${last === '#' ? '1.' : '-'} ${inline(li[2])}`
      if (/^\s*(-|\d+\.) /.test(out[out.length - 1] ?? '')) out[out.length - 1] += '\n' + item; else out.push(item)
      continue
    }
    if (l.startsWith(' ')) { // preformatted text: every line starts with a space
      flush(); const block: string[] = [l.slice(1)]
      while (i + 1 < lines.length && lines[i + 1].startsWith(' ') && lines[i + 1].trim()) block.push(lines[++i].slice(1))
      out.push(fence('', block.join('\n'))); continue
    }
    const q = /^<blockquote>([\s\S]*)$/i.exec(l)
    if (q) { flush(); out.push(`> ${inline(q[1].replace(/<\/blockquote>.*/i, ''))}`); continue }
    para.push(l.replace(/<\/?blockquote>/gi, ''))
  }
  flush()
  return { markdown: unkeep(out.join('\n\n')).replace(/\n{3,}/g, '\n\n').trim(), warnings }
}

export function readMediaWikiExport(file: Buffer, name = ''): WikiExport {
  let xmlBuf = file
  if (file.subarray(0, 2).toString('latin1') === 'PK') {
    const e = readZip(file).find((x) => /\.xml$/i.test(x.name))
    if (!e) throw new ZipError('No XML file found in the archive')
    xmlBuf = e.read()
  }
  const xml = xmlBuf.toString('utf8')
  if (!/<mediawiki\b/.test(xml)) throw new ZipError('Not a MediaWiki XML export')
  const pages: { title: string; ns: number; redirect: boolean; ts: string; body: string }[] = []
  const notes: string[] = []
  const skipped = { ns: 0, redirect: 0 }
  for (const chunk of xml.split(/(?=<page>)/).slice(1)) {
    const root = deepAll(parseDocument(chunk.replace(/<\/page>[\s\S]*$/, '</page>')), 'page')[0]
    if (!root) continue
    const title = text(find(root, 'title') ?? '').trim()
    const ns = Number(text(find(root, 'ns') ?? '0'))
    const revs = els(root, 'revision')
    // the docs do not fix the order of revisions: the newest by timestamp is the current one
    const rev = [...revs].sort((a, b) => text(find(b, 'timestamp') ?? '').localeCompare(text(find(a, 'timestamp') ?? '')))[0]
    const body = rev ? text(find(rev, 'text') ?? '') : ''
    const redirect = !!find(root, 'redirect') || /^\s*#redirect\b/i.test(body)
    if (!title) continue
    if (ns !== 0) { skipped.ns++; continue }
    if (redirect) { skipped.redirect++; continue }
    pages.push({ title, ns, redirect, ts: '', body })
  }
  if (skipped.ns) notes.push(`${skipped.ns} pages outside the main namespace (talk, user, template, category, file, … pages) were not imported`)
  if (skipped.redirect) notes.push(`${skipped.redirect} redirect pages were skipped`)
  const titles = new Set(pages.map((p) => p.title))
  const out: WikiPage[] = pages.map((p) => {
    const c = convertWikitext(p.body)
    // a slash in a title makes a subpage: the part before the last slash is the parent
    const slash = p.title.lastIndexOf('/')
    const parent = slash > 0 && titles.has(p.title.slice(0, slash)) ? p.title.slice(0, slash) : null
    return { key: p.title, title: p.title.slice(0, 255), parentKey: parent, body: c.markdown, pictures: [], skippedFiles: [], warnings: c.warnings }
  })
  void name
  return { source: 'mediawiki', space: null, pages: out, notes }
}
