import { describe, expect, test } from 'bun:test'
import { buildGroupReport, buildUserAccess, classifyInactive } from './access-report'
import type { ProjectReview } from './permission-review'

const review = (key: string, people: ProjectReview['people'], anyone: string[] = [], loggedIn: string[] = []): ProjectReview => ({
  project: { key, name: key + ' project', lead: null }, scheme: null, anyone, loggedIn, people,
  counts: { people: people.length, active: people.length, browse: people.length, admins: 0, directGrants: 0, groups: 0, roles: 0 }, groups: [], findings: [],
})
const person = (id: number, perms: Array<[string, string]>) => ({ id, username: 'u' + id, displayName: 'U' + id, email: '', active: true, permissions: perms.map(([key, via]) => ({ key, via: [{ type: 'group' as const, name: via }] })) })

describe('buildUserAccess', () => {
  test('lists only the projects where the person holds something, with how they got it', () => {
    const rs = [review('A', [person(1, [['BROWSE_PROJECTS', 'devs']]), person(2, [['EDIT_ISSUES', 'ops']])]), review('B', [person(2, [['BROWSE_PROJECTS', 'ops']])])]
    const a = buildUserAccess(rs, 1)
    expect(a.projects.map((p) => p.key)).toEqual(['A'])
    expect(a.projects[0].permissions[0].via[0].name).toBe('devs')
    expect(buildUserAccess(rs, 99).projects).toEqual([])
  })
  test('what everyone has is reported once per project, not under the person', () => {
    const a = buildUserAccess([review('A', [], ['BROWSE_PROJECTS'], ['CREATE_ISSUES'])], 1)
    expect(a.projects).toEqual([])
    expect(a.everyone[0].key).toBe('A')
    expect(a.everyone[0].permissions.length).toBe(2)
  })
})

describe('classifyInactive', () => {
  const now = new Date('2026-12-11T00:00:00Z')
  const d = (iso: string) => new Date(iso)
  const users = [
    { id: 1, username: 'old-quiet', displayName: 'A', email: '', active: true, createdAt: d('2025-01-01') },
    { id: 2, username: 'recent', displayName: 'B', email: '', active: true, createdAt: d('2025-01-01') },
    { id: 3, username: 'brand-new', displayName: 'C', email: '', active: true, createdAt: d('2026-12-01') },
    { id: 4, username: 'deactivated', displayName: 'D', email: '', active: false, createdAt: d('2020-01-01') },
    { id: 5, username: 'never', displayName: 'E', email: '', active: true, createdAt: d('2024-01-01') },
  ]
  const last = new Map([[1, d('2026-01-01')], [2, d('2026-12-05')]])
  test('quiet for 90 days, or never active and old enough; new, active and deactivated accounts are not listed', () => {
    const rows = classifyInactive(users, last, 90, now)
    expect(rows.map((r) => r.username)).toEqual(['never', 'old-quiet'])
    expect(rows[0].lastActivity).toBeNull()
  })
  test('longest idle first', () => {
    expect(classifyInactive(users, last, 90, now)[0].daysIdle!).toBeGreaterThan(classifyInactive(users, last, 90, now)[1].daysIdle!)
  })
})

describe('buildGroupReport', () => {
  test('members sorted, unknown users ignored, empty groups kept', () => {
    const g = buildGroupReport([{ id: 1, name: 'b' }, { id: 2, name: 'a' }], [{ userId: 9, groupId: 1 }, { userId: 8, groupId: 1 }, { userId: 404, groupId: 1 }], [{ id: 8, username: 'zed', displayName: 'Z', active: true }, { id: 9, username: 'amy', displayName: 'A', active: false }])
    expect(g.map((x) => x.name)).toEqual(['a', 'b'])
    expect(g[1].members.map((m) => m.username)).toEqual(['amy', 'zed'])
    expect(g[0].members).toEqual([])
  })
})
