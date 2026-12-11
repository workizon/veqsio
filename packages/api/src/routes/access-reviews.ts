/**
 * Access review campaigns with sign-off (administration > Access reviews).
 *   POST /rest/api/2/admin/access-reviews                    start a review of one project (snapshot of who holds access)
 *   GET  /rest/api/2/admin/access-reviews[?projectKey=]      campaigns the caller may see, with counts
 *   GET  /rest/api/2/admin/access-reviews/:id[?format=csv]   one campaign with every person and decision (CSV = the decision log)
 *   PUT  /rest/api/2/admin/access-reviews/:id/items/:itemId  keep or revoke one person, with a comment
 *   POST /rest/api/2/admin/access-reviews/:id/close          finish the campaign
 * Allowed for system administrators and for the administrators of the project. A decision is a record: nothing is revoked automatically.
 */
import { Hono } from 'hono';
import { and, desc, eq, inArray } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { requireAuth, type AppContext } from '../auth/middleware';
import { hasGlobalPermission } from '../rbac/service';
import { checkProjectPermission } from '../middleware/permissions';
import { toCsv } from '../audit/classify';
import { reviewProjects } from '../admin/permission-review';
import { isDecision, snapshotItems, summarize } from '../admin/access-review-campaign';
import { recordAudit } from '../audit/log';

const app = new Hono<AppContext>();
type User = typeof schema.users.$inferSelect;
const idOf = (v: string) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : null; };

async function mayRun(user: User, projectId: number): Promise<boolean> {
  return (await hasGlobalPermission(user.id, 'SYSTEM_ADMIN')) || (await checkProjectPermission(user, projectId, 'PROJECT_ADMIN'));
}

app.post('/rest/api/2/admin/access-reviews', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = (await c.req.json().catch(() => null)) as { projectKey?: unknown; title?: unknown; dueDate?: unknown } | null;
  const key = typeof body?.projectKey === 'string' ? body.projectKey.toUpperCase() : '';
  const [project] = key ? await db.select().from(schema.projects).where(eq(schema.projects.projectKey, key)).limit(1) : [];
  if (!project) return c.json({ errorMessages: ['Project not found'] }, 404);
  if (!(await mayRun(user, project.id))) return c.json({ errorMessages: ['Forbidden'] }, 403);
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 255) : '';
  if (!title) return c.json({ errorMessages: ['Give the review a title'] }, 400);
  const due = typeof body?.dueDate === 'string' && body.dueDate ? new Date(body.dueDate) : null;
  if (due && Number.isNaN(due.getTime())) return c.json({ errorMessages: ['Invalid date'] }, 400);
  const [review] = await reviewProjects(key);
  const items = review ? snapshotItems(review) : [];
  const created = await db.transaction(async (tx) => {
    const [r] = await tx.insert(schema.accessReviews).values({ projectId: project.id, title, dueDate: due, createdBy: user.id }).returning();
    if (items.length) await tx.insert(schema.accessReviewItems).values(items.map((i) => ({ reviewId: r.id, userId: i.userId, username: i.username, displayName: i.displayName, active: i.active, permissions: i.permissions })));
    return r;
  });
  await recordAudit({ actorId: user.id, actorName: user.username, action: 'access-review.start', targetType: 'project', target: key, details: { reviewId: created.id, people: items.length } });
  return c.json({ id: created.id, people: items.length }, 201);
});

app.get('/rest/api/2/admin/access-reviews', requireAuth, async (c) => {
  const user = c.get('user')!;
  const key = c.req.query('projectKey')?.toUpperCase();
  const rows = await db.select({ r: schema.accessReviews, key: schema.projects.projectKey, name: schema.projects.name })
    .from(schema.accessReviews).innerJoin(schema.projects, eq(schema.projects.id, schema.accessReviews.projectId))
    .where(key ? eq(schema.projects.projectKey, key) : undefined).orderBy(desc(schema.accessReviews.createdAt)).limit(200);
  const allowed: typeof rows = [];
  const isAdmin = await hasGlobalPermission(user.id, 'SYSTEM_ADMIN');
  for (const row of rows) if (isAdmin || (await checkProjectPermission(user, row.r.projectId, 'PROJECT_ADMIN'))) allowed.push(row);
  const items = allowed.length ? await db.select({ reviewId: schema.accessReviewItems.reviewId, decision: schema.accessReviewItems.decision }).from(schema.accessReviewItems).where(inArray(schema.accessReviewItems.reviewId, allowed.map((a) => a.r.id))) : [];
  return c.json({ reviews: allowed.map((a) => ({ id: a.r.id, title: a.r.title, project: { key: a.key, name: a.name }, status: a.r.status, dueDate: a.r.dueDate, createdAt: a.r.createdAt, closedAt: a.r.closedAt, summary: summarize(items.filter((i) => i.reviewId === a.r.id), a.r.dueDate, a.r.status) })) });
});

async function load(c: any) {
  const user = c.get('user') as User;
  const id = idOf(c.req.param('id'));
  const [row] = id ? await db.select({ r: schema.accessReviews, key: schema.projects.projectKey, name: schema.projects.name }).from(schema.accessReviews).innerJoin(schema.projects, eq(schema.projects.id, schema.accessReviews.projectId)).where(eq(schema.accessReviews.id, id)).limit(1) : [];
  if (!row) return { error: c.json({ errorMessages: ['Not found'] }, 404) };
  if (!(await mayRun(user, row.r.projectId))) return { error: c.json({ errorMessages: ['Not found'] }, 404) }; // a project the caller does not administer is not revealed
  return { user, row };
}

app.get('/rest/api/2/admin/access-reviews/:id', requireAuth, async (c) => {
  const l = await load(c); if ('error' in l) return l.error;
  const items = await db.select().from(schema.accessReviewItems).where(eq(schema.accessReviewItems.reviewId, l.row.r.id)).orderBy(schema.accessReviewItems.username);
  const deciders = items.map((i) => i.decidedBy).filter((x): x is number => x !== null);
  const names = deciders.length ? await db.select({ id: schema.users.id, name: schema.users.displayName }).from(schema.users).where(inArray(schema.users.id, deciders)) : [];
  if (c.req.query('format') === 'csv') {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="access-review-${l.row.key}-${l.row.r.id}.csv"`);
    return c.body(toCsv(['Project', 'Review', 'Username', 'Name', 'Account', 'Access', 'Decision', 'Comment', 'Decided by', 'Decided at'],
      items.map((i) => [l.row.key, l.row.r.title, i.username, i.displayName, i.active ? 'active' : 'deactivated', i.permissions.map((p) => `${p.name} (${p.via.join(', ')})`).join('; '), i.decision, i.comment ?? '', names.find((n) => n.id === i.decidedBy)?.name ?? '', i.decidedAt?.toISOString() ?? ''])));
  }
  return c.json({
    id: l.row.r.id, title: l.row.r.title, project: { key: l.row.key, name: l.row.name }, status: l.row.r.status, dueDate: l.row.r.dueDate, createdAt: l.row.r.createdAt, closedAt: l.row.r.closedAt,
    summary: summarize(items, l.row.r.dueDate, l.row.r.status),
    items: items.map((i) => ({ id: i.id, username: i.username, displayName: i.displayName, active: i.active, permissions: i.permissions, decision: i.decision, comment: i.comment, decidedBy: names.find((n) => n.id === i.decidedBy)?.name ?? null, decidedAt: i.decidedAt })),
  });
});

app.put('/rest/api/2/admin/access-reviews/:id/items/:itemId', requireAuth, async (c) => {
  const l = await load(c); if ('error' in l) return l.error;
  if (l.row.r.status !== 'open') return c.json({ errorMessages: ['This review is already closed'] }, 409);
  const itemId = idOf(c.req.param('itemId'));
  const body = (await c.req.json().catch(() => null)) as { decision?: unknown; comment?: unknown } | null;
  if (!isDecision(body?.decision)) return c.json({ errorMessages: ['Choose keep or revoke'] }, 400);
  const comment = typeof body?.comment === 'string' && body.comment.trim() ? body.comment.trim().slice(0, 2000) : null;
  const [item] = itemId ? await db.update(schema.accessReviewItems).set({ decision: body.decision, comment, decidedBy: l.user.id, decidedAt: new Date() })
    .where(and(eq(schema.accessReviewItems.id, itemId), eq(schema.accessReviewItems.reviewId, l.row.r.id))).returning() : [];
  if (!item) return c.json({ errorMessages: ['Not found'] }, 404);
  return c.json({ id: item.id, decision: item.decision });
});

app.post('/rest/api/2/admin/access-reviews/:id/close', requireAuth, async (c) => {
  const l = await load(c); if ('error' in l) return l.error;
  if (l.row.r.status !== 'open') return c.json({ errorMessages: ['This review is already closed'] }, 409);
  await db.update(schema.accessReviews).set({ status: 'closed', closedAt: new Date(), closedBy: l.user.id }).where(eq(schema.accessReviews.id, l.row.r.id));
  const items = await db.select({ decision: schema.accessReviewItems.decision }).from(schema.accessReviewItems).where(eq(schema.accessReviewItems.reviewId, l.row.r.id));
  const s = summarize(items, null, 'closed');
  await recordAudit({ actorId: l.user.id, actorName: l.user.username, action: 'access-review.close', targetType: 'project', target: l.row.key, details: { reviewId: l.row.r.id, keep: s.keep, revoke: s.revoke, pending: s.pending } });
  return c.json({ status: 'closed', summary: s });
});

export default app;
