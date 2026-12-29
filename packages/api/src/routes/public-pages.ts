/**
 * Anonymous, read-only access to published wiki pages. Its own queries, nothing reused from the signed-in handlers:
 * title, text, date and the published pages around it. No authors, comments, history, attachments or linked issues.
 * What may be shown is decided in pages/publish.ts. Answers are never cached, so unpublishing works at once.
 */
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { getInstanceSettings } from '../settings/instance';
import { bodyShowsImage, projectPublishBlock, publicBody, publicMentions, publishedPages } from '../pages/publish';
import { pageImageKey, parsePageImageName } from '../pages/images';
import { getSignedDownloadUrl } from '../storage/service';

const app = new Hono();
const notFound = (c: any) => c.json({ errorMessages: ['Not found'] }, 404);
const idOf = (v: string) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : null; };

/** The project when it may publish pages right now. */
async function openProject(where: ReturnType<typeof eq>) {
  const [p] = await db.select().from(schema.projects).where(where).limit(1);
  return p && !(await projectPublishBlock(p.id)) ? p : null;
}
const indexable = async (p: { publicIndexing: string }) => (await getInstanceSettings()).publicIndexing !== 'none' && p.publicIndexing !== 'none';
/** A parent that is not published is left out: its id and title stay private. */
const tree = (pages: Array<{ id: number; parentId: number | null; title: string; updatedAt: string }>) => {
  const ids = new Set(pages.map((p) => p.id));
  return pages.map((p) => ({ id: p.id, parentId: p.parentId !== null && ids.has(p.parentId) ? p.parentId : null, title: p.title, updated: p.updatedAt }));
};

app.get('/rest/public/projects/:key/pages', async (c) => {
  const p = await openProject(eq(schema.projects.projectKey, c.req.param('key').toUpperCase()));
  if (!p) return notFound(c);
  c.header('Cache-Control', 'no-store');
  return c.json({ project: { key: p.projectKey, name: p.name }, indexable: await indexable(p), pages: tree(await publishedPages(p.id, undefined, false)) });
});

app.get('/rest/public/projects/:key/pages/:id', async (c) => {
  const p = await openProject(eq(schema.projects.projectKey, c.req.param('key').toUpperCase()));
  const id = idOf(c.req.param('id'));
  if (!p || !id) return notFound(c);
  const [page] = await publishedPages(p.id, id);
  if (!page) return notFound(c);
  const all = await publishedPages(p.id, undefined, false);
  const list = tree(all);
  const byId = new Map(list.map((x) => [x.id, x]));
  const ancestors: Array<{ id: number; title: string }> = [];
  for (let cur = byId.get(id)!.parentId; cur !== null && byId.has(cur) && ancestors.length < 100; cur = byId.get(cur)!.parentId) ancestors.unshift({ id: cur, title: byId.get(cur)!.title });
  c.header('Cache-Control', 'no-store');
  return c.json({
    project: { key: p.projectKey, name: p.name }, indexable: await indexable(p),
    id: page.id, title: page.title, body: await publicMentions(publicBody(page.id, page.body)), updated: page.updatedAt,
    ancestors, children: list.filter((x) => x.parentId === id).map((x) => ({ id: x.id, title: x.title })),
  });
});

app.get('/rest/public/pages/:id/images/:name', async (c) => {
  const id = idOf(c.req.param('id'));
  const name = parsePageImageName(c.req.param('name'));
  if (!id || !name) return notFound(c);
  const [row] = await db.select({ projectId: schema.pages.projectId }).from(schema.pages).where(eq(schema.pages.id, id)).limit(1);
  if (!row?.projectId || (await projectPublishBlock(row.projectId))) return notFound(c);
  const [page] = await publishedPages(row.projectId, id);
  if (!page || !bodyShowsImage(id, page.body, name)) return notFound(c);
  c.header('Cache-Control', 'no-store');
  // a short-lived link: it keeps working for at most this long after the page is unpublished
  return c.redirect(await getSignedDownloadUrl(pageImageKey(id, name), 120));
});

export default app;
