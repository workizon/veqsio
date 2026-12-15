import { describe, expect, test } from 'bun:test'
import { RedmineClient, isForbiddenAddress, assertSafeBaseUrl, mapRedminePriority } from './redmine'
import { UnsupportedCollector, type ToolItem } from './model'
import { ToolAuthError } from './http'
import { redmineFetch, REDMINE_KEY } from '../../../tests/fixtures/fake-redmine'

const client = (admin = true, token = REDMINE_KEY) => new RedmineClient({ baseUrl: 'https://redmine.example.test', token, fetchImpl: redmineFetch({ admin }), sleep: async () => {}, skipHostCheck: true })
async function collect(c: RedmineClient, opts = {}) {
  const unsupported = new UnsupportedCollector(); const items: ToolItem[] = []
  for await (const it of c.extract({ containerIds: ['1'], ...opts }, { unsupported, isCancelled: () => false })) items.push(it)
  return { items, unsupported }
}

describe('Redmine adapter (fake server shaped like the official API pages)', () => {
  test('viewer, containers with issue counts and subproject groups', async () => {
    expect((await client().viewer()).email).toBe('admin@example.com')
    const cs = await client().containers({})
    expect(cs.map((c) => [c.id, c.name, c.group, c.issueCount])).toEqual([['1', 'Web Portal', null, 2], ['2', 'Web API', 'Web Portal', 0]])
  })
  test('a wrong key is an auth error', async () => { await expect(client(true, 'wrong-key-123').viewer()).rejects.toBeInstanceOf(ToolAuthError) })

  test('project, versions, categories, statuses', async () => {
    const { items } = await collect(client())
    const p = (items.find((i) => i.kind === 'project') as any).project
    expect(p.name).toBe('Web Portal')
    expect(p.components).toEqual(['UI'])
    expect(p.versions.map((v: any) => [v.name, v.released, v.releaseDate?.toISOString().slice(0, 10)])).toEqual([['0.1', true, '2026-06-30'], ['0.2', false, undefined]])
    expect(p.statuses.map((s: any) => [s.name, s.category])).toEqual([['New', 'todo'], ['In Progress', 'in_progress'], ['Resolved', 'in_progress'], ['Closed', 'done']])
    expect(p.description).toContain('# Portal')
  })

  test('issue 1: fields, textile, extras table, journals, history, worklogs, watchers, attachments, relation', async () => {
    const { items, unsupported } = await collect(client(), { includePrivate: true })
    const i = (items.filter((x) => x.kind === 'issue')[0] as any).issue
    expect(i.title).toBe('Cannot print recipes')
    expect(i.type).toBe('Bug'); expect(i.priority).toBe('Highest'); expect(i.status).toEqual({ name: 'In Progress', category: 'in_progress' })
    expect(i.assignee.email).toBe('ann@example.com'); expect(i.creator.email).toBe('john@example.com')
    expect(i.components).toEqual(['UI']); expect(i.fixVersions).toEqual(['0.1'])
    expect(i.timeEstimateSeconds).toBe(30600); expect(i.timeSpentSeconds).toBe(5400)
    expect(i.description).toContain('## Problem')
    expect(i.description).toContain('Printing **fails** with ![shot.png](attachment:shot.png)')
    expect(i.description).toContain('| Environment | production |')
    expect(i.description).toContain('See Guide.')
    expect(i.description).toContain('| Done | 40% |')
    expect(i.description).not.toContain('Empty')
    expect(i.comments.map((c: any) => c.body)).toEqual(['Reproduced on *Firefox*.', '*(private note in Redmine)*\n\nInternal remark'])
    expect(i.comments.map((c: any) => c.internal)).toEqual([false, true])
    expect(i.history.map((h: any) => [h.field, h.from, h.to])).toEqual([['status', 'New', 'In Progress'], ['Done ratio', '0', '40'], ['Environment', 'staging', 'production']])
    expect(i.worklogs.length).toBe(1); expect(i.worklogs[0].comment).toBe('[Development] investigation')
    expect(i.watchers[0].email).toBe('ann@example.com')
    expect(i.attachments[0].filename).toBe('shot.png')
    expect((await i.attachments[0].download()).length).toBeGreaterThan(20)
    expect(i.links).toEqual([{ targetId: '2', kind: 'Blocks', inverse: false }])
    expect(unsupported.counts.get('time entries that are not logged on an issue')).toBe(1)
    expect(unsupported.counts.get('private notes (imported as internal comments: every agent can read them)')).toBe(1)
  })
  test('private notes are skipped by default and listed in the report', async () => {
    const { items, unsupported } = await collect(client())
    const i = (items.filter((x) => x.kind === 'issue')[0] as any).issue
    expect(i.comments.map((c: any) => c.body)).toEqual(['Reproduced on *Firefox*.'])
    expect(JSON.stringify(i)).not.toContain('Internal remark')
    expect([...unsupported.counts.keys()].some((k) => k.startsWith('private notes (skipped'))).toBe(true)
  })
  test('private issues are skipped by default, and imported with a label when asked', async () => {
    const base = redmineFetch({ admin: true })
    const priv = (async (input: any, init?: any) => {
      const res = await base(input, init)
      const url = String(input)
      if (!/\/issues(\/\d+)?\.json/.test(url)) return res
      const j: any = await res.json()
      const mark = (x: any) => { if (x.id === 2) x.is_private = true }
      if (j.issues) j.issues.forEach(mark); else if (j.issue) mark(j.issue)
      return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const mk = () => new RedmineClient({ baseUrl: 'https://redmine.example.test', token: REDMINE_KEY, fetchImpl: priv, sleep: async () => {}, skipHostCheck: true })
    const skipped = await collect(mk())
    expect(skipped.items.filter((x) => x.kind === 'issue').length).toBe(1)
    expect([...skipped.unsupported.counts.keys()].some((k) => k.startsWith('private issues (skipped'))).toBe(true)
    const all = await collect(mk(), { includePrivate: true })
    const issues = all.items.filter((x) => x.kind === 'issue').map((x: any) => x.issue)
    expect(issues.length).toBe(2)
    expect(issues.find((x: any) => x.id === '2').labels).toEqual(['redmine-private'])
  })
  test('issue 2: markdown text stays, parent, closed, inverse relation seen from the other side', async () => {
    const { items } = await collect(client())
    const i = (items.filter((x) => x.kind === 'issue')[1] as any).issue
    expect(i.description).toBe('Plain markdown text with **bold** and `code`.')
    expect(i.parentId).toBe('1'); expect(i.status.category).toBe('done'); expect(i.resolution).toBe('Done')
    expect(i.links).toEqual([{ targetId: '1', kind: 'Blocks', inverse: true }])
  })
  test('groups with members, wiki pages with hierarchy, picture and macros', async () => {
    const { items } = await collect(client())
    const g = (items.find((x) => x.kind === 'group') as any).group
    expect(g.name).toBe('Developers'); expect(g.members.map((m: any) => m.email)).toEqual(['john@example.com', 'ann@example.com'])
    const w = (items.find((x) => x.kind === 'wiki') as any).exp
    expect(w.pages.map((p: any) => [p.title, p.parentKey])).toEqual([['Home', null], ['Guide', 'Home']])
    expect(w.pages[0].body).toContain('# Home')
    expect(w.pages[0].body).toContain('[the guide](veqsio-page:Guide)')
    expect(w.pages[0].body).toContain('veqsio-children:')
    expect(w.pages[1].pictures.map((p: any) => p.name)).toEqual(['diagram.png'])
    expect(w.pages[1].skippedFiles).toEqual(['spec.pdf'])
    expect(w.pages[1].warnings.some((x: string) => x.includes('weird_macro'))).toBe(true)
  })
  test('a non-admin key still works (no users, groups or custom field names; people by name only)', async () => {
    const { items } = await collect(client(false))
    expect(items.some((x) => x.kind === 'group')).toBe(false)
    const i = (items.filter((x) => x.kind === 'issue')[0] as any).issue
    expect(i.assignee.email).toBeNull(); expect(i.assignee.name).toBe('Ann Lee')
  })
  test('options switch parts off', async () => {
    const { items } = await collect(client(), { includeWiki: false, includeAttachments: false, includeHistory: false, includeComments: false })
    const i = (items.filter((x) => x.kind === 'issue')[0] as any).issue
    expect(i.attachments).toEqual([]); expect(i.history).toEqual([]); expect(i.comments).toEqual([])
    expect(items.some((x) => x.kind === 'wiki' || x.kind === 'group')).toBe(false)
  })
})

describe('address safety and mapping', () => {
  test('loopback and link-local addresses are refused, private ones are fine', async () => {
    for (const a of ['127.0.0.1', '::1', '169.254.169.254', '0.0.0.0', '::ffff:127.0.0.1', 'fe80::1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '[::ffff:7f00:1]']) expect(isForbiddenAddress(a)).toBe(true)
    for (const a of ['10.1.2.3', '192.168.1.5', '172.16.0.9', '203.0.113.5']) expect(isForbiddenAddress(a)).toBe(false)
    await expect(assertSafeBaseUrl('http://127.0.0.1:3000')).rejects.toThrow()
    await expect(assertSafeBaseUrl('http://169.254.169.254/latest')).rejects.toThrow()
    await expect(assertSafeBaseUrl('ftp://x.example')).rejects.toThrow()
    await expect(assertSafeBaseUrl('https://user:pw@10.0.0.5')).rejects.toThrow()
    expect((await assertSafeBaseUrl('http://10.0.0.5:3000')).hostname).toBe('10.0.0.5')
  })
  test('the guard runs before any request on the real (non-test) path', async () => {
    const c = new RedmineClient({ baseUrl: 'http://127.0.0.1:1', token: 'abcdefgh', fetchImpl: (async () => { throw new Error('must not be called') }) as any })
    await expect(c.viewer()).rejects.toThrow(/server itself|link-local/)
  })
  test('priorities', () => { expect(['Low', 'Normal', 'High', 'Urgent', 'Immediate', 'Custom'].map(mapRedminePriority)).toEqual(['Low', 'Medium', 'High', 'Highest', 'Highest', 'Custom']) })
})
