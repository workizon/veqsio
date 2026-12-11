import { describe, expect, test } from 'bun:test'
import { convertRedmineText, convertTextile, looksLikeTextile } from './textile'

describe('Redmine textile (rules from the RedmineTextFormattingTextile page)', () => {
  test('headings, font styles, lists', () => {
    const r = convertTextile('h1. Title\n\nSome *bold* and _italic_ and *_both_* and +under+ and -strike- and @code@ and %{color:red}red%.\n\n* one\n** two\n# a\n## b')
    expect(r.markdown).toContain('# Title')
    expect(r.markdown).toContain('Some **bold** and *italic* and ***both*** and under and ~~strike~~ and `code` and red.')
    expect(r.markdown).toContain('- one\n  - two')
    expect(r.markdown).toContain('1. a\n  1. b')
  })
  test('links, images, blockquote, pre with language, rule', () => {
    const r = convertTextile('See "Redmine":http://www.redmine.org and !shot.png! and !http://x.io/a.png(Logo)!.\n\nbq. quoted\n\n<pre><code class="ruby">\nputs 1\n</code></pre>\n\n----', { wiki: true })
    expect(r.markdown).toContain('[Redmine](http://www.redmine.org)')
    expect(r.markdown).toContain('![shot.png](attachment:shot.png)')
    expect(r.markdown).toContain('![Logo](http://x.io/a.png)')
    expect(r.markdown).toContain('> quoted')
    expect(r.markdown).toContain('```ruby\nputs 1\n```')
    expect(r.markdown).toContain('---')
    expect(r.pictures).toEqual(['shot.png'])
  })
  test('tables with control sequences', () => {
    const r = convertTextile('|_.A |_.B |\n|\\2=.merged |\n|1 |2 |')
    expect(r.markdown).toContain('| A | B |')
    expect(r.markdown).toContain('| merged |  |')
    expect(r.markdown).toContain('| 1 | 2 |')
  })
  test('macros and wiki links', () => {
    const r = convertTextile('{{toc}}\n\n[[Guide|User manual]] and [[sandbox:Other page]]\n\n{{child_pages}}\n\n{{collapse(More)\nhidden\n}}\n\n{{weird}}', { wiki: true })
    expect(r.markdown).toContain('[User manual](veqsio-page:Guide)')
    expect(r.markdown).toContain('(veqsio-page:Other%20page)')
    expect(r.markdown).toContain('veqsio-children:')
    expect(r.markdown).toContain(':::expand More\nhidden\n:::')
    expect(r.markdown).not.toContain('toc')
    expect(r.warnings.some((w) => w.includes('weird'))).toBe(true)
  })
  test('markdown text is left alone', () => {
    const md = '# Title\n\nSome **bold** and [x](http://y.io)\n\n```js\na\n```'
    expect(looksLikeTextile(md)).toBe(false)
    expect(convertRedmineText(md, 'auto').markdown).toBe(md)
    expect(convertRedmineText('h2. A', 'auto').markdown).toBe('## A')
    expect(convertRedmineText('h2. A', 'markdown').markdown).toBe('h2. A')
  })
})
