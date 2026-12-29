/**
 * Reads a space from a live Confluence Cloud site (REST API, e-mail + API token) into the same model as the XML export, so
 * both ways share the converter and the importer. The token is only held in memory while the request or job runs.
 *
 * Egress: the site must be `https://<name>.atlassian.net`, the token is only ever sent to that origin, and a redirect of a
 * download (Atlassian's media service) is followed without credentials, over https and never to a private address.
 */
import { assertEgressUrl, outboundFetch } from '../../security/outbound'
import { storageConfig } from '../../storage/config'
import { buildPage, byPosition, type ConfluenceFile } from './confluence'
import type { WikiExport } from './model'

const MAX_JSON_BYTES = 40 * 1024 * 1024
const MAX_PAGES = 20_000
const MAX_ATTACHMENTS_PER_PAGE = 500

export class ConfluenceError extends Error {
  constructor(message: string, public status?: number) { super(message) }
}

let transport: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}
/** Test hook; production code never sets it. */
export function setConfluenceTransport(t: typeof transport) { transport = t }

/** `acme.atlassian.net`, `https://acme.atlassian.net/wiki/spaces/X` and so on become `https://acme.atlassian.net`. */
export function confluenceOrigin(input: string): string {
  let u: URL
  try { u = new URL(/^[a-z]+:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`) } catch { throw new ConfluenceError('Invalid Confluence address') }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !/^[a-z0-9][a-z0-9-]*\.atlassian\.net$/i.test(u.hostname)) {
    throw new ConfluenceError('The address must be a Confluence Cloud site: https://your-site.atlassian.net')
  }
  return u.origin.toLowerCase()
}

async function capped(res: Response, max: number): Promise<Buffer> {
  if (Number(res.headers.get('content-length')) > max) { await res.body?.cancel(); throw new ConfluenceError('The answer of Confluence is larger than allowed') }
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = res.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) { await reader.cancel(); throw new ConfluenceError('The answer of Confluence is larger than allowed') }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

export class ConfluenceClient {
  readonly origin: string
  private auth: string
  private fetchImpl: typeof fetch
  private sleep: (ms: number) => Promise<void>

  constructor(o: { site: string; email: string; token: string }) {
    this.origin = confluenceOrigin(o.site)
    this.auth = `Basic ${Buffer.from(`${o.email}:${o.token}`).toString('base64')}`
    this.fetchImpl = transport.fetchImpl ?? fetch
    this.sleep = transport.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  private async send(url: URL, accept: string): Promise<Response> {
    if (url.origin !== this.origin) throw new ConfluenceError('Refusing to send credentials outside the Confluence site')
    await assertEgressUrl(url.toString())
    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await this.fetchImpl(url.toString(), { headers: { Authorization: this.auth, Accept: accept }, redirect: 'manual', signal: AbortSignal.timeout(60_000) })
      } catch {
        if (attempt >= 4) throw new ConfluenceError('Confluence could not be reached')
        await this.sleep(500 * 2 ** attempt)
        continue
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const wait = Number(res.headers.get('retry-after'))
        await res.body?.cancel()
        await this.sleep(wait > 0 ? Math.min(wait, 120) * 1000 : 500 * 2 ** attempt)
        continue
      }
      return res
    }
  }

  private async json<T = any>(path: string): Promise<T> {
    const res = await this.send(new URL(path, this.origin), 'application/json')
    if (res.status === 401 || res.status === 403) { await res.body?.cancel(); throw new ConfluenceError('Confluence refused the e-mail address and API token', res.status) }
    if (!res.ok) { await res.body?.cancel(); throw new ConfluenceError(`Confluence answered ${res.status}`, res.status) }
    try { return JSON.parse((await capped(res, MAX_JSON_BYTES)).toString('utf8')) } catch (e) {
      throw e instanceof ConfluenceError ? e : new ConfluenceError('Confluence did not answer with JSON')
    }
  }

  /** All results of a cursor-paged v2 collection. */
  private async all(path: string, limit: number): Promise<any[]> {
    const out: any[] = []
    const seen = new Set<string>()
    let next: string | undefined = path
    while (next && !seen.has(next) && out.length < limit) {
      seen.add(next)
      const r: any = await this.json(next)
      out.push(...(r.results ?? []))
      next = r._links?.next
    }
    return out.slice(0, limit)
  }

  async spaces(): Promise<{ key: string; name: string }[]> {
    return (await this.all('/wiki/api/v2/spaces?limit=250', 5000)).map((s) => ({ key: String(s.key), name: String(s.name) }))
  }

  /** Bytes of an attachment. `link` is the `downloadLink` of the API, relative to /wiki. */
  async download(link: string, max: number): Promise<Buffer> {
    let url = new URL(/^https:/i.test(link) ? link : `/wiki${link.replace(/^\/wiki(?=\/)/, '')}`, this.origin)
    for (let hop = 0; hop < 4; hop++) {
      const res = await this.send(url, '*/*')
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel()
        const to = new URL(res.headers.get('location') ?? '', url)
        if (to.origin === this.origin) { url = to; continue }
        if (to.protocol !== 'https:') throw new ConfluenceError('Refusing a download redirect that is not https')
        const media = await outboundFetch(to.toString(), { signal: AbortSignal.timeout(120_000) }, { fetchImpl: this.fetchImpl, env: { ...process.env, VEQSIO_BLOCK_PRIVATE_EGRESS: '1', VEQSIO_ALLOW_PRIVATE_EGRESS: undefined } })
        if (!media.ok) throw new ConfluenceError(`The download answered ${media.status}`)
        return capped(media, max)
      }
      if (!res.ok) { await res.body?.cancel(); throw new ConfluenceError(`The download answered ${res.status}`) }
      return capped(res, max)
    }
    throw new ConfluenceError('Too many redirects')
  }

  /** Is reading this page limited to certain people? `null` when Confluence does not tell. */
  private async readRestricted(id: string): Promise<boolean | null> {
    try {
      const r: any = await this.json(`/wiki/rest/api/content/${encodeURIComponent(id)}/restriction/byOperation/read`)
      const who = r.restrictions ?? {}
      return (who.user?.results?.length ?? 0) + (who.group?.results?.length ?? 0) > 0
    } catch { return null }
  }

  async readSpace(spaceKey: string, onProgress?: (done: number, total: number) => Promise<void> | void): Promise<WikiExport> {
    const space = (await this.json<any>(`/wiki/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}&limit=1`)).results?.[0]
    if (!space) throw new ConfluenceError('Space not found (or the token may not see it)')
    const found = await this.all(`/wiki/api/v2/spaces/${encodeURIComponent(space.id)}/pages?status=current&body-format=storage&limit=100`, MAX_PAGES + 1)
    if (found.length > MAX_PAGES) throw new ConfluenceError(`The space has more than ${MAX_PAGES} pages`)

    interface Node { id: string; title: string; parentId: string | null; parentType: string | null; position?: number; storage: string; folder: boolean }
    const nodes = new Map<string, Node>()
    const node = (p: any, folder: boolean): Node => ({
      id: String(p.id), title: String(p.title ?? ''), parentId: p.parentId ? String(p.parentId) : null, parentType: p.parentType ?? null,
      position: typeof p.position === 'number' ? p.position : undefined, folder,
      storage: folder ? '<ac:structured-macro ac:name="children"/>' : String(p.body?.storage?.value ?? ''),
    })
    for (const p of found) nodes.set(String(p.id), node(p, false))
    // folders are not pages in Confluence: they become pages that list what is in them
    const queue = [...nodes.values()]
    for (let i = 0; i < queue.length && nodes.size <= MAX_PAGES; i++) {
      const n = queue[i]
      if (!n.parentId || n.parentType !== 'folder' || nodes.has(n.parentId)) continue
      try {
        const f = node(await this.json(`/wiki/api/v2/folders/${encodeURIComponent(n.parentId)}`), true)
        nodes.set(f.id, f); queue.push(f)
      } catch { /* handled below as an unknown parent */ }
    }

    const restricted = new Map<string, boolean>()
    const unknown = new Set<string>()
    const attachments = new Map<string, any[]>()
    const list = [...nodes.values()]
    let done = 0
    for (let i = 0; i < list.length; i += 4) {
      await Promise.all(list.slice(i, i + 4).map(async (n) => {
        const r = await this.readRestricted(n.id)
        if (r === null) unknown.add(n.id)
        restricted.set(n.id, r !== false)
        if (!n.folder) attachments.set(n.id, await this.all(`/wiki/api/v2/pages/${encodeURIComponent(n.id)}/attachments?limit=100`, MAX_ATTACHMENTS_PER_PAGE))
      }))
      done = Math.min(list.length, i + 4)
      await onProgress?.(done, list.length)
    }

    /** Restrictions are inherited; a parent that cannot be read may be restricted, so it counts as such. */
    const hidden = (n: Node) => {
      const seen = new Set<string>()
      for (let x: Node | undefined = n; x && !seen.has(x.id); x = x.parentId ? nodes.get(x.parentId) : undefined) {
        if (restricted.get(x.id) || (x.parentId && !nodes.has(x.parentId))) return true
        seen.add(x.id)
      }
      return false
    }
    const max = storageConfig.maxFileSize
    const pages = list.map((n) => {
      const files: ConfluenceFile[] = (attachments.get(n.id) ?? []).filter((a) => a.title && a.downloadLink).map((a) => ({
        id: String(a.id).replace(/^att/, ''), name: String(a.title), version: Number(a.version?.number ?? 1), size: Number(a.fileSize ?? 0),
        load: () => this.download(String(a.downloadLink), max),
      }))
      const page = buildPage({ id: n.id, title: n.title || 'Untitled', parentKey: n.parentId && nodes.has(n.parentId) ? n.parentId : null, position: n.position, storage: n.storage, restricted: hidden(n) }, files, spaceKey)
      if (n.parentId && !nodes.has(n.parentId)) page.warnings.push(`Its parent (a ${n.parentType ?? 'page'} outside what can be imported) is missing: it is placed at the top and restricted`)
      if (unknown.has(n.id)) page.warnings.push('Confluence did not say whether this page is restricted: it was imported as restricted')
      return page
    }).sort(byPosition)
    return { source: 'confluence', space: spaceKey, pages, refSpace: spaceKey, notes: ['Blog posts, comments and page history are not imported'] }
  }
}
