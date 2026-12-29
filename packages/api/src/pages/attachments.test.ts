import { describe, expect, test } from 'bun:test'
import { attachmentDisposition, checkPageFile, pageFileMime } from './attachments'

const bytes = (...n: number[]) => new Uint8Array(n)

describe('page attachments', () => {
  test('the type comes from the extension and is never one a browser would run', () => {
    expect(pageFileMime('a.PDF')).toBe('application/pdf')
    expect(pageFileMime('a.docx')).toContain('wordprocessingml')
    for (const n of ['a.html', 'a.svg', 'a.js', 'a.xml', 'noext', '.pdf']) expect(pageFileMime(n)).toBe('application/octet-stream')
  })
  test('executables are refused whatever they are called', () => {
    expect(checkPageFile('report.pdf', bytes(0x4d, 0x5a, 0, 0)).ok).toBe(false)
    expect(checkPageFile('x.txt', bytes(0x7f, 0x45, 0x4c, 0x46)).ok).toBe(false)
    expect(checkPageFile('a.docx', bytes(0x50, 0x4b, 3, 4)).ok).toBe(true)
  })
  test('path parts and control characters are stripped from the name', () => {
    const r = checkPageFile('../../e\r\ntc/pass"wd', bytes(1))
    expect(r.ok && r.filename).not.toMatch(/[\\/\r\n"]/)
  })
  test('the header cannot be broken out of and keeps the exact name', () => {
    const d = attachmentDisposition('Отчёт "1"\r\n(final).pdf')
    expect(d.startsWith('attachment; filename="')).toBe(true)
    expect(d).not.toMatch(/[\r\n]/)
    expect(d).toContain("filename*=UTF-8''%D0%9E")
    expect(d).toContain('%28final%29')
  })
})
