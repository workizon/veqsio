import { describe, expect, test } from 'bun:test'
import { deflateRawSync } from 'zlib'
import { convertStorage } from './confluence-convert'
import { convertXWiki, readXWikiExport } from './xwiki'
import { readConfluenceExport } from './confluence'
import { orderPages, resolveBody } from './import'
import { readZip } from './zip'

/** Builds a ZIP in memory (deflate) so the readers are tested without fixtures on disk. */
function zip(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let off = 0
  for (const [name, data] of Object.entries(files)) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data); const c = deflateRawSync(raw); const n = Buffer.from(name)
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(c.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26)
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(c.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42)
    parts.push(lh, n, c); central.push(ch, n); off += 30 + n.length + c.length
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
  return Buffer.concat([...parts, cd, end])
}
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

describe('zip', () => {
  test('reads deflated entries', () => {
    const e = readZip(zip({ 'a.txt': 'hello', 'dir/b.txt': 'world' }))
    expect(e.map((x) => x.name)).toEqual(['a.txt', 'dir/b.txt'])
    expect(e[1].read().toString()).toBe('world')
  })
  test('rejects a non-zip', () => { expect(() => readZip(Buffer.from('nope'))).toThrow() })
})

describe('confluence storage format', () => {
  test('headings, emphasis, lists, links', () => {
    const r = convertStorage('<h2>Title</h2><p>Some <strong>bold</strong> and <em>it</em> &amp; <a href="https://x.io">link</a></p><ul><li>one<ul><li>deep</li></ul></li><li>two</li></ul>')
    expect(r.markdown).toBe('## Title\n\nSome **bold** and *it* & [link](https://x.io)\n\n- one\n  - deep\n- two')
  })
  test('panels, code and expand', () => {
    const r = convertStorage('<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">Heads up</ac:parameter><ac:rich-text-body><p>Careful</p></ac:rich-text-body></ac:structured-macro><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[a < b]]></ac:plain-text-body></ac:structured-macro><ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">More</ac:parameter><ac:rich-text-body><p>Inside</p></ac:rich-text-body></ac:structured-macro>')
    expect(r.markdown).toContain(':::info Heads up\nCareful\n:::')
    expect(r.markdown).toContain('```js\na < b\n```')
    expect(r.markdown).toContain(':::expand More\nInside\n:::')
  })
  test('tip becomes success; toc is dropped silently (the outline is automatic)', () => {
    const r = convertStorage('<ac:structured-macro ac:name="tip"><ac:rich-text-body><p>x</p></ac:rich-text-body></ac:structured-macro><ac:structured-macro ac:name="toc"/>')
    expect(r.markdown).toContain(':::success')
    expect(r.warnings).toEqual([])
  })
  test('pictures, page links and tables', () => {
    const r = convertStorage('<p><ac:image><ri:attachment ri:filename="a b.png"/></ac:image> <ac:link><ri:page ri:content-title="Other page"/></ac:link></p><table><tbody><tr><th>H1</th><th>H2</th></tr><tr><td>a</td><td>b</td></tr></tbody></table>')
    expect(r.pictures).toEqual(['a b.png'])
    expect(r.markdown).toContain('![a b.png](attachment:a%20b.png)')
    expect(r.markdown).toContain('[Other page](veqsio-page:Other%20page)')
    expect(r.markdown).toContain('| H1 | H2 |\n| --- | --- |\n| a | b |')
  })
  test('status, jira and unknown macros', () => {
    const r = convertStorage('<p><ac:structured-macro ac:name="status"><ac:parameter ac:name="title">done</ac:parameter></ac:structured-macro> <ac:structured-macro ac:name="jira"><ac:parameter ac:name="key">ABC-1</ac:parameter></ac:structured-macro></p><ac:structured-macro ac:name="weird"/>')
    expect(r.markdown).toContain('**DONE** ABC-1')
    expect(r.warnings.some((w) => w.includes('weird'))).toBe(true)
  })
})

describe('xwiki syntax', () => {
  test('headings, emphasis, lists, links, images', () => {
    const r = convertXWiki('= Title =\n\nSome **bold** and //it// text\n\n* a\n** b\n\n1. x\n\n[[Label>>https://x.io]] [[image:pic.png]] [[Other]]')
    expect(r.markdown).toContain('# Title')
    expect(r.markdown).toContain('Some **bold** and *it* text')
    expect(r.markdown).toContain('- a\n  - b')
    expect(r.markdown).toContain('1. x')
    expect(r.markdown).toContain('[Label](https://x.io)')
    expect(r.markdown).toContain('![pic.png](attachment:pic.png)')
    expect(r.markdown).toContain('(veqsio-page:Other)')
    expect(r.pictures).toEqual(['pic.png'])
  })
  test('macros and tables', () => {
    const r = convertXWiki('{{code language="java"}}\nint a;\n{{/code}}\n\n{{info}}\nNote this\n{{/info}}\n\n|=A|=B\n|1|2\n\n{{toc/}}\n\n{{weird}}x{{/weird}}')
    expect(r.markdown).toContain('```java\nint a;\n```')
    expect(r.markdown).toContain(':::info\nNote this\n:::')
    expect(r.markdown).toContain('| A | B |\n| --- | --- |\n| 1 | 2 |')
    expect(r.warnings.some((w) => w.includes('weird'))).toBe(true)
  })
})

describe('readers', () => {
  test('confluence export: current pages, hierarchy, pictures, skipped files', () => {
    const entities = `<?xml version="1.0"?><hibernate-generic>
<object class="Page" package="x"><id name="id">1</id><property name="title"><![CDATA[Home]]></property><property name="contentStatus"><![CDATA[current]]></property></object>
<object class="Page" package="x"><id name="id">2</id><property name="title"><![CDATA[Child]]></property><property name="parent" class="Page"><id name="id">1</id></property><property name="contentStatus"><![CDATA[current]]></property></object>
<object class="Page" package="x"><id name="id">3</id><property name="title"><![CDATA[Child]]></property><property name="originalVersion" class="Page"><id name="id">2</id></property><property name="contentStatus"><![CDATA[current]]></property></object>
<object class="BodyContent" package="x"><id name="id">10</id><property name="body"><![CDATA[<p>Hi <ac:image><ri:attachment ri:filename="p.png"/></ac:image></p>]]></property><property name="content" class="Page"><id name="id">2</id></property><property name="bodyType">2</property></object>
<object class="Attachment" package="x"><id name="id">20</id><property name="title"><![CDATA[p.png]]></property><property name="content" class="Page"><id name="id">2</id></property><property name="contentStatus"><![CDATA[current]]></property></object>
<object class="Attachment" package="x"><id name="id">21</id><property name="title"><![CDATA[doc.pdf]]></property><property name="content" class="Page"><id name="id">2</id></property><property name="contentStatus"><![CDATA[current]]></property></object>
</hibernate-generic>`
    const exp = readConfluenceExport(zip({ 'entities.xml': entities, 'attachments/2/20/1': PNG }))
    expect(exp.pages.map((p) => p.title)).toEqual(['Home', 'Child'])
    const child = exp.pages[1]
    expect(child.parentKey).toBe('1')
    expect(child.pictures.map((p) => p.name)).toEqual(['p.png'])
    expect(child.skippedFiles).toEqual(['doc.pdf'])
  })
  test('confluence: a zip without entities.xml is refused', () => { expect(() => readConfluenceExport(zip({ 'x.txt': 'x' }))).toThrow() })
  test('xwiki export: space home becomes the parent, pictures come from attachments', () => {
    const doc = (space: string, name: string, body: string, extra = '') => `<xwikidoc><web>${space}</web><name>${name}</name><title></title><parent></parent><language></language><syntaxId>xwiki/2.1</syntaxId><content>${body}</content>${extra}</xwikidoc>`
    const att = `<attachment><filename>pic.png</filename><content>${PNG.toString('base64')}</content></attachment>`
    const exp = readXWikiExport(zip({ 'package.xml': '<package/>', 'Docs/WebHome.xml': doc('Docs', 'WebHome', '= Docs ='), 'Docs/Guide.xml': doc('Docs', 'Guide', '[[image:pic.png]]', att), 'XWiki/Admin.xml': doc('XWiki', 'Admin', 'x') }))
    expect(exp.pages.map((p) => p.key)).toEqual(['Docs.WebHome', 'Docs.Guide'])
    expect(exp.pages[1].parentKey).toBe('Docs.WebHome')
    expect(exp.pages[1].pictures.length).toBe(1)
  })
})

describe('import helpers', () => {
  test('orderPages puts parents first and survives cycles / missing parents', () => {
    const p = (key: string, parentKey: string | null) => ({ key, title: key, parentKey, body: '', pictures: [], skippedFiles: [], warnings: [] })
    expect(orderPages([p('c', 'b'), p('b', 'a'), p('a', null)]).map((x) => x.key)).toEqual(['a', 'b', 'c'])
    expect(orderPages([p('x', 'y'), p('y', 'x')]).length).toBe(2)
    expect(orderPages([p('z', 'gone')]).length).toBe(1)
  })
  test('resolveBody swaps pictures and page links, counts broken links', () => {
    const r = resolveBody('![a](attachment:a%20b.png) [T](veqsio-page:Target) [N](veqsio-page:Nope) ![gone](attachment:zz.png)', new Map([['a b.png', '/rest/api/2/pages/5/images/u.png']]), new Map([['target', 7]]))
    expect(r.body).toBe('![a](/rest/api/2/pages/5/images/u.png) [T](/pages/7) N *[image: gone]*')
    expect(r.broken).toBe(1)
  })
})

import { readMarkdownExport, resolveRef } from './markdown'
import { convertWikitext, readMediaWikiExport } from './mediawiki'
import { convertDokuWiki, readDokuWikiExport } from './dokuwiki'

describe('xwiki fixes (checked against the XWiki rendering test files)', () => {
  test('mixed list markers: the last level decides', () => {
    const r = convertXWiki('1. a\n11. b\n11*. c\n\n* d\n***1. e')
    expect(r.markdown).toContain('1. a\n  1. b\n    - c')
    expect(r.markdown).toContain('- d\n      1. e'.replace('      1.', '      1.'))
  })
  test('monospace ##, super/subscript markers, children macro', () => {
    const r = convertXWiki('Use ##code## and ^^up^^ and ,,down,,\n\n{{children/}}')
    expect(r.markdown).toContain('Use `code` and up and down')
    expect(r.markdown).toContain('veqsio-children:')
  })
})

describe('markdown folder', () => {
  const md = (t: string) => t
  test('folder tree, Notion ids, relative links and pictures', () => {
    const z = zip({
      'Export/Guide abcdef0123456789abcdef0123456789.md': '# Guide\n\nSee [setup](Guide%20abcdef0123456789abcdef0123456789/Setup%20fedcba9876543210fedcba9876543210.md) and ![pic](Guide%20abcdef0123456789abcdef0123456789/pic.png)',
      'Export/Guide abcdef0123456789abcdef0123456789/Setup fedcba9876543210fedcba9876543210.md': '# Setup\n\nBack to [guide](../Guide%20abcdef0123456789abcdef0123456789.md). [file](x.pdf)',
      'Export/Guide abcdef0123456789abcdef0123456789/pic.png': PNG,
      'Export/loose/one.md': md('---\ntitle: One page\n---\nHello'),
    })
    const e = readMarkdownExport(z)
    const by = Object.fromEntries(e.pages.map((p) => [p.title, p]))
    expect(Object.keys(by).sort()).toEqual(['Guide', 'One page', 'Setup', 'loose'])
    expect(by['Setup'].parentKey).toBe(by['Guide'].key)
    expect(by['One page'].parentKey).toBe(by['loose'].key)
    expect(by['loose'].body).toBe('veqsio-children:')
    expect(by['Guide'].body).toContain('[setup](veqsio-page:Setup)')
    expect(by['Guide'].pictures.length).toBe(1)
    expect(by['Setup'].body).toContain('[guide](veqsio-page:Guide)')
  })
  test('index.md is the page of its folder; zips without markdown are refused', () => {
    const e = readMarkdownExport(zip({ 'docs/index.md': '# Docs home', 'docs/a.md': '# A', 'docs/sub/b.md': '# B' }))
    const by = Object.fromEntries(e.pages.map((p) => [p.title, p]))
    expect(by['A'].parentKey).toBe(by['Docs home'].key)
    expect(by['B'].parentKey).toBe('dir:sub')
    expect(() => readMarkdownExport(zip({ 'a.txt': 'x' }))).toThrow()
  })
  test('resolveRef', () => {
    expect(resolveRef('a/b', '../c.md')).toBe('a/c.md')
    expect(resolveRef('a', 'https://x.io')).toBeNull()
    expect(resolveRef('', '../x')).toBeNull()
  })
})

describe('mediawiki wikitext (markup as in the MediaWiki help pages)', () => {
  test('headings, emphasis, lists, links', () => {
    const r = convertWikitext("== Title ==\n'''bold''' and ''it'' and '''''both'''''\n* a\n** b\n# one\n# two\n----\n[[Page|label]] [[Page#Sec]] [https://x.io X] [[Category:Foo]]")
    expect(r.markdown).toContain('## Title')
    expect(r.markdown).toContain('**bold** and *it* and ***both***')
    expect(r.markdown).toContain('- a\n  - b')
    expect(r.markdown).toContain('1. one\n1. two')
    expect(r.markdown).toContain('---')
    expect(r.markdown).toContain('[label](veqsio-page:Page)')
    expect(r.markdown).toContain('[Page#Sec](veqsio-page:Page)')
    expect(r.markdown).toContain('[X](https://x.io)')
    expect(r.markdown).not.toContain('Category')
  })
  test('tables, preformatted text, pre, templates, files', () => {
    const r = convertWikitext('{| class="wikitable"\n|+ Cap\n! H1 !! H2\n|-\n| a || style="x" | b\n|}\n\n code line\n\n<pre>\n<b>raw</b>\n</pre>\n\n{{Infobox|x=1}}\n[[File:a.png|thumb|A caption]] __NOTOC__')
    expect(r.markdown).toContain('**Cap**')
    expect(r.markdown).toContain('| H1 | H2 |\n| --- | --- |\n| a | b |')
    expect(r.markdown).toContain('```\ncode line\n```')
    expect(r.markdown).toContain('```\n<b>raw</b>\n```')
    expect(r.markdown).toContain('*[image: A caption]*')
    expect(r.markdown).not.toContain('NOTOC')
    expect(r.warnings.some((w) => w.includes('Infobox'))).toBe(true)
  })
  test('export: main namespace only, newest revision, redirects skipped, subpages', () => {
    const rev = (ts: string, t: string) => `<revision><timestamp>${ts}</timestamp><text xml:space="preserve">${t}</text></revision>`
    const xml = `<mediawiki version="0.11" xml:lang="en"><page><title>Guide</title><ns>0</ns><id>1</id>${rev('2020-01-02T00:00:00Z', 'new')}${rev('2020-01-01T00:00:00Z', 'old')}</page><page><title>Guide/Setup</title><ns>0</ns><id>2</id>${rev('2020-01-01T00:00:00Z', '== S ==')}</page><page><title>Old</title><ns>0</ns><id>3</id><redirect title="Guide"/>${rev('2020-01-01T00:00:00Z', '#REDIRECT [[Guide]]')}</page><page><title>Talk:Guide</title><ns>1</ns><id>4</id>${rev('2020-01-01T00:00:00Z', 'x')}</page></mediawiki>`
    const e = readMediaWikiExport(Buffer.from(xml))
    expect(e.pages.map((p) => p.title)).toEqual(['Guide', 'Guide/Setup'])
    expect(e.pages[0].body).toBe('new')
    expect(e.pages[1].parentKey).toBe('Guide')
    expect(e.notes?.length).toBe(2)
    expect(() => readMediaWikiExport(Buffer.from('<x/>'))).toThrow()
  })
})

describe('dokuwiki syntax (as in DokuWiki\'s own wiki:syntax page)', () => {
  const conv = (s: string, ns = 'wiki') => convertDokuWiki(s, ns, (id) => (id === 'wiki:pic.png' ? 'wiki/pic.png' : null), (id) => (['wiki:syntax', 'wiki:start'].includes(id) ? id : null))
  test('headings, emphasis, lists, links, quotes', () => {
    const r = conv('===== Links =====\n**bold** //it// __u__ \'\'mono\'\' <del>gone</del>\n\n  * a\n    * b\n  - one\n\n[[syntax|the syntax]] [[http://x.io|X]] [[wp>Wiki]]\n\n>quote\n----')
    expect(r.markdown).toContain('## Links')
    expect(r.markdown).toContain('**bold** *it* u `mono` ~~gone~~')
    expect(r.markdown).toContain('- a\n  - b')
    expect(r.markdown).toContain('1. one')
    expect(r.markdown).toContain('[the syntax](veqsio-page:wiki%3Asyntax)')
    expect(r.markdown).toContain('[X](http://x.io)')
    expect(r.markdown).toContain('> quote')
  })
  test('images, tables, code', () => {
    const r = conv('{{ pic.png?200x50&right |A title}} {{missing.png}}\n\n^ H1 ^ H2 ^\n| a | b |\n\n<code java>\nint a;\n</code>\n\n  indented code\n\n((note))')
    expect(r.markdown).toContain('![A title](attachment:wiki/pic.png)')
    expect(r.pictures).toEqual(['wiki/pic.png'])
    expect(r.markdown).toContain('*[image: missing.png]*'.replace('missing.png', 'wiki:missing.png'))
    expect(r.markdown).toContain('| H1 | H2 |\n| --- | --- |\n| a | b |')
    expect(r.markdown).toContain('```java\nint a;\n```')
    expect(r.markdown).toContain('```\nindented code\n```')
    expect(r.markdown).toContain('(note)')
  })
  test('export: namespace start pages are parents, media is read, first heading is the title', () => {
    const e = readDokuWikiExport(zip({
      'data/pages/start.txt': '====== Home ======\nHi',
      'data/pages/guide/start.txt': '====== Guide ======\n{{pic.png}}',
      'data/pages/guide/setup.txt': '====== Setup ======\n[[:start|home]]',
      'data/pages/loose/page.txt': 'no heading',
      'data/media/guide/pic.png': PNG,
    }))
    const by = Object.fromEntries(e.pages.map((p) => [p.key, p]))
    expect(by['guide:setup'].parentKey).toBe('guide:start')
    expect(by['guide:start'].parentKey).toBeNull()
    expect(by['guide:start'].pictures.length).toBe(1)
    expect(by['loose:page'].parentKey).toBe('ns:loose')
    expect(by['loose:page'].title).toBe('page')
    expect(by['ns:loose'].body).toBe('veqsio-children:')
    expect(by['guide:setup'].body).toContain('[home](veqsio-page:Home)')
    expect(() => readDokuWikiExport(zip({ 'x.txt': 'x' }))).toThrow()
  })
})

describe('confluence: what the importer relies on', () => {
  const xml = (s: string) => convertStorage(s, { spaceKey: 'DOC' })
  test('unsafe addresses are dropped, brackets in file names survive, new-editor panels, code in tables', () => {
    expect(xml('<p><a href="javascript:alert(1)">x</a></p>').markdown).toBe('x')
    expect(xml('<p><ac:link><ri:attachment ri:filename="a (1).pdf"/></ac:link></p>').markdown).toBe('[a (1).pdf](attachment:a%20%281%29.pdf)')
    expect(xml('<ac:adf-extension><ac:adf-node type="panel"><ac:adf-attribute key="panel-type">warning</ac:adf-attribute><ac:adf-content><p>hot</p></ac:adf-content></ac:adf-node><ac:adf-fallback><p>dup</p></ac:adf-fallback></ac:adf-extension>').markdown).toBe(':::warning\nhot\n:::')
    expect(xml('<table><tbody><tr><th>c</th></tr><tr><td><ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[a|b\nc]]></ac:plain-text-body></ac:structured-macro></td></tr></tbody></table>').markdown).toContain('| `a\\|b c` |')
  })
  test('entity definitions are not expanded', () => {
    const bomb = '<!DOCTYPE x [<!ENTITY a "AAAAAAAAAA"><!ENTITY b "&a;&a;&a;&a;">]><p>&b;</p>'
    expect(xml(bomb).markdown).not.toContain('AAAA')
  })
  test('a zip cannot unpack to more than the budget or more than it claims', () => {
    const z = zip({ a: 'x'.repeat(1000), b: 'y'.repeat(1000) })
    const [a, b] = readZip(z, 1500)
    expect(a.read().length).toBe(1000)
    expect(() => b.read()).toThrow('too much')
    const lying = zip({ a: 'x'.repeat(1000) })
    lying.writeUInt32LE(10, lying.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24)
    expect(() => readZip(lying)[0].read()).toThrow()
  })
  test('file links that could not be stored keep their label', () => {
    expect(resolveBody('[a \\[b\\]](attachment:x.pdf) [\\[T\\]](veqsio-page:%5BT%5D)', new Map(), new Map([['[t]', 3]])).body).toBe('a \\[b\\] [\\[T\\]](/pages/3)')
  })
})
