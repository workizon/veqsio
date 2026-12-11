/**
 * A recorded-shape Redmine: the JSON mirrors the examples of the official Redmine API pages (Rest_Issues, Rest_Projects, Rest_Versions, Rest_TimeEntries,
 * Rest_IssueRelations, Rest_Attachments, Rest_WikiPages, Rest_Users, Rest_Groups, Rest_IssueCategories, Rest_CustomFields, Rest_Journals).
 * `redmineFetch` is a drop-in `fetch`, so no test ever needs a network.
 */
export const REDMINE_KEY = 'rm-test-key-0123456789'
// 8x8 PNG
export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484552000000080000000808020000004b6d29dc0000001149444154789c63f8cfc0c0c0c0c0c0c000008b0007f1f1b7570000000049454e44ae426082', 'hex')

const users = [
  { id: 1, login: 'admin', firstname: 'Redmine', lastname: 'Admin', mail: 'admin@example.com' },
  { id: 2, login: 'jsmith', firstname: 'John', lastname: 'Smith', mail: 'john@example.com' },
  { id: 3, login: 'ann', firstname: 'Ann', lastname: 'Lee', mail: 'ann@example.com' },
]
const issue1 = {
  id: 1, project: { id: 1, name: 'Web Portal' }, tracker: { id: 1, name: 'Bug' }, status: { id: 2, name: 'In Progress' }, priority: { id: 4, name: 'Urgent' },
  author: { id: 2, name: 'John Smith' }, assigned_to: { id: 3, name: 'Ann Lee' }, category: { id: 7, name: 'UI' }, fixed_version: { id: 5, name: '0.1' },
  subject: 'Cannot print recipes', description: 'h2. Problem\n\nPrinting *fails* with !shot.png!\n\n* step one\n* step two\n\nSee [[Guide]].',
  start_date: '2026-06-03', due_date: '2026-06-14', done_ratio: 40, is_private: false, estimated_hours: 8.5,
  custom_fields: [{ id: 3, name: 'Environment', value: 'production' }, { id: 4, name: 'Empty', value: '' }],
  created_on: '2026-06-01T08:22:41Z', updated_on: '2026-06-03T08:22:41Z', closed_on: null,
}
const issue2 = {
  id: 2, project: { id: 1, name: 'Web Portal' }, tracker: { id: 2, name: 'Feature' }, status: { id: 4, name: 'Closed' }, priority: { id: 2, name: 'Normal' },
  author: { id: 3, name: 'Ann Lee' }, parent: { id: 1 }, subject: 'Add print button', description: 'Plain markdown text with **bold** and `code`.',
  done_ratio: 100, created_on: '2026-06-02T08:00:00Z', updated_on: '2026-06-04T08:00:00Z', closed_on: '2026-06-04T08:00:00Z',
}
const details: Record<number, any> = {
  1: {
    ...issue1,
    journals: [
      { id: 11, user: { id: 2, name: 'John Smith' }, notes: 'Reproduced on *Firefox*.', created_on: '2026-06-02T10:00:00Z', updated_on: '2026-06-02T10:00:00Z', private_notes: false, details: [{ property: 'attr', name: 'status_id', old_value: '1', new_value: '2' }, { property: 'attr', name: 'done_ratio', old_value: '0', new_value: '40' }] },
      { id: 12, user: { id: 1, name: 'Redmine Admin' }, notes: '', created_on: '2026-06-03T10:00:00Z', updated_on: '2026-06-03T10:00:00Z', private_notes: false, details: [{ property: 'cf', name: '3', old_value: 'staging', new_value: 'production' }] },
      { id: 13, user: { id: 3, name: 'Ann Lee' }, notes: 'Internal remark', created_on: '2026-06-03T11:00:00Z', updated_on: '2026-06-03T11:00:00Z', private_notes: true, details: [] },
    ],
    watchers: [{ id: 3, name: 'Ann Lee' }],
    attachments: [{ id: 21, filename: 'shot.png', filesize: PNG.length, content_type: 'image/png', description: '', content_url: 'https://redmine.example.test/attachments/download/21/shot.png', author: { id: 2, name: 'John Smith' }, created_on: '2026-06-01T09:00:00Z' }],
    relations: [{ id: 31, issue_id: 1, issue_to_id: 2, relation_type: 'blocks', delay: null }],
  },
  2: { ...issue2, journals: [], watchers: [], attachments: [], relations: [{ id: 31, issue_id: 1, issue_to_id: 2, relation_type: 'blocks', delay: null }] },
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

export function redmineFetch(opts: { admin?: boolean } = {}): typeof fetch {
  const admin = opts.admin !== false
  return (async (input: any, init?: any) => {
    const u = new URL(String(input))
    const key = new Headers(init?.headers).get('x-redmine-api-key')
    if (key !== REDMINE_KEY) return json({ errors: ['Unauthorized'] }, 401)
    const p = u.pathname.replace(/^\//, '')
    const q = u.searchParams
    const off = Number(q.get('offset') ?? 0)
    const page = <T,>(key: string, rows: T[]) => json({ [key]: rows.slice(off, off + Number(q.get('limit') ?? 25)), total_count: rows.length, offset: off, limit: Number(q.get('limit') ?? 25) })
    if (p === 'users/current.json') return json({ user: users[0] })
    if (p === 'users.json') return admin ? page('users', users) : json({}, 403)
    if (p === 'groups.json') return admin ? json({ groups: [{ id: 53, name: 'Developers' }] }) : json({}, 403)
    if (p === 'groups/53.json') return json({ group: { id: 53, name: 'Developers', users: [{ id: 2, name: 'John Smith' }, { id: 3, name: 'Ann Lee' }] } })
    if (p === 'custom_fields.json') return admin ? json({ custom_fields: [{ id: 3, name: 'Environment', customized_type: 'issue' }] }) : json({}, 403)
    if (p === 'issue_statuses.json') return json({ issue_statuses: [{ id: 1, name: 'New', is_closed: false }, { id: 2, name: 'In Progress', is_closed: false }, { id: 3, name: 'Resolved', is_closed: false }, { id: 4, name: 'Closed', is_closed: true }] })
    if (p === 'trackers.json') return json({ trackers: [{ id: 1, name: 'Bug' }, { id: 2, name: 'Feature' }] })
    if (p === 'enumerations/issue_priorities.json') return json({ issue_priorities: [{ id: 2, name: 'Normal' }, { id: 4, name: 'Urgent' }] })
    if (p === 'projects.json') return page('projects', [
      { id: 1, name: 'Web Portal', identifier: 'web', description: 'h1. Portal\n\nThe *public* site.', created_on: '2026-01-01T00:00:00Z' },
      { id: 2, name: 'Web API', identifier: 'web-api', description: '', parent: { id: 1, name: 'Web Portal' }, created_on: '2026-01-02T00:00:00Z' },
    ])
    if (p === 'projects/1/versions.json') return json({ versions: [{ id: 5, name: '0.1', description: 'First', status: 'closed', due_date: '2026-06-30' }, { id: 6, name: '0.2', description: '', status: 'open', due_date: null }] })
    if (p === 'projects/1/issue_categories.json') return json({ issue_categories: [{ id: 7, name: 'UI' }] })
    if (/^projects\/\d+\/(versions|issue_categories)\.json$/.test(p)) return json({ versions: [], issue_categories: [] })
    if (p === 'time_entries.json') return q.get('project_id') === '1' ? page('time_entries', [
      { id: 41, project: { id: 1 }, issue: { id: 1 }, user: { id: 2, name: 'John Smith' }, activity: { id: 9, name: 'Development' }, hours: 1.5, comments: 'investigation', spent_on: '2026-06-02' },
      { id: 42, project: { id: 1 }, user: { id: 2, name: 'John Smith' }, activity: { id: 9, name: 'Design' }, hours: 2, comments: '', spent_on: '2026-06-02' },
    ]) : page('time_entries', [])
    if (p === 'issues.json') {
      const rows = q.get('project_id') === '1' ? [issue1, issue2] : []
      if (q.get('limit') === '1') return json({ issues: rows.slice(0, 1), total_count: rows.length, offset: 0, limit: 1 })
      return page('issues', rows)
    }
    const im = /^issues\/(\d+)\.json$/.exec(p)
    if (im) return details[Number(im[1])] ? json({ issue: details[Number(im[1])] }) : json({}, 404)
    if (p === 'projects/web/wiki/index.json') return json({ wiki_pages: [{ title: 'Home', version: 2 }, { title: 'Guide', parent: { title: 'Home' }, version: 1 }] })
    if (p === 'projects/web/wiki/Home.json') return json({ wiki_page: { title: 'Home', text: 'h1. Home\n\n{{toc}}\n\n{{child_pages}}\n\nWelcome. See [[Guide|the guide]].', version: 2, attachments: [] } })
    if (p === 'projects/web/wiki/Guide.json') return json({ wiki_page: { title: 'Guide', parent: { title: 'Home' }, text: 'h2. Guide\n\n!diagram.png!\n\n{{weird_macro}}', version: 1, attachments: [{ id: 51, filename: 'diagram.png', filesize: PNG.length, content_type: 'image/png', content_url: 'https://redmine.example.test/attachments/download/51/diagram.png' }, { id: 52, filename: 'spec.pdf', filesize: 10, content_type: 'application/pdf', content_url: 'https://redmine.example.test/attachments/download/52/spec.pdf' }] } })
    if (/^projects\/[\w-]+\/wiki\/index\.json$/.test(p)) return json({}, 404)
    if (/^attachments\/download\/\d+\//.test(p)) return new Response(PNG, { status: 200, headers: { 'Content-Type': 'image/png' } })
    return json({ errors: ['not found'] }, 404)
  }) as typeof fetch
}
