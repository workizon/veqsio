/**
 * Page templates saved by users (`page_templates`); the built-in ones live in the web app. A template without a project is
 * offered everywhere, a project template only in that project. Mounted BEFORE routes/pages.ts, so that
 * `/pages/templates` is not read as `/pages/:id`; it therefore brings its own session and internal-user middleware.
 *
 * Rights: see = workspace templates everyone, project templates with Browse projects (otherwise 404). Create = workspace
 * everyone, project with Edit issues. Change or delete = the creator (still allowed to create there), project
 * administrators and administrators.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { and, asc, count, eq, isNull, or } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { sessionMiddleware, requireAuth, type AppContext } from '../auth/middleware';
import { checkProjectPermission, requireInternalUser } from '../middleware/permissions';
import { isAdminUser } from '../services/browse';

type User = typeof schema.users.$inferSelect;
type Row = typeof schema.pageTemplates.$inferSelect;

const MAX_PER_SPACE = 200;
const app = new Hono<AppContext>();
const BASE = '/rest/api/2/pages/templates';
for (const path of [BASE, `${BASE}/*`]) app.use(path, sessionMiddleware, requireInternalUser);

const notFound = (what = 'Template') => ({ errorMessages: [`${what} not found`] });
const badRequest = (e: z.ZodError) => ({ errorMessages: e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`) });

async function rights(user: User, projectId: number | null) {
  const admin = await isAdminUser(user);
  if (projectId === null) return { see: true, create: true, manageAll: admin };
  if (admin) return { see: true, create: true, manageAll: true };
  if (!(await checkProjectPermission(user, projectId, 'BROWSE_PROJECTS'))) return { see: false, create: false, manageAll: false };
  return {
    see: true,
    create: await checkProjectPermission(user, projectId, 'EDIT_ISSUES'),
    manageAll: await checkProjectPermission(user, projectId, 'PROJECT_ADMIN'),
  };
}

async function projectOf(key: string) {
  const [p] = await db.select().from(schema.projects).where(eq(schema.projects.projectKey, key)).limit(1);
  return p;
}

const canManage = (user: User, r: Row, x: { create: boolean; manageAll: boolean }) => x.manageAll || (x.create && r.createdBy === user.id);
const present = (r: Row, projectKey: string | null, manage: boolean) => ({
  id: r.id, name: r.name, description: r.description, body: r.body, projectKey, canManage: manage, updatedAt: r.updatedAt,
});

/** Workspace templates, plus those of `?project=KEY`. */
app.get(BASE, requireAuth, async (c) => {
  const user = c.get('user')!;
  const key = c.req.query('project');
  const project = key ? await projectOf(key) : undefined;
  const ws = await rights(user, null);
  const pr = project ? await rights(user, project.id) : null;
  if (key && !pr?.see) return c.json(notFound('Project'), 404);
  const rows = await db.select().from(schema.pageTemplates)
    .where(project ? or(isNull(schema.pageTemplates.projectId), eq(schema.pageTemplates.projectId, project.id)) : isNull(schema.pageTemplates.projectId))
    .orderBy(asc(schema.pageTemplates.name), asc(schema.pageTemplates.id));
  return c.json({
    templates: rows.map((r) => present(r, r.projectId === null ? null : project!.projectKey, canManage(user, r, r.projectId === null ? ws : pr!))),
    canCreate: { workspace: ws.create, project: pr?.create ?? false },
  });
});

const fields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(255),
  body: z.string().max(200_000),
};
const createBody = z.object({ name: fields.name, description: fields.description.optional(), body: fields.body, projectKey: z.string().trim().min(1).max(50).nullable().optional() }).strict();
const updateBody = z.object({ name: fields.name.optional(), description: fields.description.optional(), body: fields.body.optional() }).strict();

app.post(BASE, requireAuth, async (c) => {
  const user = c.get('user')!;
  const parsed = createBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(badRequest(parsed.error), 400);
  const b = parsed.data;
  const project = b.projectKey ? await projectOf(b.projectKey) : undefined;
  if (b.projectKey && !project) return c.json(notFound('Project'), 404);
  const x = await rights(user, project?.id ?? null);
  if (!x.see) return c.json(notFound('Project'), 404);
  if (!x.create) return c.json({ errorMessages: ['Forbidden'] }, 403);
  const [{ n }] = await db.select({ n: count() }).from(schema.pageTemplates)
    .where(project ? eq(schema.pageTemplates.projectId, project.id) : isNull(schema.pageTemplates.projectId));
  if (Number(n) >= MAX_PER_SPACE) return c.json({ errorMessages: [`Too many templates (max ${MAX_PER_SPACE})`] }, 400);
  const [row] = await db.insert(schema.pageTemplates).values({
    projectId: project?.id ?? null, name: b.name, description: b.description ?? '', body: b.body, createdBy: user.id,
  }).returning();
  return c.json(present(row, project?.projectKey ?? null, true), 201);
});

/** The template and the caller's rights; null when it does not exist or belongs to a project they cannot browse. */
async function loadTemplate(user: User, raw: string) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return null;
  const [r] = await db.select({ row: schema.pageTemplates, projectKey: schema.projects.projectKey }).from(schema.pageTemplates)
    .leftJoin(schema.projects, eq(schema.projects.id, schema.pageTemplates.projectId))
    .where(eq(schema.pageTemplates.id, id)).limit(1);
  if (!r) return null;
  const x = await rights(user, r.row.projectId);
  return x.see ? { ...r, manage: canManage(user, r.row, x) } : null;
}

app.put(`${BASE}/:templateId`, requireAuth, async (c) => {
  const t = await loadTemplate(c.get('user')!, c.req.param('templateId'));
  if (!t) return c.json(notFound(), 404);
  if (!t.manage) return c.json({ errorMessages: ['Forbidden'] }, 403);
  const parsed = updateBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(badRequest(parsed.error), 400);
  const [row] = await db.update(schema.pageTemplates).set({ ...parsed.data, updatedAt: new Date() }).where(eq(schema.pageTemplates.id, t.row.id)).returning();
  return c.json(present(row, t.projectKey, true));
});

app.delete(`${BASE}/:templateId`, requireAuth, async (c) => {
  const t = await loadTemplate(c.get('user')!, c.req.param('templateId'));
  if (!t) return c.json(notFound(), 404);
  if (!t.manage) return c.json({ errorMessages: ['Forbidden'] }, 403);
  await db.delete(schema.pageTemplates).where(eq(schema.pageTemplates.id, t.row.id));
  return c.json({});
});

export default app;
