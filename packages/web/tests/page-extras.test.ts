import { describe, test, expect } from 'bun:test'
import { parseHTML } from 'linkedom'
import { describeSelection, findAnchor, indexText, squash } from '../lib/page-anchor'
import { dropMove, dropZone } from '../lib/page-dnd'
import type { PageSummary } from '../lib/pages'

const root = (html: string) => parseHTML(`<!doctype html><html><body><div id="r">${html}</div></body></html>`).document.getElementById('r')!
const textNode = (el: Element) => el.firstChild!
const select = (start: Node, startOffset: number, text: string) => ({ startContainer: start, startOffset, toString: () => text })

describe('anchored comments', () => {
  const doc = root('<p>The quick fox.</p>\n<p>The <strong>quick</strong> dog sleeps.</p><svg><text>quick</text></svg>')

  test('the second occurrence is remembered by its surroundings and found again', () => {
    const strong = doc.querySelector('strong')!
    const anchor = describeSelection(doc, select(textNode(strong), 0, 'quick'))!
    expect(anchor).toEqual({ quote: 'quick', prefix: 'Thequickfox.The', suffix: 'dogsleeps.' })
    const index = indexText(doc)
    const at = findAnchor(index.text, anchor)!
    expect(at.start).toBe(index.text.lastIndexOf('quick'))
    expect(index.nodes[at.start]).toBe(strong.firstChild as Text)
  })

  test('a selection across blocks ignores whitespace', () => {
    const p = doc.querySelector('p')!
    const anchor = describeSelection(doc, select(textNode(p), 4, 'quick fox.\nThe quick'))!
    expect(anchor.quote).toBe('quick fox. The quick')
    expect(findAnchor(indexText(doc).text, anchor)).toEqual({ start: 3, end: 3 + squash(anchor.quote).length })
  })

  test('an element boundary as selection start works', () => {
    const second = doc.querySelectorAll('p')[1]
    expect(describeSelection(doc, select(second, 1, 'quick dog'))!.prefix).toBe('Thequickfox.The')
  })

  test('changed text is reported, edits around the quote are tolerated', () => {
    expect(findAnchor('Nothinglikeit', { quote: 'quick', prefix: 'The', suffix: 'dog' })).toBeNull()
    expect(findAnchor('Averylazydoghere', { quote: 'lazy dog', prefix: 'avery', suffix: 'else' })).toEqual({ start: 5, end: 12 })
    // the original place is gone and only unrelated occurrences of a short quote remain
    expect(findAnchor('xxtheyyzztheww', { quote: 'the', prefix: 'Ab', suffix: 'cd' })).toBeNull()
    expect(findAnchor('abc', { quote: '   ' })).toBeNull()
  })
})

const page = (id: number, parentId: number | null, position: number): PageSummary => ({ id, parentId, position, title: `p${id}`, projectKey: null, locked: false, archived: false, version: 1, author: null, createdAt: '', updatedAt: '' })

describe('drag and drop in the page tree', () => {
  // 1 (2, 3), 4, 5
  const pages = [page(1, null, 0), page(2, 1, 0), page(3, 1, 1), page(4, null, 1), page(5, null, 2)]

  test('zones', () => {
    expect([dropZone(0.1), dropZone(0.5), dropZone(0.9)]).toEqual(['before', 'inside', 'after'])
  })
  test('before, after and inside', () => {
    expect(dropMove(pages, 5, 4, 'before')).toEqual({ parentId: null, beforeId: 4 })
    expect(dropMove(pages, 5, 1, 'after')).toEqual({ parentId: null, beforeId: 4 })
    expect(dropMove(pages, 1, 5, 'after')).toEqual({ parentId: null })
    expect(dropMove(pages, 5, 4, 'inside')).toEqual({ parentId: 4 })
    expect(dropMove(pages, 4, 3, 'before')).toEqual({ parentId: 1, beforeId: 3 })
    // below an open page: first among its children; below a closed one: next sibling
    expect(dropMove(pages, 4, 1, 'after', new Set([1]))).toEqual({ parentId: 1, beforeId: 2 })
    expect(dropMove(pages, 2, null, 'inside')).toEqual({ parentId: null })
  })
  test('impossible and pointless drops', () => {
    expect(dropMove(pages, 1, 2, 'inside')).toBeNull()
    expect(dropMove(pages, 1, 1, 'before')).toBeNull()
    expect(dropMove(pages, 2, 1, 'inside')).toBeNull()
    expect(dropMove(pages, 4, 5, 'before')).toBeNull()
    expect(dropMove(pages, 5, 4, 'after')).toBeNull()
    expect(dropMove(pages, 5, null, 'inside')).toBeNull()
  })
})
