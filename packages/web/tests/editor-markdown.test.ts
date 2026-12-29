import { describe, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { prosemirrorJSONToYDoc, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { editorSchema, parseMarkdown, serializeMarkdown } from '../lib/editor/markdown'
import { renderMarkdown } from '../lib/rich-text'

/** open + save without changes */
function roundTrip(src: string) {
  const r = parseMarkdown(src)
  if (!r.ok) return { reason: r.reason as string, out: null as string | null, types: [] as string[] }
  const doc = editorSchema().nodeFromJSON(r.doc)
  const types: string[] = []
  doc.forEach((n) => types.push(n.type.name))
  return { reason: null, out: serializeMarkdown(doc, r.eol), types, doc }
}

/** the document rewritten from scratch, as after every block was edited */
function rewritten(src: string) {
  const r = parseMarkdown(src)
  if (!r.ok) throw new Error(r.reason)
  const strip = (n: any): any => ({ ...n, attrs: n.attrs && Object.fromEntries(Object.entries(n.attrs).filter(([k]) => !k.startsWith('md'))), content: n.content?.map(strip) })
  return serializeMarkdown(editorSchema().nodeFromJSON(strip(r.doc)))
}
const html = (s: string) => renderMarkdown(s).replace(/>\n+</g, '><').trim()

const SAMPLES: Record<string, string> = {
  empty: '',
  text: 'Hello **bold** *italic* __also bold__ _it_ ~~gone~~ `code` text.\nSecond line.\n\nNew paragraph.',
  headings: '# One\n\nTwo\n---\n\n### Three ###\n',
  table: '| Name | Qty | Price |\n|:-----|:---:|------:|\n| a \\| b | 1 | `x` |\n| **c** |  | [d](/pages/1) |\n\nafter',
  tasks: '- [ ] open\n- [x] done\n- plain\n  - [X] nested\n\n1. a\n2. b',
  lists: '* one\n* two\n\n\n+ other\n\n10. ten\n11. eleven\n\n- loose\n\n- list\n',
  panels: ':::info Title here\nText with **Markdown**.\n\n- a\n:::\n\n:::expand\nhidden\n:::\n:::warning\n```js\nx()\n```\n:::',
  mermaid: 'Intro\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n~~~\ntilde fence\n~~~\n\n    indented code\n',
  drawio: '![Diagram](/rest/api/2/pages/12/images/abc123.png)\n\nText ![a](https://example.com/a.png "t")\n',
  mentions: 'Ask @admin and (@jane.doe) or @user_name_x, not mail@example.com. PROJ-123 and UTF-8.',
  rawHtml: '<div onclick="x()">raw</div>\n\n<script>alert(1)</script>\n\na <b>bold</b> & &copy; &amp; <- arrow\n',
  links: 'See https://example.com/a_b_c?x=1&y=2 and www.example.com or <https://x.io> [t](https://x.io "Title") [bad](javascript:alert(1)) user@host.org',
  breaks: 'line one  \nline two\\\nline three',
  quote: '> quoted\n> more\n>\n> - list\n\n> second\n\n---\n\n***\n',
  escapes: '\\*not emphasis\\* \\# 1\\. 2*3*4 snake_case_name [x] {curly} a|b',
  blankLines: '\n\nstart\n\n\n\nend\n\n\n',
  crlf: '# Title\r\n\r\n- a\r\n- b\r\n\r\ntext\r\n',
  footnotes: 'a[^1] :smile: term\n: def',
  unclosedPanel: ':::info\nnever closed',
  wikiInMarkdown: '## Real markdown\n\nh1. not a heading here\n\n{code}x{code}',
}

describe('open and save without changes keeps every byte', () => {
  for (const [name, src] of Object.entries(SAMPLES)) {
    test(name, () => {
      const r = roundTrip(src)
      expect(r.reason).toBeNull()
      expect(r.out).toBe(src)
    })
  }
})

describe('pages that stay in Markdown mode', () => {
  test('Jira wiki markup', () => {
    expect(roundTrip('h1. Title\n\n||a||b||\n|1|2|\n\n[~admin] {code}x{code}').reason).toBe('wiki')
  })
  test('reference links', () => expect(roundTrip('[a][r]\n\n[r]: https://example.com').reason).toBe('references'))
  test('mixed line endings', () => expect(roundTrip('a\r\nb\nc').reason).toBe('line-endings'))
})

describe('rewritten blocks mean the same as before', () => {
  for (const [name, src] of Object.entries(SAMPLES)) {
    if (name === 'crlf') continue
    test(name, () => expect(html(rewritten(src))).toBe(html(src)))
  }
})

describe('typical content is editable visually, not kept as source', () => {
  for (const name of ['text', 'headings', 'table', 'tasks', 'lists', 'panels', 'mermaid', 'drawio', 'mentions', 'rawHtml', 'links', 'quote', 'escapes']) {
    test(name, () => expect(roundTrip(SAMPLES[name]!).types).not.toContain('rawBlock'))
  }
})

describe('editing', () => {
  const schema = editorSchema()
  const edit = (src: string, change: (json: any) => void) => {
    const r = parseMarkdown(src)
    if (!r.ok) throw new Error(r.reason)
    change(r.doc)
    return serializeMarkdown(schema.nodeFromJSON(r.doc))
  }
  test('only the edited block is rewritten', () => {
    const src = 'Title\n===\n\n* a\n* b\n\n|x|y|\n|-|-|\n|1|2|\n'
    const out = edit(src, (d) => { d.content[1].content[0].content[0].content[0].text = 'changed' })
    expect(out).toBe('Title\n===\n\n- changed\n- b\n\n|x|y|\n|-|-|\n|1|2|\n')
  })
  test('typed markup characters stay text', () => {
    const typed = '# not a heading *stars* [x](y) <b> &copy; 1) @ | `tick`'
    const out = edit('', (d) => { d.content = [{ type: 'paragraph', content: [{ type: 'text', text: typed }] }] })
    const back = roundTrip(out)
    expect(back.types).toEqual(['paragraph'])
    expect(back.doc!.textContent).toBe(typed)
  })
  test('text after a line break cannot start a block', () => {
    for (const second of ['- x', '# x', '> x', '1. x', '1) x', '===', '---', '|---|', ':::info']) {
      const out = edit('', (d) => { d.content = [{ type: 'paragraph', content: [{ type: 'text', text: 'a |' }, { type: 'hardBreak' }, { type: 'text', text: second }] }] })
      const back = roundTrip(out)
      expect([second, back.types]).toEqual([second, ['paragraph']])
      expect(back.doc!.textContent).toBe(`a |${second}`)
    }
  })
  test('a new list next to a list stays a second list', () => {
    const item = { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'new' }] }] }] }
    const out = edit('- old', (d) => { d.content.push(item) })
    expect(roundTrip(out).types).toEqual(['bulletList', 'bulletList'])
  })
  test('a deleted block does not glue its neighbours together', () => {
    const out = edit('a\n\nb\n\nc', (d) => { d.content.splice(1, 1) })
    expect(out).toBe('a\n\nc')
  })
})

describe('the shared document of a live session', () => {
  const viaYjs = (json: any) => {
    const doc = prosemirrorJSONToYDoc(editorSchema(), json, 'default')
    const copy = new Y.Doc()
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
    return editorSchema().nodeFromJSON(yXmlFragmentToProsemirrorJSON(copy.getXmlFragment('default')))
  }
  const marked = ['[![b](/a.png)](https://x.io) t', '**@admin** and *![i](/a.png)*', '**a  \nb**', '[see @admin now](https://x.io)']
  for (const [name, src] of [...Object.entries(SAMPLES), ...marked.map((m, i) => [`marked ${i}`, m] as const)]) {
    test(`keeps every byte: ${name}`, () => {
      const r = parseMarkdown(src)
      if (!r.ok) throw new Error(r.reason)
      expect(serializeMarkdown(viaYjs(r.doc), r.eol)).toBe(src)
    })
  }
})

describe('random content survives', () => {
  const bits = ['a', 'b c', '**', '*', '_', '`', '|', '#', '- ', '1. ', '> ', ':::info', ':::', '```', '[', ']', '(', ')', '<x>', '&', '@u', '  ', '\\', '~~', '\t', '![', 'http://a.io', '=', '---', '[ ] ']
  test('byte exact whenever it opens', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let opened = 0
    for (let i = 0; i < 1500; i++) {
      let src = ''
      for (let j = 0; j < 2 + rnd(25); j++) src += rnd(4) === 0 ? (rnd(3) === 0 ? '\n\n' : '\n') : bits[rnd(bits.length)]
      const r = roundTrip(src)
      if (r.out === null) continue
      opened++
      expect(r.out).toBe(src)
    }
    expect(opened).toBeGreaterThan(1000)
  })
})
