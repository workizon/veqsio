import { inflateRawSync } from 'zlib'

/**
 * Minimal read-only ZIP reader (stored and deflated entries, no ZIP64, no encryption): enough for a Confluence space export and an XWiki XAR,
 * without a new dependency. Entries are read lazily from the central directory, so a big archive is not inflated up front.
 */
export interface ZipEntry { name: string; size: number; read(): Buffer }
export class ZipError extends Error {}

const MAX_ENTRY_BYTES = 256 * 1024 * 1024
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024
const MAX_ENTRIES = 60_000

export function readZip(buf: Buffer, maxTotal = MAX_TOTAL_BYTES): ZipEntry[] {
  // end of central directory record: the last 22+ bytes
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new ZipError('Not a ZIP archive')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || p === 0xffffffff) throw new ZipError('ZIP64 archives are not supported')
  if (count > MAX_ENTRIES) throw new ZipError('The archive has too many entries')
  const out: ZipEntry[] = []
  let inflated = 0 // a ZIP bomb of many (or overlapping) entries is stopped here
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError('Damaged ZIP archive')
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const usize = buf.readUInt32LE(p + 24)
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nlen).toString((flags & 0x800) ? 'utf8' : 'utf8')
    p += 46 + nlen + elen + clen
    if (name.endsWith('/')) continue
    if (flags & 1) throw new ZipError('Encrypted ZIP archives are not supported')
    out.push({
      name, size: usize,
      read() {
        if (usize > MAX_ENTRY_BYTES) throw new ZipError('An entry in the archive is too large')
        if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new ZipError('Damaged ZIP archive')
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
        const data = buf.subarray(start, start + csize)
        inflated += method === 0 ? data.length : usize
        if (inflated > maxTotal) throw new ZipError('The archive unpacks to too much data')
        if (method === 0) return Buffer.from(data)
        if (method === 8) {
          try { return inflateRawSync(data, { maxOutputLength: Math.max(usize, 1) }) }
          catch { throw new ZipError('An entry in the archive is damaged or larger than it claims') }
        }
        throw new ZipError("Unsupported compression method in the archive")
      },
    })
  }
  return out
}
