/**
 * Files attached to a page (`page_attachments`). Like page pictures they are private: the storage key is never handed
 * out, every download goes through the page's access check and is streamed with `Content-Disposition: attachment`.
 * Pure helpers, no database or storage access.
 */
import { sanitizeFileName, sniffContent } from '../servicedesk/upload-validation'

export const MAX_PAGE_ATTACHMENTS = 200

/** Storage folder of a page's files: `attachments/page-<id>/files/<uuid>.<ext>`. */
export const pageFileScope = (pageId: number) => `page-${pageId}`

// The type is derived from the extension here, never taken from the client. Nothing that a browser would run is listed.
const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf', zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', '7z': 'application/x-7z-compressed',
  txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  mp3: 'audio/mpeg', mp4: 'video/mp4',
}

export const fileExtension = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export const pageFileMime = (name: string) => MIME[fileExtension(name)] ?? 'application/octet-stream'

export type PageFileCheck = { ok: true; filename: string; mime: string } | { ok: false; error: string }

/** Any file type is welcome except executables (recognised by their first bytes). */
export function checkPageFile(rawName: string, head: Uint8Array): PageFileCheck {
  if (sniffContent(head).kind === 'executable') return { ok: false, error: 'File type not allowed' }
  const filename = sanitizeFileName(rawName)
  return { ok: true, filename, mime: pageFileMime(filename) }
}

/** `attachment` with an ASCII fallback and the exact name as RFC 5987 `filename*`; safe for any input. */
export function attachmentDisposition(filename: string): string {
  // eslint-disable-next-line no-control-regex
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const utf8 = encodeURIComponent(filename.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`
}
