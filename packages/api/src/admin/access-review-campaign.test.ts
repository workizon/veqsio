import { describe, expect, test } from 'bun:test'
import { isDecision, snapshotItems, summarize, viaText } from './access-review-campaign'
import type { ProjectReview } from './permission-review'

const review = { project: { key: 'A', name: 'A', lead: null }, scheme: null, anyone: [], loggedIn: [], counts: {}, groups: [], findings: [], people: [
  { id: 2, username: 'zoe', displayName: 'Zoe', email: '', active: true, permissions: [{ key: 'EDIT_ISSUES', via: [{ type: 'role', name: 'Developers', group: 'devs' }] }] },
  { id: 1, username: 'amy', displayName: 'Amy', email: '', active: false, permissions: [{ key: 'BROWSE_PROJECTS', via: [{ type: 'direct', name: '' }, { type: 'lead', name: '' }] }] },
  { id: 3, username: 'nobody', displayName: 'N', email: '', active: true, permissions: [] },
] } as unknown as ProjectReview

describe('campaign snapshot', () => {
  test('people with permissions only, ordered, with readable sources', () => {
    const items = snapshotItems(review)
    expect(items.map((i) => i.username)).toEqual(['amy', 'zoe'])
    expect(items[0].active).toBe(false)
    expect(items[0].permissions[0].via).toEqual(['direct', 'project lead'])
    expect(items[1].permissions[0].via).toEqual(['role Developers (through group devs)'])
  })
  test('via text', () => { expect(viaText({ type: 'group', name: 'ops' })).toBe('group ops') })
})

describe('decisions and summary', () => {
  test('only keep or revoke are decisions', () => {
    expect(isDecision('keep')).toBe(true)
    expect(isDecision('revoke')).toBe(true)
    expect(isDecision('pending')).toBe(false)
    expect(isDecision(undefined)).toBe(false)
  })
  test('counts, completeness and overdue', () => {
    const items = [{ decision: 'keep' }, { decision: 'revoke' }, { decision: 'pending' }]
    const now = new Date('2026-12-11T00:00:00Z')
    const s = summarize(items, new Date('2026-12-01T00:00:00Z'), 'open', now)
    expect(s).toEqual({ total: 3, pending: 1, keep: 1, revoke: 1, complete: false, overdue: true })
    expect(summarize(items, new Date('2026-12-01'), 'closed', now).overdue).toBe(false)
    expect(summarize([{ decision: 'keep' }], null, 'open', now).complete).toBe(true)
    expect(summarize([], null, 'open', now).complete).toBe(true)
  })
})
