import { lookup } from 'dns/promises'
import { egressGuardOn, assertEgressUrl } from '../../security/outbound'
import { isIP } from 'net'
import { ToolHttp, type ToolHttpOptions, ToolAuthError, ToolHttpError } from './http'
import {
  guessCategory,
  type ExtractContext, type ExtractOptions, type SourceAdapter, type SourceInfo, type ToolAttachment, type ToolContainer, type ToolGroup,
  type ToolHistoryEntry, type ToolIssue, type ToolItem, type ToolProject, type ToolStatus, type ToolUser, type ToolVersion, type ToolWorklog, type LinkKind,
} from './model'
import { sanitizeKey } from './engine'
import { convertRedmineText } from './textile'
import type { WikiExport, WikiPage, WikiPicture } from '../wiki/model'

/**
 * Redmine, through its REST API (Administration > Settings > API > "Enable REST API", then the API key of an administrator on /my/account).
 * Endpoints and fields are those of the official Redmine API pages (Rest_api, Rest_Issues, Rest_Projects, Rest_Versions, Rest_TimeEntries,
 * Rest_IssueRelations, Rest_Attachments, Rest_WikiPages, Rest_Users, Rest_Groups, Rest_IssueCategories, Rest_CustomFields, Rest_Journals).
 */
export const REDMINE_INFO: SourceInfo = {
  id: 'redmine',
  name: 'Redmine',
  mode: 'live',
  tokenHelp: 'Redmine > My account > API access key (the REST API must be enabled in Administration > Settings > API). Use an administrator key to get users, groups and e-mail addresses.',
  maps: [
    'Projects become projects (subprojects too, the hierarchy is kept as a note in the description)',
    'Trackers become issue types, issue statuses become statuses and board columns, priorities are mapped',
    'Issues with author, assignee, dates, estimate, parent, categories (components) and target versions (versions)',
    'Journals become comments and the change history; attachments are downloaded and attached',
    'Time entries become worklogs; versions become releases (with dates and released state); watchers are kept',
    'Issue relations (relates, duplicates, blocks, precedes, copied) become issue links',
    'Groups (with members) and users matched by e-mail',
    'Project wikis (Textile or Markdown) become Pages with their hierarchy, links and pictures',
    'Custom fields and "% done" are kept as a table at the end of each issue description',
  ],
  unsupported: [
    'Roles, permissions and workflows (Veqsio has its own permission and workflow schemes)', 'Private issues and private notes are skipped unless you choose to import them (Veqsio has no per-person visibility for them)',
    'Repositories and changesets', 'Forums, news, documents and files', 'Gantt, saved queries and calendars', 'Wiki page history (only the current version)',
  ],
}

const MAX_ATTACHMENT = 25 * 1024 * 1024

/** The Redmine server is chosen by the admin, so refuse the addresses that would turn the import into a probe of this machine. */
export async function assertSafeBaseUrl(raw: string): Promise<URL> {
  let u: URL
  try { u = new URL(raw.trim()) } catch { throw new ToolHttpError(0, 'Enter the address of your Redmine, for example https://redmine.example.com') }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new ToolHttpError(0, 'The Redmine address must start with https:// (or http://)')
  if (u.username || u.password) throw new ToolHttpError(0, 'Do not put a user name or password in the address; use the API key')
  if (egressGuardOn()) await assertEgressUrl(u.toString()).catch((e) => { throw new ToolHttpError(0, e instanceof Error ? e.message : 'This address cannot be used on this deployment') }) // managed deployments: no internal hosts at all
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => { throw new ToolHttpError(0, "The host of this address could not be found") })).map((a) => a.address)
  for (const a of addrs) if (isForbiddenAddress(a)) throw new ToolHttpError(0, 'This address points to the server itself or to a link-local address and cannot be used')
  return u
}
export function isForbiddenAddress(a: string): boolean {
  let v = a.toLowerCase().replace(/^\[|\]$/g, '').replace(/^::ffff:/, '')
  // the URL parser writes ::ffff:127.0.0.1 as ::ffff:7f00:1: turn the hex pair back into a dotted address
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a.toLowerCase().replace(/^\[|\]$/g, ''))
  if (hex) { const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16); v = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}` }
  if (/^127\./.test(v) || v === '::1' || v === '0.0.0.0' || v === '::') return true
  if (/^169\.254\./.test(v) || /^fe[89ab]/.test(v)) return true
  return false
}

const asDate = (v: unknown): Date | null => { if (!v) return null; const d = new Date(String(v)); return Number.isNaN(d.getTime()) ? null : d }
const hours = (v: unknown): number | null => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 3600) : null }

const PRIORITY: Record<string, string> = { low: 'Low', normal: 'Medium', high: 'High', urgent: 'Highest', immediate: 'Highest' }
export const mapRedminePriority = (name: string | null | undefined): string | null => (name ? (PRIORITY[name.trim().toLowerCase()] ?? name.trim().slice(0, 100)) : null)

const RELATION: Record<string, { kind: LinkKind; inverse: boolean }> = {
  relates: { kind: 'Relates', inverse: false }, duplicates: { kind: 'Duplicate', inverse: false }, duplicated: { kind: 'Duplicate', inverse: true },
  blocks: { kind: 'Blocks', inverse: false }, blocked: { kind: 'Blocks', inverse: true }, precedes: { kind: 'Relates', inverse: false },
  follows: { kind: 'Relates', inverse: true }, copied_to: { kind: 'Relates', inverse: false }, copied_from: { kind: 'Relates', inverse: true },
}

export interface RedmineOptions { baseUrl: string; token: string; fetchImpl?: typeof fetch; sleep?: ToolHttpOptions['sleep']; retries?: number; skipHostCheck?: boolean }

interface Maps { statuses: Map<number, ToolStatus>; priorities: Map<number, string>; trackers: Map<number, string>; users: Map<number, ToolUser>; versions: Map<number, string>; categories: Map<number, string>; fields: Map<number, string> }

export class RedmineClient implements SourceAdapter {
  readonly http: ToolHttp
  private checked: Promise<void> | null = null
  constructor(private o: RedmineOptions) {
    this.http = new ToolHttp({
      provider: 'Redmine', baseUrl: o.baseUrl.trim().replace(/\/+$/, '') + '/',
      headers: { 'X-Redmine-API-Key': o.token.trim() }, fetchImpl: o.fetchImpl, sleep: o.sleep, retries: o.retries,
    })
  }
  private guard() { return (this.checked ??= this.o.skipHostCheck ? Promise.resolve() : assertSafeBaseUrl(this.o.baseUrl).then(() => undefined)) }

  private async get(path: string, query?: Record<string, string | number | boolean | undefined>) {
    await this.guard()
    return this.http.request('GET', path, { query }).then((r) => r.json ?? {})
  }
  /** Endpoints that need administrator rights or a module that may be switched off: absent data is not an error. */
  private async optional(path: string, query?: Record<string, string | number | boolean | undefined>) {
    try { return await this.get(path, query) } catch (e) {
      if (e instanceof ToolAuthError || (e instanceof ToolHttpError && (e.status === 404 || e.status === 403 || e.status === 410))) return null
      throw e
    }
  }
  private async *pages(path: string, key: string, query: Record<string, string | number | boolean | undefined> = {}, optional = false): AsyncGenerator<any> {
    for (let offset = 0; offset < 5_000_000;) {
      const r = optional ? await this.optional(path, { ...query, limit: 100, offset }) : await this.get(path, { ...query, limit: 100, offset })
      const rows: any[] = r?.[key] ?? []
      for (const x of rows) yield x
      offset += rows.length
      if (!rows.length || (typeof r.total_count === 'number' && offset >= r.total_count) || (typeof r.total_count !== 'number' && rows.length < 100)) return
    }
  }

  async viewer() {
    const r = await this.get('users/current.json')
    const u = r.user ?? {}
    return { name: [u.firstname, u.lastname].filter(Boolean).join(' ') || String(u.login ?? ''), email: u.mail ?? null }
  }

  async containers(_opts: ExtractOptions): Promise<ToolContainer[]> {
    const out: ToolContainer[] = []
    for await (const p of this.pages('projects.json', 'projects')) {
      const r = await this.optional('issues.json', { project_id: p.id, subproject_id: '!*', status_id: '*', limit: 1 })
      out.push({ id: String(p.id), name: String(p.name), group: p.parent?.name ?? null, issueCount: typeof r?.total_count === 'number' ? r.total_count : null, suggestedKey: sanitizeKey(String(p.identifier ?? p.name).replace(/[^A-Za-z0-9]/g, ''), 10) })
    }
    return out
  }

  private async loadMaps(): Promise<Maps> {
    const m: Maps = { statuses: new Map(), priorities: new Map(), trackers: new Map(), users: new Map(), versions: new Map(), categories: new Map(), fields: new Map() }
    const statuses: any[] = (await this.get('issue_statuses.json')).issue_statuses ?? []
    statuses.forEach((s, i) => {
      const guess = guessCategory(String(s.name))
      m.statuses.set(s.id, { name: String(s.name), category: s.is_closed ? 'done' : i === 0 ? 'todo' : guess === 'done' ? 'in_progress' : guess === 'todo' ? 'in_progress' : guess })
    })
    for (const p of (await this.optional('enumerations/issue_priorities.json'))?.issue_priorities ?? []) m.priorities.set(p.id, String(p.name))
    for (const t of (await this.get('trackers.json')).trackers ?? []) m.trackers.set(t.id, String(t.name))
    for await (const u of this.pages('users.json', 'users', { status: '' }, true)) {
      m.users.set(u.id, { externalId: String(u.id), email: u.mail || null, name: [u.firstname, u.lastname].filter(Boolean).join(' ') || u.login || null })
    }
    for (const f of (await this.optional('custom_fields.json'))?.custom_fields ?? []) m.fields.set(f.id, String(f.name))
    return m
  }
  private person(m: Maps, ref: { id?: number; name?: string } | null | undefined): ToolUser | null {
    if (!ref) return null
    const known = ref.id !== undefined ? m.users.get(ref.id) : undefined
    return known ?? { externalId: ref.id !== undefined ? String(ref.id) : null, name: ref.name ?? null, email: null }
  }

  private mapValue(m: Maps, name: string, v: string | null): string | null {
    if (v === null || v === undefined || v === '') return null
    const id = Number(v)
    switch (name) {
      case 'status_id': return m.statuses.get(id)?.name ?? v
      case 'priority_id': return m.priorities.get(id) ?? v
      case 'tracker_id': return m.trackers.get(id) ?? v
      case 'assigned_to_id': return m.users.get(id)?.name ?? v
      case 'fixed_version_id': return m.versions.get(id) ?? v
      case 'category_id': return m.categories.get(id) ?? v
      default: return v.length > 2000 ? v.slice(0, 2000) : v
    }
  }
  private static FIELD: Record<string, string> = { status_id: 'status', priority_id: 'priority', assigned_to_id: 'assignee', subject: 'summary', description: 'description', tracker_id: 'issuetype', fixed_version_id: 'Fix Version', category_id: 'component', start_date: 'startdate', due_date: 'duedate', estimated_hours: 'timeestimate', done_ratio: 'Done ratio', parent_id: 'Parent', project_id: 'Project' }

  private history(m: Maps, journals: any[]): ToolHistoryEntry[] {
    const out: ToolHistoryEntry[] = []
    for (const j of journals) {
      for (const d of j.details ?? []) {
        let field = String(d.name)
        if (d.property === 'attr') field = RedmineClient.FIELD[field] ?? field
        else if (d.property === 'cf') field = m.fields.get(Number(d.name)) ?? `Custom field ${d.name}`
        else if (d.property === 'attachment') field = 'Attachment'
        else if (d.property === 'relation') field = 'Link'
        const attr = d.property === 'attr' ? String(d.name) : ''
        out.push({ author: this.person(m, j.user), createdAt: asDate(j.created_on), field: field.slice(0, 100), from: this.mapValue(m, attr, d.old_value ?? null), to: this.mapValue(m, attr, d.new_value ?? null) })
      }
    }
    return out
  }

  private attachments(raw: any[] | undefined, m: Maps, ctx: ExtractContext): ToolAttachment[] {
    const out: ToolAttachment[] = []
    for (const a of raw ?? []) {
      if (Number(a.filesize) > MAX_ATTACHMENT) { ctx.unsupported.add(`attachments over ${MAX_ATTACHMENT / 1024 / 1024} MB`, 1); continue }
      out.push({
        id: String(a.id), filename: String(a.filename), size: Number(a.filesize) || 0, mimeType: String(a.content_type || 'application/octet-stream'),
        author: this.person(m, a.author), createdAt: asDate(a.created_on),
        download: () => this.http.bytes(String(a.content_url), MAX_ATTACHMENT),
      })
    }
    return out
  }

  private async wiki(identifier: string, opts: ExtractOptions, m: Maps, ctx: ExtractContext): Promise<WikiExport | null> {
    const idx = await this.optional(`projects/${encodeURIComponent(identifier)}/wiki/index.json`)
    const list: any[] = idx?.wiki_pages ?? []
    if (!list.length) return null
    const pages: WikiPage[] = []
    for (const li of list) {
      if (await ctx.isCancelled()) break
      const r = await this.optional(`projects/${encodeURIComponent(identifier)}/wiki/${encodeURIComponent(li.title)}.json`, { include: 'attachments' })
      const wp = r?.wiki_page
      if (!wp) continue
      const conv = convertRedmineText(String(wp.text ?? ''), opts.textFormat ?? 'auto', { wiki: true })
      const pictures: WikiPicture[] = []; const skipped: string[] = []; const warnings = [...conv.warnings]
      for (const a of wp.attachments ?? []) {
        const isImage = /\.(png|jpe?g|gif|webp)$/i.test(String(a.filename))
        if (!isImage) { skipped.push(String(a.filename)); continue }
        if (!conv.pictures.includes(String(a.filename)) && !/attachment:/.test(conv.markdown)) continue
        if (Number(a.filesize) > MAX_ATTACHMENT) { warnings.push(`The picture "${a.filename}" is too large`); continue }
        try { pictures.push({ name: String(a.filename), bytes: await this.http.bytes(String(a.content_url), MAX_ATTACHMENT) }) } catch { warnings.push(`The picture "${a.filename}" could not be downloaded`) }
      }
      pages.push({ key: String(wp.title), title: String(wp.title).replace(/_/g, ' ').slice(0, 255), parentKey: wp.parent?.title ? String(wp.parent.title) : null, body: conv.markdown, pictures, skippedFiles: skipped, warnings })
    }
    void m
    return { source: 'markdown', space: null, pages }
  }

  async *extract(opts: ExtractOptions, ctx: ExtractContext): AsyncGenerator<ToolItem> {
    await this.guard()
    const wanted = opts.containerIds?.length ? new Set(opts.containerIds) : null
    const m = await this.loadMaps()
    const projects: any[] = []
    for await (const p of this.pages('projects.json', 'projects')) projects.push(p)
    // ids of versions and categories are needed to read journals, so load them for every selected project first
    const selected = projects.filter((p) => !wanted || wanted.has(String(p.id)))
    const versionsOf = new Map<number, ToolVersion[]>(); const categoriesOf = new Map<number, string[]>()
    for (const p of selected) {
      const vs: ToolVersion[] = []
      for (const v of (await this.optional(`projects/${p.id}/versions.json`))?.versions ?? []) {
        m.versions.set(v.id, String(v.name))
        vs.push({ name: String(v.name).slice(0, 255), description: v.description || null, releaseDate: asDate(v.due_date), released: v.status === 'closed', archived: v.status === 'locked' && false })
      }
      versionsOf.set(p.id, vs)
      const cs: string[] = []
      for (const c of (await this.optional(`projects/${p.id}/issue_categories.json`))?.issue_categories ?? []) { m.categories.set(c.id, String(c.name)); cs.push(String(c.name)) }
      categoriesOf.set(p.id, cs)
    }
    if (opts.includeWiki !== false) yield { kind: 'warning', message: 'Wiki pages are imported into Pages (the current version of each page).' }
    yield { kind: 'warning', message: 'Custom fields and "% done" are kept as a table at the end of each issue description (Veqsio custom fields are not created automatically).' }

    if (opts.includeWiki !== false) {
      const gs = await this.optional('groups.json')
      for (const g of gs?.groups ?? []) {
        const d = await this.optional(`groups/${g.id}.json`, { include: 'users' })
        const group: ToolGroup = { id: String(g.id), name: String(g.name), members: (d?.group?.users ?? []).map((u: any) => this.person(m, u)).filter(Boolean) as ToolUser[] }
        yield { kind: 'group', group }
      }
    }

    const ordered = [...statusOrder(m)]
    for (const p of selected) {
      if (await ctx.isCancelled()) return
      const pid = String(p.id)
      const parentName = p.parent?.name ? String(p.parent.name) : null
      const project: ToolProject = {
        id: pid, suggestedKey: sanitizeKey(String(p.identifier ?? p.name).replace(/[^A-Za-z0-9]/g, ''), 10), name: String(p.name),
        description: [parentName ? `Subproject of ${parentName} (Redmine).` : null, p.description ? convertRedmineText(String(p.description), opts.textFormat ?? 'auto').markdown : null].filter(Boolean).join('\n\n') || null,
        statuses: ordered, sprints: [], components: categoriesOf.get(p.id) ?? [], versions: versionsOf.get(p.id) ?? [], parentName,
      }
      yield { kind: 'project', project }
      const count = await this.optional('issues.json', { project_id: p.id, subproject_id: '!*', status_id: '*', limit: 1 })
      if (typeof count?.total_count === 'number') yield { kind: 'total', count: count.total_count }

      // time entries of the project, grouped by issue
      const spent = new Map<number, ToolWorklog[]>()
      let noIssue = 0
      for await (const te of this.pages('time_entries.json', 'time_entries', { project_id: p.id }, true)) {
        const secs = hours(te.hours)
        if (!secs) continue
        if (!te.issue?.id) { noIssue++; continue }
        const w: ToolWorklog = { id: String(te.id), author: this.person(m, te.user), seconds: secs, startedAt: asDate(te.spent_on) ?? asDate(te.created_on) ?? new Date(), comment: [te.activity?.name ? `[${te.activity.name}]` : null, te.comments || null].filter(Boolean).join(' ') || null }
        ;(spent.get(te.issue.id) ?? spent.set(te.issue.id, []).get(te.issue.id)!).push(w)
      }
      if (noIssue) ctx.unsupported.add('time entries that are not logged on an issue', noIssue)

      for await (const li of this.pages('issues.json', 'issues', { project_id: p.id, subproject_id: '!*', status_id: '*', sort: 'id' })) {
        if (await ctx.isCancelled()) return
        if (li.is_private && !opts.includePrivate) { ctx.unsupported.add('private issues (skipped; choose "Import private issues and notes" to bring them across)', 1); continue }
        const d = (await this.optional(`issues/${li.id}.json`, { include: 'journals,watchers,attachments,relations' }))?.issue ?? li
        yield { kind: 'issue', issue: this.issue(d, pid, m, spent.get(d.id) ?? [], opts, ctx) }
      }
      if (opts.includeWiki !== false) {
        const exp = await this.wiki(String(p.identifier ?? p.id), opts, m, ctx)
        if (exp) yield { kind: 'wiki', projectId: pid, exp }
      }
    }
  }

  private issue(d: any, projectId: string, m: Maps, worklogs: ToolWorklog[], opts: ExtractOptions, ctx: ExtractContext): ToolIssue {
    const status = m.statuses.get(d.status?.id) ?? { name: String(d.status?.name ?? 'New'), category: d.closed_on ? 'done' as const : 'todo' as const }
    const fmt = opts.textFormat ?? 'auto'
    const desc = convertRedmineText(String(d.description ?? ''), fmt)
    const extras: string[] = []
    for (const f of d.custom_fields ?? []) {
      const v = Array.isArray(f.value) ? f.value.join(', ') : String(f.value ?? '')
      if (v.trim()) extras.push(`| ${String(f.name).replace(/\|/g, '\\|')} | ${v.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`)
    }
    if (Number(d.done_ratio) > 0 && !d.closed_on) extras.push(`| Done | ${d.done_ratio}% |`)
    if (d.is_private) ctx.unsupported.add('private issues (imported as visible, labelled redmine-private)', 1)
    const body = [desc.markdown, extras.length ? `---\n**From Redmine**\n\n| Field | Value |\n| --- | --- |\n${extras.join('\n')}` : ''].filter(Boolean).join('\n\n') || null

    const journals: any[] = d.journals ?? []
    const comments = journals.filter((j) => String(j.notes ?? '').trim()).flatMap((j) => {
      if (j.private_notes) {
        if (!opts.includePrivate) { ctx.unsupported.add('private notes (skipped; choose "Import private issues and notes" to bring them across)', 1); return [] }
        ctx.unsupported.add('private notes (imported as internal comments: every agent can read them)', 1)
      }
      const text = convertRedmineText(String(j.notes), fmt)
      return [{ id: String(j.id), author: this.person(m, j.user), body: (j.private_notes ? '*(private note in Redmine)*\n\n' : '') + text.markdown, createdAt: asDate(j.created_on), updatedAt: asDate(j.updated_on), internal: !!j.private_notes }]
    })
    const links: ToolIssue['links'] = []
    for (const r of d.relations ?? []) {
      const map = RELATION[String(r.relation_type)]
      if (!map) continue
      const other = r.issue_id === d.id ? r.issue_to_id : r.issue_id
      if (other === undefined || other === d.id) continue
      // a relation is stored once, with issue_id as its owner: "this blocks other" or, seen from the other side, "other blocks this"
      links.push({ targetId: String(other), kind: map.kind, inverse: map.inverse !== (r.issue_id !== d.id) })
    }
    const spentSeconds = worklogs.reduce((a, w) => a + w.seconds, 0)
    return {
      id: String(d.id), identifier: `#${d.id}`, projectId, title: String(d.subject ?? ''), description: body,
      type: d.tracker?.name ? String(d.tracker.name) : null, isSubtask: false, status,
      priority: mapRedminePriority(d.priority?.name), resolution: status.category === 'done' ? 'Done' : null,
      assignee: this.person(m, d.assigned_to), creator: this.person(m, d.author),
      createdAt: asDate(d.created_on), updatedAt: asDate(d.updated_on), resolvedAt: asDate(d.closed_on),
      dueDate: asDate(d.due_date), startDate: asDate(d.start_date),
      labels: d.is_private ? ['redmine-private'] : [], components: d.category?.name ? [String(d.category.name)] : [],
      parentId: d.parent?.id ? String(d.parent.id) : null,
      timeEstimateSeconds: hours(d.estimated_hours), timeSpentSeconds: spentSeconds || null,
      comments: opts.includeComments === false ? [] : comments, links,
      fixVersions: d.fixed_version?.name ? [String(d.fixed_version.name)] : [],
      watchers: (d.watchers ?? []).map((w: any) => this.person(m, w)).filter(Boolean) as ToolUser[],
      worklogs,
      attachments: opts.includeAttachments === false ? [] : this.attachments(d.attachments, m, ctx),
      history: opts.includeHistory === false ? [] : this.history(m, journals),
    }
  }
}

function* statusOrder(m: Maps): Generator<ToolStatus> { for (const s of m.statuses.values()) yield s }
