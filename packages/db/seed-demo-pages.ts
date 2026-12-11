/**
 * Demo pages that show what Pages can do: panels, Mermaid diagrams, a sortable and filterable table, export, and page
 * restrictions with inheritance. Workspace pages (no project), written by the administrator.
 *
 * Idempotent: does nothing when the "Formatting showcase" page already exists. It is called at the end of `seed-demo.ts`,
 * and can be run alone against a demo database that was seeded earlier:
 *   cd packages/db && bun seed-demo-pages.ts
 *
 * Pictures and draw.io diagrams are uploads and cannot be seeded here: use the Diagram button in the editor.
 */
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

type Db = ReturnType<typeof drizzle<typeof schema>>

const HANDBOOK = `# Team handbook

Welcome. This page is the start of the demo space: open **Formatting showcase** for panels, diagrams and tables, and try **Export** (PDF, Word, Markdown) on any page.

:::info How we work
Two-week sprints, a demo on the last Thursday, and a retrospective straight after it.
:::

:::expand Working agreements
- Every change goes through review
- Production deploys happen on weekdays before 16:00
- An incident gets a written review within three days
:::
`

const SHOWCASE = `# Formatting showcase

## Panels

:::info Information
Use \`:::info\`, \`:::note\`, \`:::warning\`, \`:::success\` or \`:::error\`, closed with \`:::\`.
:::

:::note Note
A note for later.
:::

:::warning Careful
Deploys are frozen during the release week.
:::

:::success Done
The migration finished without errors.
:::

:::error Blocked
The build is red on the main branch.
:::

:::expand Click to expand
Collapsible sections keep long pages short. They are opened in exports.
:::

## Diagram from text (Mermaid)

\`\`\`mermaid
flowchart LR
  A[Request] --> B{Approved?}
  B -->|yes| C[Build]
  B -->|no| D[Back to requester]
  C --> E[Release]
\`\`\`

\`\`\`mermaid
sequenceDiagram
  participant U as User
  participant W as Web
  participant A as API
  U->>W: Paste a screenshot
  W->>A: Upload the picture
  A-->>W: Private link
  W-->>U: Picture in the page
\`\`\`

## Sortable and filterable table

Click a column header to sort (numbers and dates sort as numbers and dates). Tables with six rows or more get a filter box.

| Person | Team | Open issues | Joined | Utilisation |
|---|---|---|---|---|
| Alice Morgan | Platform | 12 | 2023-02-06 | 82% |
| Bao Tran | Web | 9 | 2024-07-15 | 74% |
| Carla Ruiz | Platform | 31 | 2022-11-01 | 96% |
| Dmitri Volkov | Mobile | 7 | 2025-03-24 | 58% |
| Elena Rossi | Web | 18 | 2021-05-10 | 88% |
| Farid Haddad | Mobile | 4 | 2026-01-12 | 41% |
| Grace Okafor | Platform | 25 | 2023-09-18 | 91% |
| Hiro Tanaka | Web | 15 | 2024-02-05 | 79% |

## Diagrams you draw (draw.io)

Choose **Diagram** while editing to draw with the draw.io editor. The result is stored as a picture; click it later to edit it again. (Not part of the seeded data: it is an upload.)
`

const LEADERSHIP = `# Leadership notes

:::warning Restricted
This page and everything below it is visible only to administrators. Other people do not see it in the tree or in search.
:::

Hiring plan, compensation review and the roadmap before it is announced.
`

const BUDGET = `# Budget 2027

Inherits the restriction of **Leadership notes**: it is hidden from everyone else without being restricted itself.

| Area | Budget | Change |
|---|---|---|
| Engineering | 1 250 000 | +8% |
| Support | 420 000 | +3% |
| Infrastructure | 310 000 | -5% |
`

export async function seedDemoPages(db: Db): Promise<number> {
  const [admin] = await db.select().from(schema.users).where(eq(schema.users.username, 'admin')).limit(1)
  if (!admin) throw new Error('Run seed.ts first (administrator missing)')
  const [exists] = await db.select({ id: schema.pages.id }).from(schema.pages).where(eq(schema.pages.title, 'Formatting showcase')).limit(1)
  if (exists) return 0

  let position = 0
  const add = async (title: string, body: string, parentId: number | null) => {
    const [row] = await db.insert(schema.pages).values({ title, body, parentId, authorId: admin.id, updatedBy: admin.id, position: position++ }).returning()
    await db.insert(schema.pageVersions).values({ pageId: row.id, version: 1, title, body, authorId: admin.id, addedLines: body.split('\n').length })
    return row
  }
  const handbook = await add('Team handbook', HANDBOOK, null)
  await add('Formatting showcase', SHOWCASE, handbook.id)
  const leadership = await add('Leadership notes', LEADERSHIP, null)
  await add('Budget 2027', BUDGET, leadership.id)

  // only administrators see the leadership branch: view restriction on the root of it (the child inherits it)
  const [adminGroup] = await db.select().from(schema.groups).where(eq(schema.groups.name, 'veqsio-administrators')).limit(1)
  if (adminGroup) {
    await db.insert(schema.pageRestrictions).values({ pageId: leadership.id, kind: 'view', subjectType: 'group', subjectId: adminGroup.id, createdBy: admin.id }).onConflictDoNothing()
  }
  return 4
}

if (import.meta.main) {
  const sql = postgres(process.env.DATABASE_URL || 'postgresql://veqsio:veqsio@localhost:5460/veqsio')
  seedDemoPages(drizzle(sql, { schema }))
    .then((n) => console.log(n ? `Demo pages created: ${n}` : 'Demo pages already present. Skipping.'))
    .catch((e) => { console.error(e); process.exitCode = 1 })
    .finally(() => sql.end())
}
