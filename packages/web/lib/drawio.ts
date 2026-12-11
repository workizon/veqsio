/**
 * draw.io (diagrams.net) in an iframe, embed mode with the JSON protocol. Pure helpers, no DOM access.
 * A diagram is saved as a PNG that carries its own XML ("xmlpng"), so the picture shown in the page is also the source
 * that is loaded again for editing.
 */
export const DRAWIO_URL = (process.env.NEXT_PUBLIC_DRAWIO_URL || 'https://embed.diagrams.net').replace(/\/+$/, '')

export const drawioFrameUrl = (base = DRAWIO_URL, dark = false) =>
  `${base}/?embed=1&proto=json&spin=1&libraries=1&saveAndExit=1&noSaveBtn=1&noExitBtn=1&ui=${dark ? 'dark' : 'kennedy'}`

export interface DrawioMessage { event?: string; data?: string; format?: string; message?: unknown }

/** Parses a message from the editor frame; null when it is not from the expected origin or is not a draw.io message. */
export function parseDrawioMessage(origin: string, raw: unknown, expectedOrigin = new URL(DRAWIO_URL).origin): DrawioMessage | null {
  if (origin !== expectedOrigin || typeof raw !== 'string') return null
  try {
    const m = JSON.parse(raw) as DrawioMessage
    return m && typeof m === 'object' && typeof m.event === 'string' ? m : null
  } catch { return null }
}

/** Does this PNG carry a draw.io diagram (the `mxfile` text chunk)? */
export function isDrawioPng(bytes: Uint8Array): boolean {
  const needle = [0x6d, 0x78, 0x66, 0x69, 0x6c, 0x65] // "mxfile"
  const limit = Math.min(bytes.length, 4_000_000) - needle.length
  for (let i = 0; i <= limit; i++) {
    let j = 0
    while (j < needle.length && bytes[i + j] === needle[j]) j++
    if (j === needle.length) return bytes[0] === 0x89 && bytes[1] === 0x50
  }
  return false
}

export function dataUriToFile(uri: string, name: string): File | null {
  const m = /^data:(image\/png);base64,([A-Za-z0-9+/=]+)$/.exec(uri)
  if (!m) return null
  const bin = atob(m[2])
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return new File([out], name, { type: m[1] })
}

export function bytesToDataUri(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:image/png;base64,${btoa(s)}`
}
