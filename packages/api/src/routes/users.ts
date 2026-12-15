import { EMAIL_LOCALES } from '../email-templates/i18n';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { sessionMiddleware, requireAuth } from '../auth/middleware';
import { register } from '../auth/service';
import * as schema from '@veqsio/db';
import { eq, like, count, or, ilike, asc, and } from 'drizzle-orm';
import { parseOrderBy, orderByClauses } from '../lib/order-by';
import type { AppContext } from '../auth/middleware';

import { db } from '../db';
import { isInternalUser as canReadUserDirectory } from '../middleware/permissions';
import { uploadFile, deleteFile } from '../storage/service';
import { sniff } from '../migration/rest/avatars';
import * as cache from '../services/cache';
import { hasGlobalPermission } from '../rbac/service';
import { inArray, isNotNull } from 'drizzle-orm';

const app = new Hono<AppContext>();
app.use('/rest/api/2/user*', sessionMiddleware);
app.use('/rest/api/2/group*', sessionMiddleware);
app.use('/rest/api/2/myself', sessionMiddleware);

// Administrators see each user's group names in the user list (to manage membership); nobody else does.
async function groupNamesByUser(userIds: number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!userIds.length) return out;
  const rows = await db.select({ userId: schema.userGroups.userId, name: schema.groups.name })
    .from(schema.userGroups)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.userGroups.groupId))
    .where(inArray(schema.userGroups.userId, userIds))
    .orderBy(asc(schema.groups.name));
  for (const r of rows) out.set(r.userId, [...(out.get(r.userId) ?? []), r.name]);
  return out;
}

app.get('/rest/api/2/user', requireAuth, async (c) => {
  const username = c.req.query('username');
  const directory = await canReadUserDirectory(c.get('user')!);
  if (!directory && username !== c.get('user')!.username) {
    if (username) return c.json({ errorMessages: ['User not found'] }, 404);
    return c.json({ startAt: 0, maxResults: 0, total: 0, isLast: true, values: [] });
  }
  if (username) {
    const users = await db.select().from(schema.users).where(eq(schema.users.username, username)).limit(1);
    if (users.length === 0) return c.json({ errorMessages: ['User not found'] }, 404);
    const u = users[0];
    const isAdmin = await hasGlobalPermission(c.get('user')!.id, 'ADMINISTER');
    const groupsOf = isAdmin ? await groupNamesByUser([u.id]) : null;
    return c.json({
      ...(groupsOf ? { groups: groupsOf.get(u.id) ?? [] } : {}),
      self: `/rest/api/2/user?username=${u.username}`,
      key: u.username,
      name: u.displayName,
      emailAddress: u.email,
      avatarUrls: u.avatarUrl ? { '48x48': u.avatarUrl } : {},
      active: u.active,
      timeZone: u.timezone,
      id: u.id,
      isAgent: u.username.startsWith('agent:'),
    });
  }

  const startAt = Math.max(0, Number(c.req.query('startAt') || '0'));
  const maxResults = Math.min(100, Math.max(1, Number(c.req.query('maxResults') || '50')));

  const q = (c.req.query('query') || '').trim().slice(0, 100);
  const pattern = q ? `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : null;
  const where = pattern ? or(ilike(schema.users.displayName, pattern), ilike(schema.users.username, pattern), ilike(schema.users.email, pattern)) : undefined;
  const allUsers = await db.select().from(schema.users).where(where).orderBy(...orderByClauses(
    parseOrderBy(c.req.query('orderBy'), ['name', 'username', 'email', 'status', 'created']),
    { name: schema.users.displayName, username: schema.users.username, email: schema.users.email, status: schema.users.active, created: schema.users.createdAt },
    [asc(schema.users.displayName), asc(schema.users.id)],
  )).limit(maxResults).offset(startAt);
  const totalResult = await db.select({ count: count() }).from(schema.users).where(where);
  const total = totalResult[0]?.count || 0;
  // Administrators see who has two-step sign-in on (to offer a reset); nobody else learns it.
  let mfaOn = new Set<number>();
  let groupsOf: Map<number, string[]> | null = null;
  if (allUsers.length && await hasGlobalPermission(c.get('user')!.id, 'ADMINISTER')) {
    groupsOf = await groupNamesByUser(allUsers.map((u) => u.id));
    const rows = await db.select({ id: schema.userMfa.userId }).from(schema.userMfa)
      .where(and(inArray(schema.userMfa.userId, allUsers.map((u) => u.id)), isNotNull(schema.userMfa.enabledAt)));
    mfaOn = new Set(rows.map((r) => r.id));
  }

  return c.json({
    startAt,
    maxResults,
    total,
    isLast: startAt + allUsers.length >= total,
    values: allUsers.map((u) => ({
      self: `/rest/api/2/user?username=${u.username}`,
      key: u.username,
      name: u.displayName,
      emailAddress: u.email,
      avatarUrls: u.avatarUrl ? { '48x48': u.avatarUrl } : {},
      active: u.active,
      timeZone: u.timezone,
      id: u.id,
      isAgent: u.username.startsWith('agent:'),
      ...(mfaOn.has(u.id) ? { mfaEnabled: true } : {}),
      ...(groupsOf ? { groups: groupsOf.get(u.id) ?? [] } : {}),
    })),
  });
});

app.get('/rest/api/2/user/search', requireAuth, async (c) => {
  if (!(await canReadUserDirectory(c.get('user')!))) return c.json([]);
  const query = c.req.query('query') || '';
  const users = await db
    .select()
    .from(schema.users)
    .where(
      or(
        like(schema.users.username, `%${query}%`),
        like(schema.users.email, `%${query}%`),
        like(schema.users.displayName, `%${query}%`)
      )
    )
    .limit(50);

  return c.json(
    users.map((u) => ({
      self: `/rest/api/2/user?username=${u.username}`,
      key: u.username,
      name: u.displayName,
      emailAddress: u.email,
      avatarUrls: u.avatarUrl ? { '48x48': u.avatarUrl } : {},
      active: u.active,
      timeZone: u.timezone,
      id: u.id,
      isAgent: u.username.startsWith('agent:'),
    }))
  );
});

app.get('/rest/api/2/myself', requireAuth, async (c) => {
  const u = c.get('user')!;
  return c.json({
    self: `/rest/api/2/user?username=${u.username}`,
    key: u.username,
    name: u.displayName,
    emailAddress: u.email,
    avatarUrls: u.avatarUrl ? { '48x48': u.avatarUrl } : {},
    active: u.active,
    timeZone: u.timezone,
    locale: u.locale ?? null,
    id: u.id,
  });
});

// Self-service profile edit: only the caller's own record, only harmless fields (no email/active/groups/password).
const updateMyselfSchema = z.object({
  displayName: z.string().trim().min(1).max(255).optional(),
  timeZone: z.string().trim().min(1).max(100).optional(),
  /** Interface language (the language of e-mails); null = follow the instance default. */
  locale: z.enum(EMAIL_LOCALES).nullable().optional(),
});

app.put('/rest/api/2/myself', requireAuth, zValidator('json', updateMyselfSchema, (r, c) => {
  if (!r.success) return c.json({ errorMessages: ['Invalid profile data: display name must be 1-255 characters'] }, 400);
}), async (c) => {
  const me = c.get('user')!;
  const body = c.req.valid('json');
  const updates: Record<string, unknown> = {};
  if (body.displayName !== undefined) updates.displayName = body.displayName;
  if (body.timeZone !== undefined) {
    try { new Intl.DateTimeFormat('en', { timeZone: body.timeZone }); } catch { return c.json({ errorMessages: ['Unknown time zone'] }, 400); }
    updates.timezone = body.timeZone;
  }
  if (body.locale !== undefined) updates.locale = body.locale;
  if (Object.keys(updates).length === 0) return c.json({ errorMessages: ['Nothing to update'] }, 400);
  updates.updatedAt = new Date();
  await db.update(schema.users).set(updates).where(eq(schema.users.id, me.id));
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, me.id)).limit(1);
  return c.json({
    self: `/rest/api/2/user?username=${u.username}`,
    key: u.username,
    name: u.displayName,
    emailAddress: u.email,
    avatarUrls: u.avatarUrl ? { '48x48': u.avatarUrl } : {},
    active: u.active,
    timeZone: u.timezone,
    locale: u.locale ?? null,
    id: u.id,
  });
});

// Own profile picture. Only the caller's own record; the bytes decide the type (no SVG, which can carry script), 2 MB at most.
const AVATAR_MAX = 2 * 1024 * 1024;
const AVATAR_PREFIX = /^attachments\/users\/avatars\//;

/** The storage key behind one of our own avatar links, or null for a link to somewhere else (an address an administrator typed in, a Jira import). */
function ownAvatarKey(url: string | null | undefined): string | null {
  if (!url) return null;
  const i = url.indexOf('attachments/users/avatars/');
  const key = i >= 0 ? url.slice(i).split(/[?#]/)[0] : null;
  return key && AVATAR_PREFIX.test(key) && !key.includes('..') ? key : null;
}

app.post('/rest/api/2/myself/avatar', requireAuth, async (c) => {
  const me = c.get('user')!;
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return c.json({ errorMessages: ['No file provided'] }, 400);
  if (file.size > AVATAR_MAX) return c.json({ errorMessages: ['The picture is too large (2 MB at most)'] }, 400);
  const mime = sniff(Buffer.from(await file.slice(0, 16).arrayBuffer()));
  if (!mime) return c.json({ errorMessages: ['Use a PNG, JPEG, GIF or WebP picture'] }, 400);
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[mime]!;
  const [before] = await db.select({ avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, me.id)).limit(1);
  const up = await uploadFile('users', 'avatars', Buffer.from(await file.arrayBuffer()), `avatar-${me.id}.${ext}`, mime);
  await db.update(schema.users).set({ avatarUrl: up.publicUrl, updatedAt: new Date() }).where(eq(schema.users.id, me.id));
  const old = ownAvatarKey(before?.avatarUrl);
  if (old) await deleteFile(old).catch(() => {});
  // Cached issue and search responses carry the picture; bumping `security` versions all of them at once.
  await cache.bumpGeneration('security').catch(() => {});
  return c.json({ avatarUrls: { '48x48': up.publicUrl } }, 201);
});

app.delete('/rest/api/2/myself/avatar', requireAuth, async (c) => {
  const me = c.get('user')!;
  const [before] = await db.select({ avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, me.id)).limit(1);
  await db.update(schema.users).set({ avatarUrl: null, updatedAt: new Date() }).where(eq(schema.users.id, me.id));
  const old = ownAvatarKey(before?.avatarUrl);
  if (old) await deleteFile(old).catch(() => {});
  await cache.bumpGeneration('security').catch(() => {});
  return c.json({ avatarUrls: {} });
});

export default app;
