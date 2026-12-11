import { XMLParser } from 'fast-xml-parser'

/** A small ordered element tree, built with fast-xml-parser, so converters can walk mixed content (text between tags) in document order. */
export type XNode = string | XElement
export interface XElement { tag: string; attrs: Record<string, string>; children: XNode[] }

const NAMED: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', ndash: '–', mdash: '—',
  hellip: '…', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', bull: '•', middot: '·', euro: '€', times: '×', rarr: '→', larr: '←',
}
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''
    }
    return NAMED[e.toLowerCase()] ?? m
  })
}

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '@_', trimValues: false, cdataPropName: '#cdata', processEntities: false, parseTagValue: false, parseAttributeValue: false })

function convert(items: any[]): XNode[] {
  const out: XNode[] = []
  for (const it of items) {
    for (const k of Object.keys(it)) {
      if (k === ':@') continue
      if (k === '#text') { out.push(decodeEntities(String(it[k]))); continue }
      if (k === '#cdata') { out.push(it[k].map((t: any) => t['#text'] ?? '').join('')); continue }
      if (k.startsWith('?') || k.startsWith('!')) continue
      const attrs: Record<string, string> = {}
      for (const [a, v] of Object.entries((it[':@'] ?? {}) as Record<string, unknown>)) attrs[a.replace(/^@_/, '')] = decodeEntities(String(v))
      out.push({ tag: k, attrs, children: convert(it[k] ?? []) })
    }
  }
  return out
}

/** Parses a fragment (several root elements are fine). Never throws for markup that merely looks odd. */
export function parseFragment(xml: string): XNode[] {
  return convert(parser.parse(`<_r>${xml}</_r>`)[0]?._r ?? [])
}
export function parseDocument(xml: string): XNode[] { return convert(parser.parse(xml)) }

export const isEl = (n: XNode | undefined): n is XElement => typeof n === 'object' && n !== null
export const els = (n: XElement, tag?: string) => n.children.filter((c): c is XElement => isEl(c) && (!tag || c.tag === tag))
export const find = (n: XElement, tag: string): XElement | undefined => els(n, tag)[0]
export function text(n: XNode | XNode[]): string {
  if (typeof n === 'string') return n
  if (Array.isArray(n)) return n.map(text).join('')
  return n.children.map(text).join('')
}
/** First element with this tag anywhere below. */
export function deep(n: XNode[] | XElement, tag: string): XElement | undefined {
  const list = Array.isArray(n) ? n : n.children
  for (const c of list) { if (!isEl(c)) continue; if (c.tag === tag) return c; const f = deep(c, tag); if (f) return f }
  return undefined
}
export function deepAll(n: XNode[] | XElement, tag: string, acc: XElement[] = []): XElement[] {
  const list = Array.isArray(n) ? n : n.children
  for (const c of list) { if (!isEl(c)) continue; if (c.tag === tag) acc.push(c); deepAll(c, tag, acc) }
  return acc
}
