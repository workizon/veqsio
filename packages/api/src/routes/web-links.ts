import { Hono } from 'hono';
import { and, asc, eq, sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { sessionMiddleware, requireAuth } from '../auth/middleware';
import type { AppContext } from '../auth/middleware';
import { requireIssueAccess } from '../middleware/permissions';
import { describeLink, parseWebUrl } from '../lib/link-preview';

/**
 * Web links on an issue: Confluence pages, Google documents, Figma files or any address. Read needs access to the
 * issue, adding and removing needs the Link issues permission. The card (product, kind, title) is worked out from the
 * address alone, the server never requests it (see lib/link-preview.ts).
 */
const app = new Hono<AppContext>();
app.use('/rest/api/2/issue/*/weblink*', sessionMiddleware);

const MAX_PER_ISSUE = 50;

type Row = typeof schema.issueWebLinks.$inferSelect;

function shape(r: Row) {
  const u = parseWebUrl(r.url);
  const d = u.ok ? describeLink(u.url) : null;
  return {
    id: r.id,
    url: r.url,
    title: r.title || d?.title || null,
    provider: d?.provider ?? 'generic',
    kind: d?.kind ?? 'web',
    product: d?.product ?? '',
    label: d?.label ?? 'Link',
    host: d?.host ?? '',
    createdAt: r.createdAt,
  };
}

async function issueOf(idOrKey: string) {
  const isNum = /^\d{1,9}$/.test(idOrKey);
  const [row] = await db.select({ id: schema.issues.id, projectId: schema.issues.projectId })
    .from(schema.issues).where(isNum ? eq(schema.issues.id, Number(idOrKey)) : eq(schema.issues.issueKey, idOrKey.toUpperCase())).limit(1);
  return row;
}

app.get('/rest/api/2/issue/:idOrKey/weblink', requireAuth, requireIssueAccess(), async (c) => {
  const issue = await issueOf(c.req.param('idOrKey'));
  if (!issue) return c.json({ errorMessages: ['Issue not found'] }, 404);
  const rows = await db.select().from(schema.issueWebLinks).where(eq(schema.issueWebLinks.issueId, issue.id)).orderBy(asc(schema.issueWebLinks.id));
  return c.json({ values: rows.map(shape) });
});

app.post('/rest/api/2/issue/:idOrKey/weblink', requireAuth, requireIssueAccess('LINK_ISSUES'), async (c) => {
  const issue = await issueOf(c.req.param('idOrKey'));
  if (!issue) return c.json({ errorMessages: ['Issue not found'] }, 404);
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ errorMessages: ['A JSON object with a url is required'] }, 400);
  const parsed = parseWebUrl((body as any).url);
  if (!parsed.ok) return c.json({ errorMessages: [parsed.error] }, 400);
  const rawTitle = (body as any).title;
  if (rawTitle != null && typeof rawTitle !== 'string') return c.json({ errorMessages: ['The title must be text'] }, 400);
  const title = typeof rawTitle === 'string' ? rawTitle.trim().replace(/\s+/g, ' ').slice(0, 255) || null : null;
  const url = parsed.url.toString();

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.issueWebLinks).where(eq(schema.issueWebLinks.issueId, issue.id));
  if (n >= MAX_PER_ISSUE) return c.json({ errorMessages: [`An issue can have at most ${MAX_PER_ISSUE} web links`] }, 400);
  const [dup] = await db.select({ id: schema.issueWebLinks.id }).from(schema.issueWebLinks)
    .where(and(eq(schema.issueWebLinks.issueId, issue.id), eq(schema.issueWebLinks.url, url))).limit(1);
  if (dup) return c.json({ errorMessages: ['This address is already linked to the issue'] }, 409);

  const [row] = await db.insert(schema.issueWebLinks).values({ issueId: issue.id, url, title, createdBy: c.get('user')!.id }).returning();
  return c.json(shape(row), 201);
});

app.delete('/rest/api/2/issue/:idOrKey/weblink/:linkId', requireAuth, requireIssueAccess('LINK_ISSUES'), async (c) => {
  const issue = await issueOf(c.req.param('idOrKey'));
  if (!issue) return c.json({ errorMessages: ['Issue not found'] }, 404);
  const linkId = Number(c.req.param('linkId'));
  if (!Number.isInteger(linkId) || linkId < 1) return c.json({ errorMessages: ['Link not found'] }, 404);
  const gone = await db.delete(schema.issueWebLinks).where(and(eq(schema.issueWebLinks.id, linkId), eq(schema.issueWebLinks.issueId, issue.id))).returning({ id: schema.issueWebLinks.id });
  if (!gone.length) return c.json({ errorMessages: ['Link not found'] }, 404);
  return c.json({});
});

export default app;
