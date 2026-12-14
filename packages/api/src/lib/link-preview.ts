/**
 * Web links on an issue: what a URL points to, worked out from the address alone.
 *
 * No request is ever made to the target. Confluence, Google Docs and Figma documents are private in practice, so a
 * server-side fetch would only get a sign-in page, and fetching a user-supplied address from the server is an SSRF
 * risk. The card therefore shows the product, the kind of document and a title taken from the address (Confluence and
 * Figma put the title in the path). The person who adds the link can type a better title.
 */

export type LinkProvider = 'confluence' | 'google' | 'figma' | 'generic'
export type LinkKind =
  | 'confluence-page' | 'confluence-space' | 'confluence-blog'
  | 'google-doc' | 'google-sheet' | 'google-slides' | 'google-form' | 'google-drive-file' | 'google-drive-folder'
  | 'figma-design' | 'figma-board' | 'figma-prototype' | 'figma-slides' | 'figma-make'
  | 'web'

export interface LinkDescription {
  url: string
  provider: LinkProvider
  kind: LinkKind
  /** Product name for the card: Confluence, Google Docs, Figma, or the host name for any other site. */
  product: string
  /** Kind of thing, e.g. "Page", "Spreadsheet", "Design file". */
  label: string
  /** Title found in the address, or null. */
  title: string | null
  host: string
}

export const MAX_URL_LENGTH = 2000

export type ParsedUrl = { ok: true; url: URL } | { ok: false; error: string }

/** http(s) only, no embedded credentials, bounded length. Anything else (javascript:, data:, file:) is refused. */
export function parseWebUrl(raw: unknown): ParsedUrl {
  if (typeof raw !== 'string') return { ok: false, error: 'A web address is required' }
  const s = raw.trim()
  if (!s) return { ok: false, error: 'A web address is required' }
  if (s.length > MAX_URL_LENGTH) return { ok: false, error: `The web address may be at most ${MAX_URL_LENGTH} characters` }
  let u: URL
  try { u = new URL(s) } catch { return { ok: false, error: 'This is not a valid web address (it must start with https://)' } }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Only http:// and https:// addresses can be linked' }
  if (u.username || u.password) return { ok: false, error: 'The web address must not contain a user name or password' }
  if (u.toString().length > MAX_URL_LENGTH) return { ok: false, error: `The web address may be at most ${MAX_URL_LENGTH} characters` }
  if (!u.hostname) return { ok: false, error: 'This is not a valid web address (it must start with https://)' }
  return { ok: true, url: u }
}

/** "My-Design-File" / "Page+Title" / "Q3%20plan" -> "My Design File" / "Page Title" / "Q3 plan". Null when nothing readable is left. */
export function titleFromSlug(slug: string): string | null {
  let s = slug
  try { s = decodeURIComponent(s.replace(/\+/g, ' ')) } catch { s = s.replace(/\+/g, ' ') }
  s = s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s || /^\d+$/.test(s)) return null
  return s.slice(0, 200)
}

const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, '')
const segs = (u: URL) => u.pathname.split('/').filter(Boolean)

function confluence(u: URL): Pick<LinkDescription, 'kind' | 'label' | 'title'> | null {
  const p = segs(u)
  const h = host(u)
  // Confluence Cloud keeps everything under /wiki; Server / Data Center has no prefix (or a context path)
  const i = p.indexOf('spaces')
  const cloud = h.endsWith('.atlassian.net') && p[0] === 'wiki'
  if (i >= 0 && (cloud || p[i + 2] === 'pages' || p[i + 2] === 'blog' || p.length === i + 2)) {
    const kind = p[i + 2]
    if (kind === 'pages' && p[i + 3]) return { kind: 'confluence-page', label: 'Page', title: p[i + 4] ? titleFromSlug(p[i + 4]) : null }
    if (kind === 'blog') return { kind: 'confluence-blog', label: 'Blog post', title: p[i + 7] ? titleFromSlug(p[i + 7]) : null }
    if (p[i + 1]) return { kind: 'confluence-space', label: 'Space', title: titleFromSlug(p[i + 1]) }
  }
  const d = p.indexOf('display')
  if (d >= 0 && p[d + 1]) {
    return p[d + 2]
      ? { kind: 'confluence-page', label: 'Page', title: titleFromSlug(p[d + 2]) }
      : { kind: 'confluence-space', label: 'Space', title: titleFromSlug(p[d + 1]) }
  }
  if (/viewpage\.action$/.test(u.pathname) && u.searchParams.get('pageId')) return { kind: 'confluence-page', label: 'Page', title: null }
  if (cloud) return { kind: 'confluence-page', label: 'Page', title: null }
  return null
}

function google(u: URL): Pick<LinkDescription, 'kind' | 'label' | 'title'> & { product: string } | null {
  const h = host(u)
  const p = segs(u)
  if (h === 'docs.google.com') {
    // /document/d/ID/edit, also /document/u/0/d/ID and /a/domain/document/d/ID
    const m = p.find((x) => ['document', 'spreadsheets', 'presentation', 'forms'].includes(x))
    if (m === 'document') return { product: 'Google Docs', kind: 'google-doc', label: 'Document', title: null }
    if (m === 'spreadsheets') return { product: 'Google Sheets', kind: 'google-sheet', label: 'Spreadsheet', title: null }
    if (m === 'presentation') return { product: 'Google Slides', kind: 'google-slides', label: 'Presentation', title: null }
    if (m === 'forms') return { product: 'Google Forms', kind: 'google-form', label: 'Form', title: null }
    return null
  }
  if (h === 'drive.google.com') {
    if (p.includes('folders')) return { product: 'Google Drive', kind: 'google-drive-folder', label: 'Folder', title: null }
    if (p.includes('file') || u.searchParams.get('id')) return { product: 'Google Drive', kind: 'google-drive-file', label: 'File', title: null }
    return null
  }
  return null
}

function figma(u: URL): Pick<LinkDescription, 'kind' | 'label' | 'title'> | null {
  const h = host(u)
  if (h !== 'figma.com' && !h.endsWith('.figma.com')) return null
  const p = segs(u)
  // /design/KEY/Name, /file/KEY/Name (older), /board/KEY/Name (FigJam), /proto/KEY/Name, /slides/KEY/Name, /make/KEY/Name
  const map: Record<string, { kind: LinkKind; label: string }> = {
    design: { kind: 'figma-design', label: 'Design file' }, file: { kind: 'figma-design', label: 'Design file' },
    board: { kind: 'figma-board', label: 'FigJam board' }, proto: { kind: 'figma-prototype', label: 'Prototype' },
    slides: { kind: 'figma-slides', label: 'Slides' }, make: { kind: 'figma-make', label: 'Make file' },
  }
  const at = p.findIndex((x) => x in map)
  if (at < 0 || !p[at + 1]) return null
  const m = map[p[at]]
  return { kind: m.kind, label: m.label, title: p[at + 2] ? titleFromSlug(p[at + 2]) : null }
}

export function describeLink(url: URL): LinkDescription {
  const base = { url: url.toString(), host: host(url) }
  const g = google(url)
  if (g) return { ...base, provider: 'google', product: g.product, kind: g.kind, label: g.label, title: g.title }
  const f = figma(url)
  if (f) return { ...base, provider: 'figma', product: 'Figma', kind: f.kind, label: f.label, title: f.title }
  const c = confluence(url)
  if (c) return { ...base, provider: 'confluence', product: 'Confluence', kind: c.kind, label: c.label, title: c.title }
  return { ...base, provider: 'generic', product: host(url), kind: 'web', label: 'Link', title: null }
}
