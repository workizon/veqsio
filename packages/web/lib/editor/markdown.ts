/**
 * Markdown <-> visual editor document. The rule is "never lose text":
 *  - every top-level block remembers the source it was read from, and is written back byte for byte while unchanged;
 *  - a block is only shown visually when its rewritten form renders to the same HTML as its source (checked with the
 *    page renderer itself); otherwise it is kept as a raw Markdown block;
 *  - a page that cannot be handled like that (Jira wiki markup, reference links, ...) is not opened visually at all.
 */
import { getSchema, type JSONContent } from '@tiptap/core'
import { Fragment, type Node as PMNode, type Schema } from '@tiptap/pm/model'
import { MarkdownSerializer } from 'prosemirror-markdown'
import { createRenderer, looksLikeWikiMarkup, renderMarkdown } from '../rich-text'
import { ATOMS, editorExtensions } from './schema'

export type FallbackReason = 'wiki' | 'references' | 'line-endings' | 'roundtrip'
export type ParseResult = { ok: true; doc: JSONContent; eol: '\n' | '\r\n' } | { ok: false; reason: FallbackReason }

let schemaCache: Schema | null = null
export const editorSchema = () => (schemaCache ??= getSchema(editorExtensions()))

/* ------------------------------ serialize ------------------------------ */

type Spec = ConstructorParameters<typeof MarkdownSerializer>
type State = any // prosemirror-markdown does not type the inline buffer and the custom options it offers

const bareLink = (node: PMNode): boolean => {
  const link = node.marks.find((m) => m.type.name === 'link')
  if (!link || link.attrs.title || node.marks.length > 1 || !node.isText) return false
  const text = node.text!
  const href = String(link.attrs.href ?? '')
  return !/\s/.test(text) && (href === text ? /^(https?:\/\/|mailto:)/i.test(text) : href === `http://${text}` || href === `mailto:${text}`)
}

const encodeUrl = (u: string) => u.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}`)
const quoteTitle = (t: unknown) => (t ? ` "${String(t).replace(/["\\]/g, '\\$&')}"` : '')

function writeText(state: State, node: PMNode, parent: PMNode, index: number) {
  const linked = node.marks.find((m) => m.type.name === 'link')
  if (bareLink(node) && !(index > 0 && linked!.isInSet(parent.child(index - 1).marks))) return state.text(node.text!, false)
  if (node.marks.some((m) => m.type.name === 'code')) return state.text(node.text!, false)
  const inline = state.inlineContext as { text: string; start: boolean } | null
  const startOfLine = !!inline && ((inline.start && !inline.text) || inline.text.endsWith('\n'))
  let escaped: string = state.esc(node.text!, startOfLine)
  // line starts that esc() does not know: setext underline, table row, panel fence, "1)" list
  if (startOfLine) escaped = escaped.replace(/^(\s*)(=+\s*$|\||:::|\+$)/, '$1\\$2').replace(/^(\s*\d+)([.)])(\s|$)/, '$1\\$2$3')
  // "&copy;" typed as text must stay text
  state.text(escaped.replace(/&(?=(#\d+|#x[\da-fA-F]+|[A-Za-z][A-Za-z\d]+);)/g, '&amp;'), false)
}

function tableRow(state: State, row: PMNode): string {
  const cells: string[] = []
  row.forEach((cell) => {
    const text = cell.childCount && cell.firstChild!.content.size ? serializeInline(cell.firstChild!) : ''
    cells.push(text.replace(/\\?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|'))
  })
  return `| ${cells.join(' | ')} |`
}

const nodes: Spec[0] = {
  doc: (state, node) => state.renderContent(node),
  paragraph: (state, node) => { state.renderInline(node); state.closeBlock(node) },
  heading: (state, node) => { state.write(`${'#'.repeat(node.attrs.level)} `); state.renderInline(node, false); state.closeBlock(node) },
  blockquote: (state, node) => state.wrapBlock('> ', null, node, () => state.renderContent(node)),
  codeBlock: (state, node) => {
    const runs = node.textContent.match(/`{3,}/g)
    const fence = runs ? `${runs.sort().slice(-1)[0]}\`` : '```'
    state.write(`${fence}${node.attrs.language || ''}\n`)
    if (node.textContent) { state.text(node.textContent, false); state.write('\n') }
    state.write(fence)
    state.closeBlock(node)
  },
  horizontalRule: (state, node) => { state.write('---'); state.closeBlock(node) },
  bulletList: (state, node) => state.renderList(node, '  ', () => `${(state as State).options.bullet || '-'} `),
  orderedList: (state, node) => {
    const start = node.attrs.start ?? 1
    const width = String(start + node.childCount - 1).length
    const mark = (state as State).options.delimiter || '.'
    state.renderList(node, ' '.repeat(width + 2), (i) => `${' '.repeat(width - String(start + i).length)}${start + i}${mark} `)
  },
  listItem: (state, node) => {
    if (node.attrs.checked !== null) state.write(node.attrs.checked ? '[x] ' : '[ ] ')
    state.renderContent(node)
  },
  text: (state, node, parent, index) => writeText(state as State, node, parent, index),
  hardBreak: (state, node, parent, index) => {
    for (let i = index + 1; i < parent.childCount; i++) {
      if (parent.child(i).type !== node.type) {
        if (parent.type.name === 'heading') state.write(' ')
        else state.write(index > 0 && parent.child(index - 1).type === node.type ? '\\\n' : '\n')
        return
      }
    }
  },
  image: (state, node) => {
    const alt = String(node.attrs.alt ?? '').replace(/[\\\[\]]/g, '\\$&')
    state.write(`![${alt}](${encodeUrl(String(node.attrs.src ?? ''))}${quoteTitle(node.attrs.title)})`)
  },
  mention: (state, node) => state.write(`@${node.attrs.name}`),
  panel: (state, node) => {
    const title = String(node.attrs.title ?? '').trim()
    state.write(`:::${node.attrs.kind}${title ? ` ${title}` : ''}\n`)
    state.renderContent(node)
    ;(state as State).flushClose(1)
    state.write(':::')
    state.closeBlock(node)
  },
  rawBlock: (state, node) => { state.text(node.textContent, false); state.closeBlock(node) },
  table: (state, node) => {
    const lines: string[] = []
    node.forEach((row, _o, i) => {
      lines.push(tableRow(state as State, row))
      if (i === 0) {
        const marks: string[] = []
        row.forEach((c) => marks.push(c.attrs.align === 'center' ? ':---:' : c.attrs.align === 'right' ? '---:' : c.attrs.align === 'left' ? ':---' : '---'))
        lines.push(`| ${marks.join(' | ')} |`)
      }
    })
    lines.forEach((l, i) => { if (i) (state as State).ensureNewLine(); state.write(l) })
    state.closeBlock(node)
  },
}
nodes.tableRow = nodes.tableHeader = nodes.tableCell = () => {}

const emphasis = (mark: string) => ({ open: mark, close: mark, mixable: true, expelEnclosingWhitespace: true })

const marks: Spec[1] = {
  italic: emphasis('*'),
  bold: emphasis('**'),
  strike: emphasis('~~'),
  link: {
    open: (state, mark, parent, index) => {
      const bare = bareLink(parent.child(index)) && !(index + 1 < parent.childCount && mark.isInSet(parent.child(index + 1).marks))
      ;(state as State).bareLink = bare
      return bare ? '' : '['
    },
    close: (state, mark) => {
      if ((state as State).bareLink) { (state as State).bareLink = false; return '' }
      return `](${encodeUrl(String(mark.attrs.href ?? ''))}${quoteTitle(mark.attrs.title)})`
    },
    mixable: true,
  },
  code: {
    open: (_s, _m, parent, index) => ticks(parent.child(index), -1),
    close: (_s, _m, parent, index) => ticks(parent.child(index - 1), 1),
    escape: false,
  },
}

function ticks(node: PMNode, side: number): string {
  const runs = node.isText ? node.text!.match(/`+/g) : null
  const len = runs ? Math.max(...runs.map((r) => r.length)) : 0
  const pad = len > 0 ? ' ' : ''
  return side < 0 ? '`'.repeat(len + 1) + pad : pad + '`'.repeat(len + 1)
}

const serializer = new MarkdownSerializer(nodes, marks, { strict: false })

function serializeInline(paragraph: PMNode): string {
  const s = paragraph.type.schema
  return serializer.serialize(s.node('doc', null, [s.node('paragraph', null, paragraph.content)]), { tightLists: true })
}

/** Puts back the marks of pictures, mentions and line breaks that a live session cannot carry (see schema.ts). */
function restoreMarks(node: PMNode): PMNode {
  if (node.isText) return node
  if (node.isInline) {
    if (node.marks.length || !node.attrs.mdMarks) return node
    try { return node.mark((JSON.parse(node.attrs.mdMarks) as unknown[]).map((m) => node.type.schema.markFromJSON(m))) } catch { return node }
  }
  const children: PMNode[] = []
  let changed = false
  node.forEach((c) => { const r = restoreMarks(c); changed ||= r !== c; children.push(r) })
  return changed ? node.copy(Fragment.fromArray(children)) : node
}

/** The canonical Markdown of one top-level block. */
function canonical(node: PMNode, options: Record<string, unknown> = {}): string {
  if (node.type.name === 'rawBlock') return node.textContent
  const s = node.type.schema
  return serializer.serialize(s.node('doc', null, [restoreMarks(node)]), { tightLists: true, ...options } as any)
}

const cache = new WeakMap<PMNode, string>()
const canonicalCached = (n: PMNode) => {
  let v = cache.get(n)
  if (v === undefined) cache.set(n, (v = canonical(n)))
  return v
}

/** The document as Markdown; unchanged blocks and the blank lines between them are exactly as they were read. */
export function serializeMarkdown(doc: PMNode, eol: '\n' | '\r\n' = '\n'): string {
  let out = ''
  let prev: { node: PMNode; same: boolean } | null = null
  doc.forEach((node) => {
    if (node.type.name === 'paragraph' && node.content.size === 0) return
    let text = canonicalCached(node)
    const a = node.attrs
    const same = a.mdSrc !== null && a.mdSrc !== undefined && a.mdCanon === text
    if (same) text = a.mdSrc
    if (prev) {
      const p = prev.node.attrs
      const consecutive = prev.same && same && a.mdIdx === p.mdIdx + 1
      // two different lists of the same kind would merge into one: give the second another marker
      if (!consecutive && !same && prev.node.type === node.type && (node.type.name === 'bulletList' || node.type.name === 'orderedList')) {
        text = canonical(node, { bullet: '*', delimiter: ')' })
      }
      out += (consecutive ? p.mdSep : '\n\n') + text
    } else {
      out = (same && a.mdIdx === 0 ? a.mdLead ?? '' : '') + text
    }
    prev = { node, same }
  })
  const last = (prev as { node: PMNode } | null)?.node.attrs
  if (last?.mdLast) out += last.mdSep ?? ''
  return eol === '\n' ? out : out.replace(/\n/g, eol)
}

/* ------------------------------ parse ------------------------------ */

type Token = ReturnType<ReturnType<typeof createRenderer>['parse']>[number]

let tokenizer: ReturnType<typeof createRenderer> | null = null
function tokens(src: string, env: Record<string, unknown> = {}): Token[] {
  if (!tokenizer) {
    tokenizer = createRenderer()
    tokenizer.core.ruler.disable('veqsio_inline_extras')
  }
  return tokenizer.parse(src, env)
}

const MENTION = /(^|[\s(])@([A-Za-z0-9][\w.\-]{0,63})/g

function inlineContent(children: Token[]): JSONContent[] {
  const out: JSONContent[] = []
  const stack: Array<{ type: string; attrs?: Record<string, unknown> }> = []
  const withMarks = () => (stack.length ? { marks: stack.map((m) => ({ ...m })) } : {})
  const text = (t: string) => {
    if (!t) return
    const prev = out[out.length - 1]
    const m = withMarks()
    if (prev?.type === 'text' && JSON.stringify(prev.marks) === JSON.stringify((m as JSONContent).marks)) prev.text += t
    else out.push({ type: 'text', text: t, ...m })
  }
  for (const t of children) {
    switch (t.type) {
      case 'text': {
        if (stack.some((m) => m.type === 'link')) { text(t.content); break }
        let last = 0
        for (const m of t.content.matchAll(MENTION)) {
          const at = m.index! + m[1].length
          text(t.content.slice(last, at))
          out.push({ type: 'mention', attrs: { name: m[2] }, ...withMarks() })
          last = at + 1 + m[2].length
        }
        text(t.content.slice(last))
        break
      }
      case 'softbreak':
      case 'hardbreak': out.push({ type: 'hardBreak', ...withMarks() }); break
      case 'code_inline': if (t.content) out.push({ type: 'text', text: t.content, marks: [...stack.map((m) => ({ ...m })), { type: 'code' }] }); break
      case 'strong_open': stack.push({ type: 'bold' }); break
      case 'em_open': stack.push({ type: 'italic' }); break
      case 's_open': stack.push({ type: 'strike' }); break
      case 'link_open': stack.push({ type: 'link', attrs: { href: t.attrGet('href'), title: t.attrGet('title') } }); break
      case 'strong_close':
      case 'em_close':
      case 's_close':
      case 'link_close': stack.pop(); break
      case 'image':
        out.push({ type: 'image', attrs: { src: t.attrGet('src'), alt: (t.children ?? []).map((c) => c.content).join(''), title: t.attrGet('title') }, ...withMarks() })
        break
      default: text(t.content)
    }
  }
  return out
}

/** Index of the token that closes the block opened at `i`. */
function closing(list: Token[], i: number): number {
  if (list[i].nesting !== 1) return i
  let depth = 0
  for (let j = i; j < list.length; j++) {
    depth += list[j].nesting
    if (depth === 0) return j
  }
  return list.length - 1
}

function blocks(list: Token[]): JSONContent[] {
  const out: JSONContent[] = []
  for (let i = 0; i < list.length; i++) {
    const t = list[i]
    const end = closing(list, i)
    const inner = list.slice(i + 1, end)
    const inline = () => inlineContent(inner[0]?.children ?? [])
    switch (t.type) {
      case 'paragraph_open': out.push({ type: 'paragraph', content: inline() }); break
      case 'heading_open': out.push({ type: 'heading', attrs: { level: Number(t.tag.slice(1)) }, content: inline() }); break
      case 'blockquote_open': out.push({ type: 'blockquote', content: blocks(inner) }); break
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const items: JSONContent[] = []
        let tight = false
        for (let j = 0; j < inner.length; j++) {
          const close = closing(inner, j)
          const body = inner.slice(j + 1, close)
          if (body.some((b) => b.type === 'paragraph_open' && b.hidden && b.level === t.level + 2)) tight = true
          const content = blocks(body)
          let checked: boolean | null = null
          const first = content[0]?.type === 'paragraph' ? content[0].content?.[0] : undefined
          const m = first?.type === 'text' && !first.marks ? /^\[([ xX])\]\s+/.exec(first.text!) : null
          if (m) {
            checked = m[1] !== ' '
            first!.text = first!.text!.slice(m[0].length)
            if (!first!.text) content[0].content!.shift()
          }
          if (content[0]?.type !== 'paragraph') content.unshift({ type: 'paragraph' })
          items.push({ type: 'listItem', attrs: { checked }, content })
          j = close
        }
        const ordered = t.type === 'ordered_list_open'
        out.push({ type: ordered ? 'orderedList' : 'bulletList', attrs: { tight, ...(ordered ? { start: Number(t.attrGet('start') ?? 1) } : {}) }, content: items })
        break
      }
      case 'fence':
      case 'code_block': {
        const code = t.content.replace(/\n$/, '')
        out.push({ type: 'codeBlock', attrs: { language: t.info?.trim() || null }, content: code ? [{ type: 'text', text: code }] : [] })
        break
      }
      case 'hr': out.push({ type: 'horizontalRule' }); break
      case 'veqsio_panel_open': {
        const meta = t.meta as { kind: string; title: string }
        const content = blocks(inner)
        out.push({ type: 'panel', attrs: { kind: meta.kind, title: meta.title }, content: content.length ? content : [{ type: 'paragraph' }] })
        break
      }
      case 'table_open': {
        const rows: JSONContent[] = []
        let cells: JSONContent[] = []
        for (let j = 0; j < inner.length; j++) {
          const c = inner[j]
          if (c.type === 'tr_open') cells = []
          else if (c.type === 'tr_close') rows.push({ type: 'tableRow', content: cells })
          else if (c.type === 'th_open' || c.type === 'td_open') {
            const a = /text-align:(left|center|right)/.exec(String(c.attrGet('style') ?? ''))
            cells.push({
              type: c.type === 'th_open' ? 'tableHeader' : 'tableCell', attrs: { align: a?.[1] ?? null },
              content: [{ type: 'paragraph', content: inlineContent(inner[j + 1]?.children ?? []) }],
            })
          }
        }
        out.push({ type: 'table', content: rows })
        break
      }
      default: out.push({ type: 'rawBlock', content: t.content ? [{ type: 'text', text: t.content }] : [] })
    }
    i = end
  }
  return out
}

function keepAtomMarks(n: JSONContent): JSONContent {
  if (n.marks && ATOMS.includes(n.type!)) return { ...n, attrs: { ...n.attrs, mdMarks: JSON.stringify(n.marks) } }
  return n.content ? { ...n, content: n.content.map(keepAtomMarks) } : n
}

const normalizeHtml = (html: string) => html.replace(/>\n+</g, '><').trim()

/** A visual node for one block of source, or a raw block when the visual form would not mean the same. */
function blockNode(src: string, list: Token[]): JSONContent {
  try {
    const parsed = blocks(list).map(keepAtomMarks)
    if (parsed.length === 1) {
      const node = editorSchema().nodeFromJSON(parsed[0])
      node.check()
      const canon = canonical(node)
      if (normalizeHtml(renderMarkdown(canon)) === normalizeHtml(renderMarkdown(src))) return { ...parsed[0], attrs: { ...parsed[0].attrs, mdCanon: canon } }
    }
  } catch { /* shown as source */ }
  return { type: 'rawBlock', attrs: { mdCanon: src }, content: [{ type: 'text', text: src }] }
}

export function parseMarkdown(body: string): ParseResult {
  let eol: '\n' | '\r\n' = '\n'
  let src = body
  if (src.includes('\r')) {
    if (/\r(?!\n)|(?<!\r)\n/.test(src)) return { ok: false, reason: 'line-endings' }
    eol = '\r\n'
    src = src.replace(/\r\n/g, '\n')
  }
  if (src.includes('\u0000')) return { ok: false, reason: 'roundtrip' }
  if (looksLikeWikiMarkup(src)) return { ok: false, reason: 'wiki' }
  const env: { references?: Record<string, unknown> } = {}
  const all = tokens(src, env)
  if (env.references && Object.keys(env.references).length) return { ok: false, reason: 'references' }

  const lines = src.split('\n')
  const starts: number[] = [0]
  for (const l of lines) starts.push(starts[starts.length - 1] + l.length + 1)

  const segments: Array<{ from: number; to: number; list: Token[] }> = []
  for (let i = 0; i < all.length; i++) {
    const end = closing(all, i)
    const map = all[i].map
    if (!map) return { ok: false, reason: 'roundtrip' }
    const first = map[0]
    let last = (all[i].type === 'veqsio_panel_open' ? map[1] + 1 : map[1]) - 1
    while (last > first && !lines[last]?.trim()) last--
    segments.push({ from: starts[first], to: starts[last] + lines[last].length, list: all.slice(i, end + 1) })
    i = end
  }

  const content: JSONContent[] = []
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]
    const next = i + 1 < segments.length ? segments[i + 1].from : src.length
    const lead = i === 0 ? src.slice(0, s.from) : ''
    const sep = src.slice(s.to, next)
    // text that belongs to no block would be lost
    if (s.to > next || lead.trim() || sep.trim()) return { ok: false, reason: 'roundtrip' }
    const text = src.slice(s.from, s.to)
    const node = blockNode(text, s.list)
    content.push({ ...node, attrs: { ...node.attrs, mdSrc: text, mdSep: sep, mdLead: lead, mdIdx: i, mdLast: i === segments.length - 1 } })
  }
  if (!segments.length && src.trim()) return { ok: false, reason: 'roundtrip' }
  const doc: JSONContent = { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
  try {
    const node = editorSchema().nodeFromJSON(doc)
    node.check()
    if (serializeMarkdown(node, eol) !== (segments.length ? body : '')) return { ok: false, reason: 'roundtrip' }
    if (!segments.length && body !== '') return { ok: false, reason: 'roundtrip' }
  } catch {
    return { ok: false, reason: 'roundtrip' }
  }
  return { ok: true, doc, eol }
}
