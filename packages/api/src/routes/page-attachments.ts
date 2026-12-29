/**
 * Files attached to a page. Mounted after routes/pages.ts, whose session and internal-user middleware covers these paths
 * and whose `loadPage` is the single access check: whoever may view the page may list and download, whoever may edit it
 * may upload and delete. See pages/attachments.ts.
 */
import { Hono } from 'hono';
import { and, asc, count, eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { requireAuth, type AppContext } from '../auth/middleware';
import { idOf, loadPage } from './pages';
import { checkAttachmentPolicy, getInstanceSettings } from '../settings/instance';
import { invalidateStorageUsage } from '../cloud/limits';
import { deleteFile, getSignedDownloadUrl, uploadFile, validateFileSize } from '../storage/service';
import { storageConfig } from '../storage/config';
import { attachmentDisposition, checkPageFile, MAX_PAGE_ATTACHMENTS, pageFileScope } from '../pages/attachments';

const app = new Hono<AppContext>();
const BASE = '/rest/api/2/pages/:id/attachments';
const notFound = (what = 'Page') => ({ errorMessages: [`${what} not found`] });

const maxBytes = async () => Math.min(((await getInstanceSettings()).attachmentMaxMb as number) * 1024 * 1024, storageConfig.maxFileSize);

const present = (a: typeof schema.pageAttachments.$inferSelect, authorName: string | null) => ({
  id: a.id,
  filename: a.filename,
  size: a.size,
  mimeType: a.mimeType,
  createdAt: a.createdAt,
  author: a.uploadedBy ? { id: a.uploadedBy, displayName: authorName } : null,
  url: `/rest/api/2/pages/${a.pageId}/attachments/${a.id}`,
});

async function attachmentOf(pageId: number, id: number) {
  const [a] = await db.select().from(schema.pageAttachments)
    .where(and(eq(schema.pageAttachments.id, id), eq(schema.pageAttachments.pageId, pageId))).limit(1);
  return a;
}

app.get(BASE, requireAuth, async (c) => {
  const id = idOf(c.req.param('id'));
  const page = id ? await loadPage(c.get('user')!, id) : null;
  if (!page) return c.json(notFound(), 404);
  const rows = await db.select({ a: schema.pageAttachments, authorName: schema.users.displayName })
    .from(schema.pageAttachments)
    .leftJoin(schema.users, eq(schema.users.id, schema.pageAttachments.uploadedBy))
    .where(eq(schema.pageAttachments.pageId, page.row.id))
    .orderBy(asc(schema.pageAttachments.filename), asc(schema.pageAttachments.id));
  return c.json({ attachments: rows.map((r) => present(r.a, r.authorName)), maxBytes: await maxBytes() });
});

app.post(BASE, requireAuth, async (c) => {
  const user = c.get('user')!;
  const id = idOf(c.req.param('id'));
  const page = id ? await loadPage(user, id) : null;
  if (!page) return c.json(notFound(), 404);
  if (!page.canEdit || page.row.archivedAt) return c.json({ errorMessages: ['Forbidden'] }, 403);

  const max = await maxBytes();
  const tooLarge = () => c.json({ errorMessages: [`File too large (max ${Math.floor(max / 1048576)} MB)`] }, 413);
  // Refuse an oversized body before buffering it (the multipart envelope is small).
  const declared = Number(c.req.header('content-length'));
  if (Number.isFinite(declared) && declared > max + 64 * 1024) return tooLarge();

  const form = await c.req.formData().catch(() => null);
  const files = form?.getAll('file') ?? [];
  const file = files[0];
  if (files.length !== 1 || !(file instanceof File)) return c.json({ errorMessages: ['Exactly one file is required'] }, 400);
  if (file.size <= 0) return c.json({ errorMessages: ['File is empty'] }, 400);
  if (file.size > max || !validateFileSize(file.size)) return tooLarge();

  const bytes = Buffer.from(await file.arrayBuffer());
  const check = checkPageFile(file.name, bytes.subarray(0, 16));
  if (!check.ok) return c.json({ errorMessages: [check.error] }, 400);
  // instance rules: blocked extensions, project quota, limits of a cloud plan
  const refusal = await checkAttachmentPolicy(file.size, check.filename, page.row.projectId ?? undefined);
  if (refusal) return c.json({ errorMessages: [refusal] }, 400);
  const [{ n }] = await db.select({ n: count() }).from(schema.pageAttachments).where(eq(schema.pageAttachments.pageId, page.row.id));
  if (Number(n) >= MAX_PAGE_ATTACHMENTS) return c.json({ errorMessages: [`Too many attachments (max ${MAX_PAGE_ATTACHMENTS})`] }, 400);

  const stored = await uploadFile(pageFileScope(page.row.id), 'files', bytes, check.filename, check.mime);
  const [row] = await db.insert(schema.pageAttachments).values({
    pageId: page.row.id, filename: check.filename, mimeType: check.mime, size: bytes.length, storageKey: stored.storageKey, uploadedBy: user.id,
  }).returning();
  invalidateStorageUsage();
  return c.json(present(row, user.displayName), 201);
});

/** Streamed through the API, so the access check runs on every download and no link to the file exists to be passed on. */
app.get(`${BASE}/:attachmentId`, requireAuth, async (c) => {
  const id = idOf(c.req.param('id'));
  const attachmentId = idOf(c.req.param('attachmentId'));
  const page = id ? await loadPage(c.get('user')!, id) : null;
  const a = page && attachmentId ? await attachmentOf(page.row.id, attachmentId) : undefined;
  if (!a) return c.json(notFound('Attachment'), 404);

  let body: BodyInit;
  if (storageConfig.type === 'mock') {
    const f = Bun.file(`${process.env.MOCK_STORAGE_DIR || '/tmp/veqsio-attachments'}/${a.storageKey}`);
    if (!(await f.exists())) return c.json(notFound('Attachment'), 404);
    body = f;
  } else {
    const r = await fetch(await getSignedDownloadUrl(a.storageKey, 60));
    if (!r.ok || !r.body) return c.json(notFound('Attachment'), 404);
    body = r.body;
  }
  return new Response(body, {
    headers: {
      'Content-Type': a.mimeType,
      'Content-Length': String(a.size),
      'Content-Disposition': attachmentDisposition(a.filename),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    },
  });
});

app.delete(`${BASE}/:attachmentId`, requireAuth, async (c) => {
  const id = idOf(c.req.param('id'));
  const attachmentId = idOf(c.req.param('attachmentId'));
  const page = id ? await loadPage(c.get('user')!, id) : null;
  const a = page && attachmentId ? await attachmentOf(page.row.id, attachmentId) : undefined;
  if (!page || !a) return c.json(notFound('Attachment'), 404);
  if (!page.canEdit || page.row.archivedAt) return c.json({ errorMessages: ['Forbidden'] }, 403);
  await db.delete(schema.pageAttachments).where(eq(schema.pageAttachments.id, a.id));
  invalidateStorageUsage();
  // best effort: the row is gone, so a storage hiccup leaves an unreachable file, not a broken list
  try { await deleteFile(a.storageKey); } catch (e) { console.error('[pages] could not delete the stored file:', e); }
  return c.json({});
});

export default app;
