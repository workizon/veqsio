/**
 * Comments anchored to text. A comment keeps the quoted text and a few characters before and after it; the place is
 * found again in the RENDERED page. All matching ignores whitespace, so line breaks between blocks, re-wrapped
 * paragraphs and table layout do not matter.
 */
export interface TextAnchor { quote: string; prefix: string; suffix: string }

const CONTEXT = 40
const MAX_QUOTE = 2000
export const squash = (s: string) => s.replace(/\s+/g, '')

export interface TextIndex { text: string; nodes: Text[]; offsets: number[] }

/** All visible text of `root` without whitespace, and for every character the text node and offset it came from. */
export function indexText(root: Node): TextIndex {
  const chars: string[] = []
  const nodes: Text[] = []
  const offsets: number[] = []
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const data = (n as Text).data
      for (let i = 0; i < data.length; i++) {
        if (/\s/.test(data[i])) continue
        chars.push(data[i]); nodes.push(n as Text); offsets.push(i)
      }
      return
    }
    // drawn diagrams and controls added to the page are not part of its text
    if (/^(svg|style|script|button|select|textarea)$/i.test(n.nodeName)) return
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c)
  }
  walk(root)
  return { text: chars.join(''), nodes, offsets }
}

/** Index of the first indexed character at or after a DOM position. */
function positionIn(index: TextIndex, container: Node, offset: number): number {
  const { nodes, offsets } = index
  if (container.nodeType === 3) {
    let last = -1
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i] !== container) continue
      if (offsets[i] >= offset) return i
      last = i
    }
    if (last >= 0) return last + 1
  }
  const child = container.nodeType === 3 ? null : container.childNodes[offset]
  const from: Node = child ?? container
  for (let i = 0; i < nodes.length; i++) {
    // 4 = DOCUMENT_POSITION_FOLLOWING, 16 = contained by
    const rel = from.compareDocumentPosition(nodes[i])
    if (child ? nodes[i] === child || rel & (4 | 16) : rel & 4 && !(rel & 16)) return i
  }
  return nodes.length
}

/** The anchor for a selection inside `root`; null when the selection holds no text. */
export function describeSelection(root: Node, range: Pick<Range, 'startContainer' | 'startOffset' | 'toString'>): TextAnchor | null {
  const quote = range.toString().replace(/\s+/g, ' ').trim().slice(0, MAX_QUOTE).trim()
  const wanted = squash(quote)
  if (!wanted) return null
  const index = indexText(root)
  const near = positionIn(index, range.startContainer, range.startOffset)
  // the occurrence that starts at (or right after) the selection start
  let start = index.text.indexOf(wanted, near)
  if (start < 0) start = index.text.lastIndexOf(wanted, near)
  if (start < 0) return { quote, prefix: '', suffix: '' }
  const end = start + wanted.length
  return { quote, prefix: index.text.slice(Math.max(0, start - CONTEXT), start), suffix: index.text.slice(end, end + CONTEXT) }
}

/** Where the anchor is now, as [start, end) in the index; null when the text changed so much that it cannot be told. */
export function findAnchor(text: string, anchor: { quote: string; prefix?: string | null; suffix?: string | null }): { start: number; end: number } | null {
  const quote = squash(anchor.quote)
  if (!quote) return null
  const prefix = squash(anchor.prefix ?? '')
  const suffix = squash(anchor.suffix ?? '')
  let best = -1
  let bestScore = -1
  let found = 0
  for (let at = text.indexOf(quote); at >= 0 && found < 1000; at = text.indexOf(quote, at + 1)) {
    found++
    let before = 0
    while (before < prefix.length && before < at && text[at - 1 - before] === prefix[prefix.length - 1 - before]) before++
    let after = 0
    while (after < suffix.length && text[at + quote.length + after] === suffix[after]) after++
    if (before + after > bestScore) { best = at; bestScore = before + after }
  }
  if (best < 0) return null
  // Nothing around it matches: with several candidates, or a very short quote, this is probably a different place.
  if (bestScore === 0 && (prefix || suffix) && (found > 1 || quote.length < 8)) return null
  return { start: best, end: best + quote.length }
}

export function anchorRange(index: TextIndex, at: { start: number; end: number }, doc: Document): Range {
  const range = doc.createRange()
  range.setStart(index.nodes[at.start], index.offsets[at.start])
  range.setEnd(index.nodes[at.end - 1], index.offsets[at.end - 1] + 1)
  return range
}
