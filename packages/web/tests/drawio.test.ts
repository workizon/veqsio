import { describe, expect, test } from 'bun:test'
import { bytesToDataUri, dataUriToFile, isDrawioPng, parseDrawioMessage } from '../lib/drawio'

const ORIGIN = 'https://embed.diagrams.net'
describe('draw.io helpers', () => {
  test('messages are accepted only from the editor origin', () => {
    expect(parseDrawioMessage(ORIGIN, '{"event":"init"}', ORIGIN)?.event).toBe('init')
    expect(parseDrawioMessage('https://evil.example', '{"event":"init"}', ORIGIN)).toBeNull()
    expect(parseDrawioMessage(ORIGIN, 'not json', ORIGIN)).toBeNull()
    expect(parseDrawioMessage(ORIGIN, { event: 'init' }, ORIGIN)).toBeNull()
    expect(parseDrawioMessage(ORIGIN, '{"x":1}', ORIGIN)).toBeNull()
  })
  test('detects a PNG with a diagram inside', () => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    const withDiagram = new Uint8Array([...png, ...Array.from('tEXtmxfile').map((c) => c.charCodeAt(0)), 0])
    expect(isDrawioPng(withDiagram)).toBe(true)
    expect(isDrawioPng(new Uint8Array([...png, 1, 2, 3]))).toBe(false)
    expect(isDrawioPng(new Uint8Array(Array.from('mxfile').map((c) => c.charCodeAt(0))))).toBe(false)
  })
  test('data uri round trip, png only', async () => {
    const bytes = new Uint8Array([1, 2, 3, 250, 251])
    const f = dataUriToFile(bytesToDataUri(bytes), 'd.png')!
    expect(f.type).toBe('image/png')
    expect(new Uint8Array(await f.arrayBuffer())).toEqual(bytes)
    expect(dataUriToFile('data:text/html;base64,AAAA', 'x.png')).toBeNull()
  })
})
