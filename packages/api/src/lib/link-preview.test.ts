import { describe, expect, test } from 'bun:test'
import { describeLink, parseWebUrl, titleFromSlug } from './link-preview'

const d = (s: string) => { const r = parseWebUrl(s); if (!r.ok) throw new Error(r.error); return describeLink(r.url) }

describe('parseWebUrl', () => {
  test('accepts http and https only', () => {
    expect(parseWebUrl('https://example.com/a').ok).toBe(true)
    expect(parseWebUrl('http://example.com').ok).toBe(true)
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://x.com', 'example.com', '', '   ', null, 5]) {
      expect(parseWebUrl(bad as any).ok).toBe(false)
    }
  })
  test('refuses embedded credentials and over-long addresses', () => {
    expect(parseWebUrl('https://user:pw@example.com').ok).toBe(false)
    expect(parseWebUrl('https://user@example.com').ok).toBe(false)
    expect(parseWebUrl('https://example.com/' + 'a'.repeat(2000)).ok).toBe(false)
  })
})

describe('titleFromSlug', () => {
  test('decodes plus, percent and dashes', () => {
    expect(titleFromSlug('Release+plan+Q3')).toBe('Release plan Q3')
    expect(titleFromSlug('Q3%20roadmap')).toBe('Q3 roadmap')
    expect(titleFromSlug('Checkout-redesign-v2')).toBe('Checkout redesign v2')
    expect(titleFromSlug('12345')).toBeNull()
    expect(titleFromSlug('%E0%A4%A')).not.toBeUndefined() // malformed escape does not throw
  })
})

describe('Confluence', () => {
  test('Cloud page with title in the path', () => {
    const x = d('https://acme.atlassian.net/wiki/spaces/ENG/pages/123456/Release+plan+Q3')
    expect(x).toMatchObject({ provider: 'confluence', kind: 'confluence-page', product: 'Confluence', label: 'Page', title: 'Release plan Q3' })
  })
  test('Cloud space, blog post, and a bare /wiki address', () => {
    expect(d('https://acme.atlassian.net/wiki/spaces/ENG/overview')).toMatchObject({ kind: 'confluence-space' })
    expect(d('https://acme.atlassian.net/wiki/spaces/ENG/blog/2026/12/01/99/Launch+notes')).toMatchObject({ kind: 'confluence-blog', title: 'Launch notes' })
    expect(d('https://acme.atlassian.net/wiki/home')).toMatchObject({ provider: 'confluence' })
  })
  test('Server / Data Center forms', () => {
    expect(d('https://wiki.example.com/display/ENG/Release+plan')).toMatchObject({ kind: 'confluence-page', title: 'Release plan' })
    expect(d('https://wiki.example.com/pages/viewpage.action?pageId=42')).toMatchObject({ kind: 'confluence-page', title: null })
    expect(d('https://wiki.example.com/spaces/ENG/pages/42/Plan')).toMatchObject({ kind: 'confluence-page', title: 'Plan' })
  })
  test('a Jira address on atlassian.net is not Confluence', () => {
    expect(d('https://acme.atlassian.net/browse/ABC-1').provider).toBe('generic')
  })
})

describe('Google', () => {
  test('Docs, Sheets, Slides, Forms', () => {
    expect(d('https://docs.google.com/document/d/1AbC/edit')).toMatchObject({ provider: 'google', kind: 'google-doc', product: 'Google Docs', label: 'Document' })
    expect(d('https://docs.google.com/document/u/0/d/1AbC/edit')).toMatchObject({ kind: 'google-doc' })
    expect(d('https://docs.google.com/a/example.com/spreadsheets/d/1AbC/edit#gid=0')).toMatchObject({ kind: 'google-sheet', product: 'Google Sheets' })
    expect(d('https://docs.google.com/presentation/d/1AbC/edit')).toMatchObject({ kind: 'google-slides' })
    expect(d('https://docs.google.com/forms/d/e/1FAIpQ/viewform')).toMatchObject({ kind: 'google-form' })
  })
  test('Drive file and folder', () => {
    expect(d('https://drive.google.com/file/d/1AbC/view')).toMatchObject({ kind: 'google-drive-file', product: 'Google Drive' })
    expect(d('https://drive.google.com/drive/folders/1AbC')).toMatchObject({ kind: 'google-drive-folder' })
    expect(d('https://drive.google.com/open?id=1AbC')).toMatchObject({ kind: 'google-drive-file' })
  })
  test('other google.com pages are plain links', () => {
    expect(d('https://www.google.com/search?q=x').provider).toBe('generic')
    expect(d('https://docs.google.com/').provider).toBe('generic')
  })
})

describe('Figma', () => {
  test('design, old file path, FigJam, prototype', () => {
    expect(d('https://www.figma.com/design/AbC123/Checkout-redesign?node-id=1-2')).toMatchObject({ provider: 'figma', kind: 'figma-design', label: 'Design file', title: 'Checkout redesign' })
    expect(d('https://www.figma.com/file/AbC123/Old-name')).toMatchObject({ kind: 'figma-design', title: 'Old name' })
    expect(d('https://www.figma.com/board/AbC123/Retro')).toMatchObject({ kind: 'figma-board', label: 'FigJam board' })
    expect(d('https://www.figma.com/proto/AbC123/Flow')).toMatchObject({ kind: 'figma-prototype' })
  })
  test('lookalike hosts are not Figma', () => {
    expect(d('https://notfigma.com/design/AbC/x').provider).toBe('generic')
    expect(d('https://figma.com.evil.example/design/AbC/x').provider).toBe('generic')
    expect(d('https://www.figma.com/pricing').provider).toBe('generic')
  })
})

test('any other site is a plain link labelled with its host', () => {
  expect(d('https://www.example.org/some/page')).toMatchObject({ provider: 'generic', kind: 'web', product: 'example.org', host: 'example.org' })
})
