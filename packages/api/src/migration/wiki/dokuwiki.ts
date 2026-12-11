import { readZip, ZipError, type ZipEntry } from './zip'
import { CHILDREN, type WikiExport, type WikiPage, type WikiPicture } from './model'

/**
 * DokuWiki: a ZIP of the `data/pages` folder (pages as `<namespace>/<page>.txt`) and, for pictures, `data/media` (the layout of the DokuWiki
 * distribution). Syntax as in DokuWiki's own page wiki:syntax. The start page of a namespace (`ns:start`, or the page named like the namespace,
 * e.g. `playground:playground`) is the parent of the pages of that namespace; a namespace without one becomes an empty page that lists its children.
 */
const IMAGE = /\.(png|jpe?g|gif|webp)$/i

export function convertDokuWiki(src: string, ns: string, resolveMedia: (id: string) => string | null, resolvePage: (id: string) => string | null): { markdown: string; pictures: string[]; skipped: string[]; warnings: string[] } {
  const pictures: string[] = []; const skipped: string[] = []; const warnings: string[] = []
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w) }
  const stash: string[] = []
  const keep = (s: string) => { stash.push(s); return `\u0001${stash.length - 1}\u0002` }
  const unkeep = (s: string) => s.replace(/\u0001(\d+)\u0002/g, (_, n) => stash[Number(n)]).replace(/\u0001(\d+)\u0002/g, (_, n) => stash[Number(n)])
  const esc = (s: string) => s.replace(/([\\`*_[\]<>|])/g, '\\$1')
  const fence = (lang: string, c: string) => { const b = c.replace(/^\n|\n+$/g, ''); const f = /`{3,}/.test(b) ? '````' : '```'; return `${f}${lang}\n${b}\n${f}` }
  /** Absolute id of a link/media reference written inside namespace `ns`. */
  const absId = (ref: string) => {
    const r = ref.trim().toLowerCase().replace(/[/]/g, ':')
    if (r.startsWith(':')) return r.replace(/^:+/, '')
    return ns ? `${ns}:${r}` : r
  }

  let t = src.replace(/\r\n?/g, '\n')
  t = t.replace(/<nowiki>([\s\S]*?)<\/nowiki>/g, (_, c: string) => keep(esc(c))).replace(/%%([\s\S]*?)%%/g, (_, c: string) => keep(esc(c)))
  t = t.replace(/<(code|file)\b([^>]*)>([\s\S]*?)<\/\1>/g, (_, _k: string, attrs: string, c: string) => {
    const lang = attrs.trim().split(/\s+/)[0]
    return keep(`\n\n${fence(lang && lang !== '-' ? lang.toLowerCase() : '', c)}\n\n`)
  })
  if (/<(html|php|HTML|PHP)>/.test(t)) { warn('An embedded <html>/<php> block was removed'); t = t.replace(/<(html|php)>[\s\S]*?<\/\1>/gi, '') }
  t = t.replace(/~~(NOTOC|NOCACHE|INFO:[^~]*)~~/g, '') // the outline of a page is shown automatically
  t = t.replace(/\(\(([\s\S]*?)\)\)/g, ' ($1)') // footnotes become a parenthesis

  function media(raw: string): string {
    const m = /^\{\{(.*?)\}\}$/s.exec(raw)!
    const [refPart, ...titleParts] = m[1].split('|')
    const title = titleParts.join('|').trim()
    const ref = refPart.trim()
    const [idRaw, params = ''] = ref.split('?')
    if (/^(https?|ftp):\/\//i.test(idRaw)) return IMAGE.test(idRaw.split('?')[0]) ? `![${esc(title)}](${idRaw}${/&/.test(params) ? '' : ''})` : `[${esc(title || idRaw)}](${idRaw})`
    if (/>/.test(idRaw) || /^[a-z]+>/.test(idRaw)) { warn(`The plugin syntax "{{${idRaw.slice(0, 30)}…}}" was removed`); return '' }
    const id = absId(idRaw)
    const path = resolveMedia(id)
    if (IMAGE.test(id) && !/linkonly/.test(params)) {
      if (!path) { warn(`The picture "${id}" is not in the export`); return `*[image: ${esc(title || id)}]*` }
      pictures.push(path)
      return `![${esc(title || id.split(':').pop()!)}](attachment:${encodeURI(path)})`
    }
    if (path) skipped.push(path)
    return esc(title || id.split(':').pop()!)
  }
  function link(body: string): string {
    const [target, ...rest] = body.split('|'); const label = rest.join('|').trim()
    const tgt = target.trim()
    if (/^(https?|ftp):\/\//i.test(tgt) || /^www\./i.test(tgt)) return `[${(label && label.startsWith('{{') ? '' : esc(label)) || tgt}](${tgt.startsWith('www.') ? 'https://' + tgt : tgt})`
    if (/^\\\\/.test(tgt)) return esc(label || tgt)
    if (/^[a-z0-9]+>/i.test(tgt)) return esc(label || tgt.split('>')[1]) // interwiki
    const [pageRef, anchor] = tgt.split('#')
    const id = pageRef ? resolvePage(absId(pageRef.endsWith(':') ? pageRef + 'start' : pageRef)) : null
    if (!pageRef) return esc(label || anchor || '')
    if (id === null) return `[${esc(label || pageRef)}](veqsio-page:${encodeURIComponent(absId(pageRef))})` // not in the export: counted as a broken link
    return `[${esc(label || id)}](veqsio-page:${encodeURIComponent(id)})`
  }
  function inline(line: string): string {
    let s = line
    s = s.replace(/\[\[((?:[^\][]|\{\{[^}]*\}\})*)\]\]/g, (_, b: string) => keep(link(b.replace(/\{\{[^}]*\}\}/g, (img) => unkeep(keep(media(img)))))))
    s = s.replace(/\{\{[^{}]*\}\}/g, (m) => keep(media(m)))
    s = s.replace(/<([^\s<>@]+@[^\s<>]+)>/g, (_, a: string) => keep(`[${a}](mailto:${a})`))
    s = s.replace(/(^|[\s(])((?:https?|ftp):\/\/[^\s<>\u0001]+)/g, (_, pre: string, url: string) => pre + keep(`[${url}](${url})`))
    s = s.replace(/<del>([\s\S]*?)<\/del>/g, '~~$1~~').replace(/<\/?(sub|sup)>/g, '')
    s = s.replace(/''([^']+?)''/g, (_, c: string) => keep('`' + c.replace(/`/g, "'") + '`'))
    s = s.replace(/([\\`*_[\]<>|])/g, (c) => (c === '*' || c === '_' || c === '/' ? c : '\\' + c))
    s = s.replace(/\*\*(?=\S)([^*]+?)\*\*/g, '**$1**').replace(/(^|[^:])\/\/(?=\S)(.+?)\/\/(?!\/)/g, '$1*$2*').replace(/__(?=\S)(.+?)__/g, '$1')
    s = s.replace(/\\\\(\\\\)?(\s|$)/g, '  \n')
    return unkeep(s)
  }

  const lines = t.split('\n')
  const out: string[] = []
  let para: string[] = []
  const flush = () => { if (para.length) { out.push(inline(para.join(' '))); para = [] } }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (!l.trim()) { flush(); continue }
    const h = /^\s*(={2,6})\s*(.*?)\s*=*\s*$/.exec(l)
    if (h) { flush(); out.push(`${'#'.repeat(7 - h[1].length)} ${inline(h[2])}`); continue }
    if (/^-{4,}\s*$/.test(l)) { flush(); out.push('---'); continue }
    const li = /^( {2,})([*-])\s+(.*)$/.exec(l)
    if (li) {
      flush()
      const item = `${'  '.repeat(Math.max(0, Math.floor(li[1].length / 2) - 1))}${li[2] === '-' ? '1.' : '-'} ${inline(li[3])}`
      if (/^\s*(-|\d+\.) /.test(out[out.length - 1] ?? '')) out[out.length - 1] += '\n' + item; else out.push(item)
      continue
    }
    const q = /^(>+)\s?(.*)$/.exec(l)
    if (q) { flush(); out.push(`${'>'.repeat(q[1].length)} ${inline(q[2])}`); continue }
    if (/^[\^|]/.test(l)) {
      flush()
      const rows: { head: boolean; cells: string[] }[] = []
      for (; i < lines.length && /^[\^|]/.test(lines[i]); i++) {
        const row = lines[i].replace(/\s+$/, '')
        const protectedRow = row.replace(/\[\[[^\]]*\]\]|\{\{[^}]*\}\}/g, (m) => keep(m))
        const seps = [...protectedRow.matchAll(/[\^|]/g)].map((m) => m[0])
        const cells = protectedRow.split(/[\^|]/).slice(1)
        if (cells.length && !cells[cells.length - 1].trim()) cells.pop() // text after the closing separator
        rows.push({ head: seps.slice(0, cells.length).every((x) => x === '^'), cells: cells.map((c) => inline(unkeep(c).trim().replace(/^:::$/, '')).replace(/\n/g, ' ').replace(/\|/g, '\\|')) })
      }
      i--
      const w = Math.max(...rows.map((r) => r.cells.length))
      const pad = (r: string[]) => `| ${[...r, ...Array(w - r.length).fill('')].join(' | ')} |`
      const headed = rows[0].head
      out.push([pad(headed ? rows[0].cells : Array(w).fill('')), `|${' --- |'.repeat(w)}`, ...(headed ? rows.slice(1) : rows).map((r) => pad(r.cells))].join('\n'))
      continue
    }
    if (/^ {2,}\S/.test(l)) { // preformatted: indented by two or more spaces (and not a list)
      flush(); const block = [l.replace(/^ {2}/, '')]
      while (i + 1 < lines.length && /^ {2,}\S/.test(lines[i + 1]) && !/^ {2,}[*-]\s/.test(lines[i + 1])) block.push(lines[++i].replace(/^ {2}/, ''))
      out.push(fence('', block.join('\n'))); continue
    }
    para.push(l)
  }
  flush()
  return { markdown: unkeep(out.join('\n\n')).replace(/\n{3,}/g, '\n\n').trim(), pictures: [...new Set(pictures)], skipped: [...new Set(skipped)], warnings }
}

export function readDokuWikiExport(zip: Buffer): WikiExport {
  const entries = readZip(zip)
  const first = entries.find((e) => /^(.*?)pages\/.+\.txt$/.test(e.name))
  if (!first) throw new ZipError('No DokuWiki pages found: zip the data/pages folder (and data/media for pictures)')
  const prefix = /^(.*?)pages\//.exec(first.name)![1]
  const pageEntries = entries.filter((e) => e.name.startsWith(`${prefix}pages/`) && e.name.endsWith('.txt'))
  const mediaEntries = new Map<string, ZipEntry>()
  for (const e of entries) if (e.name.startsWith(`${prefix}media/`)) mediaEntries.set(e.name.slice(`${prefix}media/`.length).toLowerCase(), e)
  const idOf = (e: ZipEntry) => e.name.slice(`${prefix}pages/`.length).replace(/\.txt$/, '').split('/').join(':').toLowerCase()
  const ids = new Set(pageEntries.map(idOf))
  const nsOf = (id: string) => (id.includes(':') ? id.slice(0, id.lastIndexOf(':')) : '')
  const nsPage = (ns: string): string | null => (ns && (ids.has(`${ns}:start`) ? `${ns}:start` : ids.has(`${ns}:${ns.split(':').pop()}`) ? `${ns}:${ns.split(':').pop()}` : null))
  const titles = new Map<string, string>()
  const pages = new Map<string, WikiPage>()
  const bodies = new Map<string, { title: string; text: string }>()
  for (const e of pageEntries) {
    const id = idOf(e)
    let text = e.read().toString('utf8')
    let title = ''
    const m = /^\s*(={2,6})\s*(.*?)\s*=*\s*\n/.exec(text + '\n')
    if (m && /^\s*={2,6}/.test(text)) { title = m[2].replace(/[*/_'<>]/g, '').trim(); text = text.slice(text.indexOf('\n') + 1 || text.length) }
    if (!title) title = (id.split(':').pop() ?? id).replace(/_/g, ' ')
    titles.set(id, title.slice(0, 255)); bodies.set(id, { title: title.slice(0, 255), text })
  }
  const folders = new Map<string, string>()
  const pageOfNs = (ns: string): string | null => {
    if (!ns) return null
    const p = nsPage(ns); if (p) return p
    folders.set(ns, `ns:${ns}`); return `ns:${ns}`
  }
  for (const [id, b] of bodies) {
    const ns = nsOf(id)
    const res = convertDokuWiki(b.text, ns,
      (mid) => { const k = mid.split(':').join('/'); return mediaEntries.has(k) ? k : null },
      (pid) => (ids.has(pid) ? pid : null))
    const pictures: WikiPicture[] = res.pictures.map((p) => ({ name: p, bytes: mediaEntries.get(p)!.read() }))
    const upNs = (n: string) => (n.includes(':') ? n.slice(0, n.lastIndexOf(':')) : '')
    // the page of a namespace hangs below the page of the namespace above it; every other page below the page of its own namespace
    const parent = ns && nsPage(ns) === id ? pageOfNs(upNs(ns)) : pageOfNs(ns)
    pages.set(id, { key: id, title: b.title, parentKey: parent === id ? null : parent, body: res.markdown.replace(/\]\(veqsio-page:([^)]+)\)/g, (m, enc: string) => { const t = titles.get(decodeURIComponent(enc)); return t ? `](veqsio-page:${encodeURIComponent(t)})` : m }), pictures, skippedFiles: res.skipped, warnings: res.warnings })
  }
  const done = new Set<string>()
  while (true) {
    const todo = [...folders].filter(([n]) => !done.has(n))
    if (!todo.length) break
    for (const [ns, key] of todo) { done.add(ns); pages.set(key, { key, title: ns.split(':').pop()!.replace(/_/g, ' '), parentKey: pageOfNs(ns.includes(':') ? ns.slice(0, ns.lastIndexOf(':')) : ''), body: CHILDREN, pictures: [], skippedFiles: [], warnings: [] }) }
  }
  return { source: 'dokuwiki', space: null, pages: [...pages.values()] }
}
