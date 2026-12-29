import { describe, test, expect } from 'bun:test'
import { diagramsIn, replaceDiagram } from '../lib/issue-diagrams'

const a = { url: '/rest/api/2/attachment/1' }
const b = { url: '/rest/api/2/attachment/12' }

describe('diagrams in issue text', () => {
  test('finds them in text order and does not confuse ids that share a prefix', () => {
    expect(diagramsIn('![x](/rest/api/2/attachment/12) ![y](/rest/api/2/attachment/1)', [a, b])).toEqual([b, a])
    expect(diagramsIn('![x](/rest/api/2/attachment/12)', [a, b])).toEqual([b])
  })
  test('replaces exactly the edited one', () => {
    expect(replaceDiagram('![x](/rest/api/2/attachment/1) ![y](/rest/api/2/attachment/12)', a.url, '/rest/api/2/attachment/30'))
      .toBe('![x](/rest/api/2/attachment/30) ![y](/rest/api/2/attachment/12)')
  })
})
