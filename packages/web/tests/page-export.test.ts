import { describe, expect, test } from 'bun:test'
import { buildExportHtml, exportFileName } from '../lib/page-export'

describe('page export', () => {
  test('file names are safe', () => {
    expect(exportFileName('Release plan 2026/Q4', 'doc')).toBe('Release-plan-2026-Q4.doc')
    expect(exportFileName('../../etc/passwd', 'md')).toBe('etc-passwd.md')
    expect(exportFileName('   ', 'md')).toBe('page.md')
    expect(exportFileName('Планирование', 'pdf')).toBe('Планирование.pdf')
    expect(exportFileName('a'.repeat(200), 'md').length).toBeLessThanOrEqual(83)
  })
  test('title is escaped, word documents get the office namespaces', () => {
    const html = buildExportHtml({ title: '<script>x</script> & co', bodyHtml: '<p>ok</p>', word: true, lang: 'de' })
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; co')
    expect(html).not.toContain('<script>')
    expect(html).toContain('xmlns:w="urn:schemas-microsoft-com:office:word"')
    expect(html).toContain('<html lang="de"')
    expect(buildExportHtml({ title: 'T', bodyHtml: '' })).not.toContain('xmlns:w')
  })
})
