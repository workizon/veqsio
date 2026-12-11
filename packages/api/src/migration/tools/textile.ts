import { CHILDREN } from '../wiki/model'

/**
 * Redmine's default text format (Textile) -> Veqsio Markdown. The rules follow the page "RedmineTextFormattingTextile" of the Redmine wiki:
 * headings `h1.`, blockquotes `bq.`, bold/italic/underline/strike/mono (`*x*`, `_x_`, `+x+`, `-x-`, `@x@`), super/subscript, colour spans, links
 * `"text":url`, images `!file.png!` / `!url(title)!`, lists `*` and `#`, tables with control sequences (`|_.`, `\n`, `/n`), `<pre>`, `<notextile>`,
 * `{{toc}}`, `{{child_pages}}`, `{{collapse(title)…}}`, wiki links `[[Page|label]]`. Redmine links (#12, version:1.0, source:…) stay as text.
 * Text that looks like Markdown is returned unchanged (Redmine can be set to Markdown or CommonMark).
 */
export interface TextileResult { markdown: string; pictures: string[]; warnings: string[] }

const TEXTILE_HINT = /^(h[1-6]|bq|p|bc)[<>=()]*\.\s|^\|_?\.|!\S+!|"[^"\n]+":\S+|^(\*+|#+)\s+\S|\{\{(toc|child_pages|collapse)/m
const MARKDOWN_HINT = /^#{1,6}\s+\S|```|\*\*\S|\]\(\S|^>\s|^\s*[-*]\s+\[[ x]\]/m

/** Redmine's formatting is a site-wide setting the API does not expose: decide per text. */
export function looksLikeTextile(s: string): boolean {
  if (!s) return false
  return TEXTILE_HINT.test(s) && !(MARKDOWN_HINT.test(s) && !/^(h[1-6]|bq)\.\s/m.test(s))
}

export function convertRedmineText(src: string, mode: 'auto' | 'textile' | 'markdown', opts: { wiki?: boolean } = {}): TextileResult {
  if (mode === 'markdown' || (mode === 'auto' && !looksLikeTextile(src))) return { markdown: src ?? '', pictures: [], warnings: [] }
  return convertTextile(src, opts)
}

export function convertTextile(src: string, opts: { wiki?: boolean } = {}): TextileResult {
  const pictures: string[] = []; const warnings: string[] = []
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w) }
  const stash: string[] = []
  const keep = (s: string) => { stash.push(s); return `\u0001${stash.length - 1}\u0002` }
  const unkeep = (s: string): string => { let r = s; for (let i = 0; i < 4 && /\u0001\d+\u0002/.test(r); i++) r = r.replace(/\u0001(\d+)\u0002/g, (_, n) => stash[Number(n)]); return r }
  const fence = (lang: string, c: string) => { const b = c.replace(/^\n|\n+$/g, ''); const f = /`{3,}/.test(b) ? '````' : '```'; return `${f}${lang}\n${b}\n${f}` }
  const esc = (s: string) => s.replace(/([\\`*_[\]<>|])/g, '\\$1')

  let t = (src ?? '').replace(/\r\n?/g, '\n')
  t = t.replace(/<notextile>([\s\S]*?)<\/notextile>/g, (_, c: string) => keep(esc(c)))
  t = t.replace(/<pre>\s*<code(?:\s+class="([\w+#-]+)")?\s*>([\s\S]*?)<\/code>\s*<\/pre>/g, (_, lang: string | undefined, c: string) => keep(`\n\n${fence((lang ?? '').toLowerCase(), decode(c))}\n\n`))
  t = t.replace(/<pre>([\s\S]*?)<\/pre>/g, (_, c: string) => keep(`\n\n${fence('', decode(c))}\n\n`))
  t = t.replace(/\{\{collapse(?:\(([^)]*)\))?\s*\n([\s\S]*?)\n?\}\}/g, (_, title: string | undefined, body: string) => keep(`\n\n:::expand ${(title ?? '').split(',')[0].trim() || 'Details'}\n${convertTextile(body, opts).markdown}\n:::\n\n`))
  t = t.replace(/^\s*\{\{>?toc\}\}\s*$/gm, '') // the outline of a page is shown automatically
  t = t.replace(/^\s*\{\{(child_pages|children)\b[^}]*\}\}\s*$/gm, `\n${CHILDREN}\n`)
  t = t.replace(/\{\{([\w]+)[^}]*\}\}/g, (_, name: string) => { warn(`The macro "${name}" has no equivalent and was removed`); return '' })

  function decode(s: string) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&') }

  function inline(line: string): string {
    let s = line
    // wiki links first: [[Page]], [[Page|label]], [[Page#anchor]], [[project:Page]]
    s = s.replace(/\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (_, target: string, label?: string) => {
      const name = target.split('#')[0].replace(/^[\w-]+:/, '').replace(/_/g, ' ').trim()
      if (!opts.wiki || !name) return keep(esc(label ?? target))
      return keep(`[${esc(label ?? name)}](veqsio-page:${encodeURIComponent(name)})`)
    })
    // images: !url! !>url! !url(title)! !{style}file.png! !url!:link
    s = s.replace(/!([<>=]?)(?:\{[^}]*\})?([^\s!()]+?)(?:\(([^)]*)\))?!(?::(\S+))?/g, (_, _al: string, ref: string, title?: string, link?: string) => {
      const img = /^(https?:)?\/\//.test(ref) ? `![${esc(title ?? '')}](${ref})` : (() => { pictures.push(ref); return `![${esc(title ?? ref)}](attachment:${encodeURI(ref)})` })()
      return keep(link ? `[${img}](${link})` : img)
    })
    s = s.replace(/"([^"\n]+?)":((?:https?|ftp|ftps|mailto):\S*[^\s.,;:!?)\]])/g, (_, label: string, url: string) => keep(`[${esc(label)}](${url})`))
    s = s.replace(/(^|[\s(])((?:https?|ftp):\/\/[^\s<>\u0001)]*[^\s<>\u0001).,;:!?])/g, (_, pre: string, url: string) => pre + keep(`[${url}](${url})`))
    s = s.replace(/@([^@\s][^@\n]*?)@/g, (_, c: string) => keep('`' + c.replace(/`/g, "'") + '`'))
    s = s.replace(/%\{[^}]*\}([^%\n]*)%/g, '$1') // colour and background spans
    s = s.replace(/\^([^^\s][^^\n]*?)\^/g, '$1').replace(/(?<=\w)~([^~\s][^~\n]*?)~/g, '$1') // super/subscript have no Markdown form
    s = s.replace(/(^|[\s(>])\*_([^*_\n]+?)_\*(?=$|[\s.,;:!?)])/g, '$1***$2***')
    s = s.replace(/(^|[\s(>])\*([^*\s][^*\n]*?)\*(?=$|[\s.,;:!?)])/g, '$1**$2**')
    s = s.replace(/(^|[\s(>])_([^_\s][^_\n]*?)_(?=$|[\s.,;:!?)])/g, '$1*$2*')
    s = s.replace(/(^|[\s(>])\+([^+\s][^+\n]*?)\+(?=$|[\s.,;:!?)])/g, '$1$2')
    s = s.replace(/(^|[\s(>])-([^-\s][^-\n]*?)-(?=$|[\s.,;:!?)])/g, '$1~~$2~~')
    return unkeep(s)
  }

  const out: string[] = []
  const lines = t.split('\n')
  let para: string[] = []
  const flush = () => { if (para.length) { out.push(inline(para.join('  \n'))); para = [] } }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (!l.trim()) { flush(); continue }
    if (/^\u0001\d+\u0002\s*$/.test(l)) { flush(); out.push(l.trim()); continue }
    const h = /^h([1-6])[<>=()]*(?:\{[^}]*\})?\.\s+(.*)$/.exec(l)
    if (h) { flush(); out.push(`${'#'.repeat(Number(h[1]))} ${inline(h[2])}`); continue }
    const bq = /^bq[<>=()]*\.\s+(.*)$/.exec(l)
    if (bq) { flush(); const body = [bq[1]]; while (i + 1 < lines.length && lines[i + 1].trim()) body.push(lines[++i]); out.push(body.map((x) => `> ${inline(x)}`).join('\n')); continue }
    const pp = /^p[<>=()]*(?:\{[^}]*\})?\.\s+(.*)$/.exec(l)
    if (pp) { flush(); para.push(pp[1]); continue }
    if (/^----+\s*$/.test(l)) { flush(); out.push('---'); continue }
    const q = /^(>+)\s?(.*)$/.exec(l)
    if (q) { flush(); out.push(`${'>'.repeat(q[1].length)} ${inline(q[2])}`); continue }
    const li = /^(\*+|#+)\s+(.*)$/.exec(l)
    if (li) {
      flush()
      const depth = li[1].length
      const item = `${'  '.repeat(depth - 1)}${li[1][0] === '#' ? '1.' : '-'} ${inline(li[2])}`
      if (/^\s*(-|\d+\.) /.test(out[out.length - 1] ?? '')) out[out.length - 1] += '\n' + item; else out.push(item)
      continue
    }
    if (/^table(\{[^}]*\})?\.\s*$/.test(l)) continue
    if (/^\|/.test(l)) {
      flush()
      const rows: { head: boolean; cells: string[] }[] = []
      for (; i < lines.length && /^\|/.test(lines[i]); i++) {
        let row = lines[i]
        // a cell may run over several lines until the closing pipe
        while (!/\|\s*$/.test(row) && i + 1 < lines.length) row += ' ' + lines[++i]
        const protectedRow = row.replace(/\[\[[^\]]*\]\]|\u0001\d+\u0002/g, (m) => keep(m))
        const cells = protectedRow.replace(/^\||\|\s*$/g, '').split('|')
        let head = false
        const texts = cells.map((c) => {
          let x = unkeep(c)
          const ctl = /^((?:_|\\\d+|\/\d+|[<=>^~])*)\.?\s?/.exec(x)
          if (/^(_|\\\d|\/\d|[<=>^~])+\./.test(x) || /^_\./.test(x)) { if (/^_/.test(x)) head = true; x = x.replace(/^((?:_|\\\d+|\/\d+|[<=>^~])+)\.\s?/, '') } else void ctl
          return inline(x.trim()).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
        })
        rows.push({ head, cells: texts })
      }
      i--
      const w = Math.max(...rows.map((r) => r.cells.length))
      const pad = (r: string[]) => `| ${[...r, ...Array(w - r.length).fill('')].join(' | ')} |`
      const headed = rows[0].head
      out.push([pad(headed ? rows[0].cells : Array(w).fill('')), `|${' --- |'.repeat(w)}`, ...(headed ? rows.slice(1) : rows).map((r) => pad(r.cells))].join('\n'))
      continue
    }
    para.push(l)
  }
  flush()
  return { markdown: unkeep(out.join('\n\n')).replace(/\n{3,}/g, '\n\n').trim(), pictures: [...new Set(pictures)], warnings }
}
