/**
 * Signed-in additions to Pages (mounted under the same prefix and feature switch as routes/pages.ts): resolving and
 * reopening comments, and publishing a page on the public pages.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { sessionMiddleware, requireAuth } from '../auth/middleware';
import type { AppContext } from '../auth/middleware';
import { requireInternalUser } from '../middleware/permissions';
import { idOf, loadPage } from './pages';
import { hasHiddenChain, projectPublishBlock } from '../pages/publish';

const app = new Hono<AppContext>();
const guard = [sessionMiddleware, requireInternalUser, requireAuth] as const;
const notFound = (what = 'Page') => ({ errorMessages: [`${what} not found`] });

const resolveBody = z.object({ resolved: z.boolean() }).strict();

/** Anyone who may comment may resolve a thread or open it again. */
app.post('/rest/api/2/pages/:id/comments/:commentId/resolve', ...guard, async (c) => {
  const user = c.get('user')!;
  const id = idOf(c.req.param('id'));
  const cid = idOf(c.req.param('commentId'));
  const page = id ? await loadPage(user, id) : null;
  const [comment] = page && cid ? await db.select().from(schema.pageComments).where(and(eq(schema.pageComments.id, cid), eq(schema.pageComments.pageId, page.row.id))).limit(1) : [];
  if (!page || !comment) return c.json(notFound('Comment'), 404);
  if (!page.canComment) return c.json({ errorMessages: ['Forbidden'] }, 403);
  if (comment.parentId) return c.json({ errorMessages: ['Only a top-level comment can be resolved'] }, 400);
  const parsed = resolveBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ errorMessages: ['resolved (boolean) is required'] }, 400);
  const resolvedAt = parsed.data.resolved ? comment.resolvedAt ?? new Date() : null;
  await db.update(schema.pageComments).set({ resolvedAt }).where(eq(schema.pageComments.id, comment.id));
  return c.json({ id: comment.id, resolvedAt });
});

const BLOCK_TEXT = {
  workspace: 'Only pages of a project can be published',
  instance: 'Public access is switched off for this instance',
  project: 'The project is not public',
  servicedesk: 'Pages of a service desk project cannot be published',
  hidden: 'This page or a page above it is archived or restricted',
} as const;

async function publication(page: NonNullable<Awaited<ReturnType<typeof loadPage>>>) {
  const block: keyof typeof BLOCK_TEXT | null = page.row.projectId === null ? 'workspace'
    : (await projectPublishBlock(page.row.projectId)) ?? ((await hasHiddenChain(page.row.id)) ? 'hidden' : null);
  const published = page.row.isPublic && block === null;
  return {
    published,
    canPublish: page.row.projectId !== null && (page.facts.isAdmin || page.facts.isProjectAdmin),
    block,
    url: published ? `/p/${page.projectKey}/pages/${page.row.id}` : null,
  };
}

app.get('/rest/api/2/pages/:id/public', ...guard, async (c) => {
  const id = idOf(c.req.param('id'));
  const page = id ? await loadPage(c.get('user')!, id) : null;
  if (!page) return c.json(notFound(), 404);
  return c.json(await publication(page));
});

const publishBody = z.object({ public: z.boolean() }).strict();

app.put('/rest/api/2/pages/:id/public', ...guard, async (c) => {
  const user = c.get('user')!;
  const id = idOf(c.req.param('id'));
  const page = id ? await loadPage(user, id) : null;
  if (!page) return c.json(notFound(), 404);
  const state = await publication(page);
  if (!state.canPublish) return c.json({ errorMessages: [state.block === 'workspace' ? BLOCK_TEXT.workspace : 'Only project administrators can publish pages'] }, state.block === 'workspace' ? 400 : 403);
  const parsed = publishBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ errorMessages: ['public (boolean) is required'] }, 400);
  // Withdrawing always works; publishing only when the page could be shown.
  if (parsed.data.public && state.block) return c.json({ errorMessages: [BLOCK_TEXT[state.block]] }, 400);
  await db.update(schema.pages).set({ isPublic: parsed.data.public }).where(eq(schema.pages.id, page.row.id));
  return c.json(await publication({ ...page, row: { ...page.row, isPublic: parsed.data.public } }));
});

export default app;
