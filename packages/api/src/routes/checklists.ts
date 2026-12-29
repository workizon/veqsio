import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../db'
import { requireAuth, type AppContext } from '../auth/middleware'
import { checkGlobalPermission, checkProjectPermission, issueRefOf } from '../middleware/permissions'
import { canSeeIssue } from '../security/issue-security'
import { issueDeskAccess } from '../servicedesk/service'
import { archivedAmong, ARCHIVED_MESSAGE } from '../projects/archive-guard'
import { publishIssueById } from '../realtime/publish'
import { featureOffFor } from '../checklists/gate'

/**
 * Checklists on issues and reusable checklist templates.
 * See: the issue (BROWSE_PROJECTS, security level) and, on service requests, desk staff only. Change items: EDIT_ISSUES.
 * Tick / untick: EDIT_ISSUES or the person the item is assigned to. Project templates: project administrators;
 * instance-wide templates: system administrators.
 */
const app = new Hono<AppContext>()
const BASE = '/rest/api/2/issue/:key/checklist'
export const MAX_ITEMS = 200
const MAX_TEMPLATE_ITEMS = 100

type User = typeof schema.users.$inferSelect
const err = (c: any, status: number, message: string) => c.json({ errorMessages: [message] }, status)
const notFound = (c: any) => err(c, 404, 'Issue does not exist or you do not have permission to see it.')

const text = z.string().trim().min(1).max(500)
const itemCreate = z.object({ text, required: z.boolean().optional(), assigneeId: z.number().int().positive().nullable().optional() }).strict()
const itemUpdate = z.object({ text: text.optional(), required: z.boolean().optional(), assigneeId: z.number().int().positive().nullable().optional(), done: z.boolean().optional() }).strict()
const templateBody = z.object({
  name: z.string().trim().min(1).max(100),
  items: z.array(z.object({ text, required: z.boolean().default(false) })).min(1).max(MAX_TEMPLATE_ITEMS),
  global: z.boolean().optional(),
}).strict()

async function body<T extends z.ZodTypeAny>(c: any, parser: T): Promise<z.infer<T> | null> {
  const parsed = parser.safeParse(await c.req.json().catch(() => null))
  return parsed.success ? parsed.data : null
}

interface Ctx { issueId: number; projectId: number; user: User; canEdit: boolean }

async function load(c: any): Promise<Ctx | Response> {
  const user = c.get('user') as User
  const ref = await issueRefOf(c.req.param('key'))
  if (!ref || !(await checkProjectPermission(user, ref.projectId, 'BROWSE_PROJECTS'))) return notFound(c)
  if (!(await canSeeIssue(user.id, ref.id)) || !(await issueDeskAccess(user, ref.id)).staff) return notFound(c)
  if (await featureOffFor('checklists', ref.projectId)) return err(c, 404, 'Checklists are switched off')
  return { issueId: ref.id, projectId: ref.projectId, user, canEdit: await checkProjectPermission(user, ref.projectId, 'EDIT_ISSUES') }
}

const rowsOf = (issueId: number) => db.select().from(schema.issueChecklistItems)
  .where(eq(schema.issueChecklistItems.issueId, issueId))
  .orderBy(asc(schema.issueChecklistItems.position), asc(schema.issueChecklistItems.id))

async function present(x: Ctx) {
  const rows = await rowsOf(x.issueId)
  const userIds = [...new Set(rows.flatMap((r) => [r.assigneeId, r.doneById]).filter((v): v is number => !!v))]
  const users = userIds.length
    ? await db.select({ id: schema.users.id, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(inArray(schema.users.id, userIds))
    : []
  const who = (id: number | null) => (id ? users.find((u) => u.id === id) ?? null : null)
  return {
    canEdit: x.canEdit,
    progress: { done: rows.filter((r) => r.doneAt).length, total: rows.length, requiredOpen: rows.filter((r) => r.required && !r.doneAt).length },
    items: rows.map((r) => ({
      id: r.id, text: r.text, required: r.required, done: !!r.doneAt, doneAt: r.doneAt?.toISOString() ?? null,
      doneBy: who(r.doneById), assignee: who(r.assigneeId), canToggle: x.canEdit || r.assigneeId === x.user.id,
    })),
  }
}

/** An assignee must be an active person who could open the issue and its checklist. */
async function assigneeRefusal(x: Ctx, assigneeId: number): Promise<string | null> {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, assigneeId)).limit(1)
  if (!u || u.active === false || !(await checkProjectPermission(u, x.projectId, 'BROWSE_PROJECTS'))
    || !(await canSeeIssue(u.id, x.issueId)) || !(await issueDeskAccess(u, x.issueId)).staff) return 'This person cannot be assigned: they cannot see the issue'
  return null
}

async function addItems(x: Ctx, items: Array<{ text: string; required?: boolean; assigneeId?: number | null }>): Promise<boolean> {
  return db.transaction(async (tx) => {
    // the issue row is the lock: two people adding at once get consecutive positions and share the limit
    await tx.select({ id: schema.issues.id }).from(schema.issues).where(eq(schema.issues.id, x.issueId)).for('update')
    const [{ n, last }] = await tx.select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${schema.issueChecklistItems.position}), -1)::int` })
      .from(schema.issueChecklistItems).where(eq(schema.issueChecklistItems.issueId, x.issueId))
    if (n + items.length > MAX_ITEMS) return false
    await tx.insert(schema.issueChecklistItems).values(items.map((it, i) => ({
      issueId: x.issueId, text: it.text, required: !!it.required, assigneeId: it.assigneeId ?? null, position: last + 1 + i, createdById: x.user.id,
    })))
    return true
  })
}

const changed = (x: Ctx) => publishIssueById('issue.updated', x.issueId, x.user.id)
const TOO_MANY = `A checklist can have at most ${MAX_ITEMS} items`

app.get(BASE, requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  return c.json(await present(x))
})

app.post(BASE, requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  if (!x.canEdit) return err(c, 403, 'Forbidden')
  const data = await body(c, itemCreate)
  if (!data) return err(c, 400, 'Item text is required (max 500 characters)')
  if (data.assigneeId) { const no = await assigneeRefusal(x, data.assigneeId); if (no) return err(c, 400, no) }
  if (!(await addItems(x, [data]))) return err(c, 400, TOO_MANY)
  changed(x)
  return c.json(await present(x), 201)
})

app.put(`${BASE}/order`, requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  if (!x.canEdit) return err(c, 403, 'Forbidden')
  const data = await body(c, z.object({ ids: z.array(z.number().int().positive()).max(MAX_ITEMS) }))
  const current = new Set((await rowsOf(x.issueId)).map((r) => r.id))
  if (!data || data.ids.length !== current.size || new Set(data.ids).size !== current.size || !data.ids.every((id) => current.has(id))) {
    return err(c, 409, 'The checklist changed meanwhile: reload and try again')
  }
  await db.transaction(async (tx) => {
    for (const [position, id] of data.ids.entries()) await tx.update(schema.issueChecklistItems).set({ position }).where(eq(schema.issueChecklistItems.id, id))
  })
  changed(x)
  return c.json(await present(x))
})

app.post(`${BASE}/apply`, requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  if (!x.canEdit) return err(c, 403, 'Forbidden')
  const data = await body(c, z.object({ templateId: z.number().int().positive() }))
  if (!data) return err(c, 400, 'templateId is required')
  const [tpl] = await db.select().from(schema.checklistTemplates).where(and(
    eq(schema.checklistTemplates.id, data.templateId),
    or(isNull(schema.checklistTemplates.projectId), eq(schema.checklistTemplates.projectId, x.projectId)),
  )).limit(1)
  if (!tpl) return err(c, 404, 'Checklist template not found')
  if (!(await addItems(x, tpl.items))) return err(c, 400, TOO_MANY)
  changed(x)
  return c.json(await present(x), 201)
})

async function loadItem(c: any, x: Ctx) {
  const id = Number(c.req.param('itemId'))
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return null
  const [item] = await db.select().from(schema.issueChecklistItems)
    .where(and(eq(schema.issueChecklistItems.id, id), eq(schema.issueChecklistItems.issueId, x.issueId))).limit(1)
  return item ?? null
}

app.put(`${BASE}/:itemId`, requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  const item = await loadItem(c, x)
  if (!item) return err(c, 404, 'Checklist item not found')
  const data = await body(c, itemUpdate)
  if (!data) return err(c, 400, 'Invalid checklist item')
  const onlyTick = Object.keys(data).every((k) => k === 'done')
  if (!x.canEdit && !(onlyTick && item.assigneeId === x.user.id)) return err(c, 403, 'Forbidden')
  if (await archivedAmong([x.projectId])) return err(c, 409, ARCHIVED_MESSAGE)
  if (data.assigneeId && data.assigneeId !== item.assigneeId) { const no = await assigneeRefusal(x, data.assigneeId); if (no) return err(c, 400, no) }
  const set: Partial<typeof schema.issueChecklistItems.$inferInsert> = {}
  if (data.text !== undefined) set.text = data.text
  if (data.required !== undefined) set.required = data.required
  if (data.assigneeId !== undefined) set.assigneeId = data.assigneeId
  if (data.done !== undefined && data.done !== !!item.doneAt) {
    set.doneAt = data.done ? new Date() : null
    set.doneById = data.done ? x.user.id : null
  }
  if (Object.keys(set).length) {
    await db.update(schema.issueChecklistItems).set(set).where(eq(schema.issueChecklistItems.id, item.id))
    changed(x)
  }
  return c.json(await present(x))
})

app.delete(`${BASE}/:itemId`, requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  if (!x.canEdit) return err(c, 403, 'Forbidden')
  const item = await loadItem(c, x)
  if (!item) return err(c, 404, 'Checklist item not found')
  await db.delete(schema.issueChecklistItems).where(eq(schema.issueChecklistItems.id, item.id))
  changed(x)
  return c.json(await present(x))
})

/* ---------------- templates ---------------- */

const isProjectAdmin = async (user: User, projectId: number) =>
  (await checkProjectPermission(user, projectId, 'ADMINISTER_PROJECTS')) || (await checkProjectPermission(user, projectId, 'PROJECT_ADMIN'))

const templateOut = (t: typeof schema.checklistTemplates.$inferSelect) => ({ id: t.id, name: t.name, items: t.items, global: t.projectId === null })

async function loadProject(c: any): Promise<{ id: number; user: User } | Response> {
  const user = c.get('user') as User
  const [p] = await db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.projectKey, c.req.param('key'))).limit(1)
  if (!p || !(await checkProjectPermission(user, p.id, 'BROWSE_PROJECTS'))) return err(c, 404, 'Project not found')
  if (await featureOffFor('checklists', p.id)) return err(c, 404, 'Checklists are switched off')
  return { id: p.id, user }
}

/** The templates usable in a project: its own and the instance-wide ones. */
app.get('/rest/api/2/project/:key/checklist-template', requireAuth, async (c) => {
  const p = await loadProject(c)
  if (p instanceof Response) return p
  // customers of a service desk without BROWSE_PROJECTS never get here; templates are team content
  const rows = await db.select().from(schema.checklistTemplates)
    .where(or(isNull(schema.checklistTemplates.projectId), eq(schema.checklistTemplates.projectId, p.id)))
    .orderBy(asc(schema.checklistTemplates.name), asc(schema.checklistTemplates.id))
  return c.json({ templates: rows.map(templateOut), canManageProject: await isProjectAdmin(p.user, p.id), canManageGlobal: await checkGlobalPermission(p.user, 'ADMINISTER') })
})

app.post('/rest/api/2/project/:key/checklist-template', requireAuth, async (c) => {
  const p = await loadProject(c)
  if (p instanceof Response) return p
  const data = await body(c, templateBody)
  if (!data) return err(c, 400, 'A template needs a name and at least one item')
  const allowed = data.global ? await checkGlobalPermission(p.user, 'ADMINISTER') : await isProjectAdmin(p.user, p.id)
  if (!allowed) return err(c, 403, 'Forbidden')
  const [row] = await db.insert(schema.checklistTemplates).values({ projectId: data.global ? null : p.id, name: data.name, items: data.items, createdById: p.user.id }).returning()
  return c.json(templateOut(row), 201)
})

async function loadTemplate(c: any): Promise<typeof schema.checklistTemplates.$inferSelect | Response> {
  const user = c.get('user') as User
  const id = Number(c.req.param('id'))
  const missing = () => err(c, 404, 'Checklist template not found')
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return missing()
  const [t] = await db.select().from(schema.checklistTemplates).where(eq(schema.checklistTemplates.id, id)).limit(1)
  if (!t) return missing()
  if (t.projectId === null) return (await checkGlobalPermission(user, 'ADMINISTER')) ? t : err(c, 403, 'Forbidden')
  if (!(await checkProjectPermission(user, t.projectId, 'BROWSE_PROJECTS')) || (await featureOffFor('checklists', t.projectId))) return missing()
  if (!(await isProjectAdmin(user, t.projectId))) return err(c, 403, 'Forbidden')
  if (await archivedAmong([t.projectId])) return err(c, 409, ARCHIVED_MESSAGE)
  return t
}

app.put('/rest/api/2/checklist-template/:id', requireAuth, async (c) => {
  const t = await loadTemplate(c)
  if (t instanceof Response) return t
  const data = await body(c, templateBody)
  if (!data) return err(c, 400, 'A template needs a name and at least one item')
  const [row] = await db.update(schema.checklistTemplates).set({ name: data.name, items: data.items, updatedAt: new Date() }).where(eq(schema.checklistTemplates.id, t.id)).returning()
  return c.json(templateOut(row))
})

app.delete('/rest/api/2/checklist-template/:id', requireAuth, async (c) => {
  const t = await loadTemplate(c)
  if (t instanceof Response) return t
  await db.delete(schema.checklistTemplates).where(eq(schema.checklistTemplates.id, t.id))
  return c.json({})
})

export default app
