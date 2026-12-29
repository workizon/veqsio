import { CHILDREN } from './model'
import { type XElement, type XNode, isEl, els, find, text, parseFragment } from './xml-tree'

/**
 * Confluence "storage format" (XHTML with ac:/ri: macros) -> Veqsio Markdown. Panels become `:::kind` blocks, the code macro a fenced block,
 * pictures `![alt](attachment:<file>)` (the importer uploads them), links to other pages `[title](veqsio-page:<title>)` (resolved after all pages exist).
 * Anything without an equivalent is dropped with a warning, never silently.
 */
export interface ConvertResult { markdown: string; pictures: string[]; warnings: string[] }

const PANEL: Record<string, string> = { info: 'info', note: 'note', warning: 'warning', tip: 'success', success: 'success', error: 'error' }
/** Macros that only render something dynamic in Confluence; nothing to keep. */
const DROP = new Set([ 'recently-updated', 'contentbylabel', 'livesearch', 'anchor', 'tasks-report-macro', 'create-from-template', 'navmap', 'profile', 'space-details', 'loremipsum', 'excerpt-include', 'include'])
const EMOJI: Record<string, string> = { smile: '🙂', sad: '🙁', cheeky: '😛', laugh: '😄', wink: '😉', thumbs_up: '👍', 'thumbs-up': '👍', thumbs_down: '👎', 'thumbs-down': '👎', information: 'ℹ️', tick: '✅', cross: '❌', warning: '⚠️', plus: '➕', minus: '➖', question: '❓', 'light-on': '💡', 'light-off': '💡', yellow_star: '⭐', red_star: '⭐', green_star: '⭐', blue_star: '⭐' }

/** Only addresses that cannot run anything when clicked. */
/** A file name inside `(attachment:…)`: brackets would end the Markdown link early. */
const fileRef = (f: string) => encodeURI(f).replace(/\(/g, '%28').replace(/\)/g, '%29')
const safeUrl = (u: string) => (/^(https?:|mailto:|\/|#)/i.test(u.trim()) ? u.trim().replace(/ /g, '%20').replace(/\)/g, '%29') : '')

export function convertStorage(xml: string, opts: { spaceKey?: string } = {}): ConvertResult {
  const pictures: string[] = []
  const warnings: string[] = []
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w) }
  const param = (m: XElement, name: string) => els(m, 'ac:parameter').find((p) => p.attrs['ac:name'] === name)

  const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
  const esc = (s: string) => s.replace(/([\\`*_[\]])/g, '\\$1')

  function pictureOf(img: XElement): string {
    const alt = img.attrs['ac:alt'] || img.attrs['ac:title'] || ''
    const att = find(img, 'ri:attachment'); const url = find(img, 'ri:url')
    if (att && find(att, 'ri:page')) { warn(`The picture "${att.attrs['ri:filename']}" belongs to another page and was not copied`); return alt ? `*[image: ${oneLine(alt)}]*` : '' }
    if (att?.attrs['ri:filename']) { const f = att.attrs['ri:filename']; pictures.push(f); return `![${oneLine(alt || f)}](attachment:${fileRef(f)})` }
    if (url?.attrs['ri:value']) { const u = safeUrl(url.attrs['ri:value']); return u ? `![${oneLine(alt)}](${u})` : '' }
    warn('A picture without a file was skipped')
    return ''
  }
  function linkOf(l: XElement): string {
    const body = find(l, 'ac:link-body') ?? find(l, 'ac:plain-text-link-body')
    const label = body ? oneLine(inline(body.children)) : ''
    const page = find(l, 'ri:page'); const att = find(l, 'ri:attachment'); const user = find(l, 'ri:user'); const anchor = l.attrs['ac:anchor']
    if (page?.attrs['ri:content-title']) {
      const t = page.attrs['ri:content-title']; const space = page.attrs['ri:space-key']
      if (space && opts.spaceKey && space !== opts.spaceKey) { warn(`A link to the page "${t}" of the space ${space} became plain text`); return label || esc(t) }
      return `[${label || esc(t)}](veqsio-page:${encodeURIComponent(t)})`
    }
    if (att?.attrs['ri:filename']) return fileLink(att, label)
    if (user) return label || '@user'
    if (anchor) return label
    return label
  }
  /** A link to a file attached to this page; the importer puts the download address in. */
  function fileLink(att: XElement, label: string): string {
    const f = att.attrs['ri:filename']
    if (find(att, 'ri:page')) { warn(`A link to the file "${f}" of another page became plain text`); return label || esc(f) }
    return `[${label || esc(f)}](attachment:${fileRef(f)})`
  }
  function inline(nodes: XNode[]): string {
    let s = ''
    for (const n of nodes) {
      if (!isEl(n)) { s += typeof n === 'string' ? esc(n.replace(/\s+/g, ' ')) : ''; continue }
      const inner = () => inline(n.children)
      switch (n.tag) {
        case 'strong': case 'b': { const t = inner(); s += t.trim() ? `**${t.trim()}**` : t; break }
        case 'em': case 'i': { const t = inner(); s += t.trim() ? `*${t.trim()}*` : t; break }
        case 's': case 'del': case 'strike': { const t = inner(); s += t.trim() ? `~~${t.trim()}~~` : t; break }
        case 'code': s += '`' + text(n).replace(/`/g, "'") + '`'; break
        case 'br': s += '  \n'; break
        case 'p': s += inner() + ' '; break
        case 'a': { const href = safeUrl(n.attrs.href ?? ''); const t = inner() || esc(n.attrs.href ?? ''); s += href ? `[${t}](${href})` : t; break }
        case 'img': { const src = safeUrl(n.attrs.src ?? ''); if (src) s += `![${oneLine(n.attrs.alt ?? '')}](${src})`; break }
        case 'time': s += n.attrs.datetime ?? text(n); break
        case 'ac:image': s += pictureOf(n); break
        case 'ac:link': s += linkOf(n); break
        case 'ac:emoticon': s += EMOJI[n.attrs['ac:name'] ?? ''] ?? n.attrs['ac:emoji-fallback'] ?? ''; break
        case 'ac:inline-comment-marker': case 'span': case 'u': case 'sub': case 'sup': case 'big': case 'small': case 'font': case 'ac:placeholder': s += n.tag === 'ac:placeholder' ? '' : inner(); break
        case 'ac:structured-macro': case 'ac:macro': s += inlineMacro(n); break
        case 'ri:user': s += '@user'; break
        case 'ac:adf-extension': s += blockAdf(n); break
        default: s += inner()
      }
    }
    return s
  }
  /** New-editor content (ADF) keeps a plain fallback next to it; panels are converted from the node itself. */
  function blockAdf(n: XElement): string {
    const node = find(n, 'ac:adf-node')
    if (node?.attrs.type === 'panel') {
      const type = text(els(node, 'ac:adf-attribute').find((a) => a.attrs.key === 'panel-type') ?? '').trim()
      const content = find(node, 'ac:adf-content')
      if (content) return panel(PANEL[type] ?? 'info', '', content.children)
    }
    const fallback = find(n, 'ac:adf-fallback')
    if (fallback) return blocks(fallback.children)
    warn('A block of the new Confluence editor was skipped')
    return ''
  }
  function inlineMacro(m: XElement): string {
    const name = m.attrs['ac:name'] ?? ''
    if (name === 'status') return `**${(text(param(m, 'title') ?? '') || 'status').toUpperCase()}**`
    if (name === 'jira') { const k = text(param(m, 'key') ?? ''); if (k) return k; warn('A Jira issue list macro was skipped'); return '' }
    if (name === 'code' || name === 'noformat') return '`' + oneLine(text(find(m, 'ac:plain-text-body') ?? '')).replace(/`/g, "'") + '`'
    if (name === 'anchor') return ''
    if (name === 'toc') return ''
    if (DROP.has(name)) { warn(`The "${name}" macro has no equivalent and was skipped`); return '' }
    const rich = find(m, 'ac:rich-text-body')
    if (rich) return inline(rich.children)
    warn(`The "${name}" macro has no equivalent and was skipped`)
    return ''
  }

  function list(el: XElement, ordered: boolean, depth: number): string {
    const lines: string[] = []
    let i = 1
    for (const li of els(el, 'li')) {
      const nested = li.children.filter((c) => isEl(c) && (c.tag === 'ul' || c.tag === 'ol')) as XElement[]
      const head = li.children.filter((c) => !(isEl(c) && (c.tag === 'ul' || c.tag === 'ol')))
      const para = oneLine(inline(head))
      lines.push(`${'  '.repeat(depth)}${ordered ? `${i++}.` : '-'} ${para}`)
      for (const nl of nested) lines.push(list(nl, nl.tag === 'ol', depth + 1))
    }
    return lines.join('\n')
  }
  function table(t: XElement): string {
    const rows: { cells: string[]; header: boolean }[] = []
    const collect = (n: XElement) => {
      for (const c of els(n)) {
        if (c.tag === 'tr') rows.push({ header: els(c).some((x) => x.tag === 'th'), cells: els(c).filter((x) => x.tag === 'td' || x.tag === 'th').map((x) => oneLine(blocksFlat(x.children)).replace(/\|/g, '\\|')) })
        else if (['thead', 'tbody', 'tfoot', 'colgroup'].includes(c.tag)) collect(c)
      }
    }
    collect(t)
    if (!rows.length) return ''
    const w = Math.max(...rows.map((r) => r.cells.length))
    const pad = (r: string[]) => `| ${[...r, ...Array(w - r.length).fill('')].join(' | ')} |`
    const head = rows[0].header ? rows[0].cells : Array(w).fill('')
    const body = rows[0].header ? rows.slice(1) : rows
    return [pad(head), `|${' --- |'.repeat(w)}`, ...body.map((r) => pad(r.cells))].join('\n')
  }
  /** Block content squeezed into one line (table cells, list items). */
  function blocksFlat(nodes: XNode[]): string {
    return blocks(nodes)
      .replace(/^(`{3,})[^\n]*\n([\s\S]*?)\n\1$/gm, (_, __, code: string) => `\`${code.replace(/`/g, "'").replace(/\n+/g, ' ')}\``)
      .replace(/^:::.*$/gm, '').replace(/\n+/g, ' ')
  }

  function panel(kind: string, title: string, body: XNode[]): string {
    const inner = blocks(body).trim()
    return `:::${kind}${title ? ` ${oneLine(title)}` : ''}\n${inner}\n:::`
  }
  function fence(lang: string, code: string): string {
    const body = code.replace(/\n+$/, '')
    const f = /`{3,}/.test(body) ? '````' : '```'
    return `${f}${lang}\n${body}\n${f}`
  }
  function blockMacro(m: XElement): string {
    const name = m.attrs['ac:name'] ?? ''
    const rich = find(m, 'ac:rich-text-body')
    const title = text(param(m, 'title') ?? '')
    if (PANEL[name]) return rich ? panel(PANEL[name], title, rich.children) : ''
    if (name === 'panel') return rich ? panel('info', title, rich.children) : ''
    if (name === 'expand') return rich ? panel('expand', title || 'Details', rich.children) : ''
    if (name === 'code') return fence(text(param(m, 'language') ?? '').toLowerCase().replace(/[^a-z0-9+#-]/g, ''), text(find(m, 'ac:plain-text-body') ?? ''))
    if (name === 'noformat') return fence('', text(find(m, 'ac:plain-text-body') ?? ''))
    if (name === 'quote' && rich) return blocks(rich.children).trim().split('\n').map((l) => `> ${l}`).join('\n')
    if (name === 'status' || name === 'jira') return inlineMacro(m)
    if (name === 'details' || name === 'excerpt' || name === 'section' || name === 'column' || name === 'multiexcerpt' || name === 'div' || name === 'align') return rich ? blocks(rich.children) : ''
    if (name === 'viewfile' || name === 'view-file') {
      const att = param(m, 'name') && find(param(m, 'name')!, 'ri:attachment')
      if (att?.attrs['ri:filename']) return fileLink(att, '')
    }
    if (name === 'drawio' || name === 'gliffy' || name === 'viewfile' || name === 'view-file' || name === 'widget') {
      warn(`The "${name}" macro (a diagram or an embedded file) was skipped`); return ''
    }
    if (name === 'toc') return '' // the outline of a page is shown automatically
    if (name === 'children' || name === 'pagetree') return CHILDREN
    if (DROP.has(name)) { warn(`The "${name}" macro has no equivalent and was skipped`); return '' }
    if (rich) { warn(`The "${name}" macro is not supported: its text was kept`); return blocks(rich.children) }
    warn(`The "${name}" macro has no equivalent and was skipped`)
    return ''
  }

  function blocks(nodes: XNode[]): string {
    const out: string[] = []
    let run: XNode[] = [] // loose inline content between blocks
    const flush = () => { const t = inline(run).trim(); if (t) out.push(t); run = [] }
    for (const n of nodes) {
      if (!isEl(n)) { run.push(n); continue }
      const t = n.tag
      if (/^h[1-6]$/.test(t)) { flush(); const h = oneLine(inline(n.children)); if (h) out.push(`${'#'.repeat(Number(t[1]))} ${h}`); continue }
      switch (t) {
        case 'p': { flush(); const p = inline(n.children).trim().replace(/^( {2}\n)+|( {2}\n)+$/g, ''); if (p) out.push(p); break }
        case 'ul': case 'ol': flush(); out.push(list(n, t === 'ol', 0)); break
        case 'table': flush(); out.push(table(n)); break
        case 'hr': flush(); out.push('---'); break
        case 'pre': flush(); out.push(fence('', text(n))); break
        case 'blockquote': flush(); out.push(blocks(n.children).trim().split('\n').map((l) => `> ${l}`).join('\n')); break
        case 'ac:structured-macro': case 'ac:macro': flush(); { const b = blockMacro(n); if (b.trim()) out.push(b) } break
        case 'ac:task-list': flush(); out.push(els(n, 'ac:task').map((tk) => `- [${text(find(tk, 'ac:task-status') ?? '') === 'complete' ? 'x' : ' '}] ${oneLine(inline(find(tk, 'ac:task-body')?.children ?? []))}`).join('\n')); break
        case 'ac:layout': case 'ac:layout-section': case 'ac:layout-cell': case 'div': case 'ac:rich-text-body': case 'section': flush(); out.push(blocks(n.children)); break
        case 'ac:image': case 'img': flush(); out.push(inline([n])); break
        case 'ac:adf-extension': flush(); out.push(blockAdf(n)); break
        default: run.push(n)
      }
    }
    flush()
    return out.filter((b) => b.trim()).join('\n\n')
  }

  let tree: XNode[]
  try { tree = parseFragment(xml) } catch { return { markdown: '', pictures, warnings: ['The page body could not be read'] } }
  const markdown = blocks(tree).replace(/\n{3,}/g, '\n\n').trim()
  return { markdown, pictures: [...new Set(pictures)], warnings }
}
