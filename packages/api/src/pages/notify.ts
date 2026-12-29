/**
 * Watching pages and telling people about them: edits and comments go to the watchers, @mentions to the person named.
 * Only people who can view the page at that moment are told (internal user, Browse projects, view restrictions of the
 * page and of every page above it).
 *
 * The `onPage*` functions are called by the routes after a successful write. They never throw and the sending runs in
 * the background. Anything that writes page text outside routes/pages.ts should call onPageEdited too.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { checkProjectPermission, isInternalUser } from '../middleware/permissions';
import { isAdminUser } from '../services/browse';
import { recordInbox, type InboxKind } from '../services/inbox';
import { mentionedUsernames, sendPush } from '../services/push';
import type { PushKind } from '../services/push-preferences';
import { queueEmails } from '../services/email';
import { canViewInherited, type PageFacts, type RestrictionFacts } from './rules';

type User = typeof schema.users.$inferSelect;
type PageRow = typeof schema.pages.$inferSelect;
type CommentRow = typeof schema.pageComments.$inferSelect;
type PageRef = Pick<PageRow, 'id' | 'title'>;

/** Further saves (or repeated mentions) by the same person within this window do not notify the same recipient again. */
export const COLLAPSE_MINUTES = 10;

/* ------------------------------ who may see the page ------------------------------ */

export async function usersWhoCanViewPage(pageId: number, userIds: number[]): Promise<User[]> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return [];
  const chain = (await db.execute(sql`
    WITH RECURSIVE up AS (
      SELECT id, parent_id, author_id, project_id, 1 AS depth FROM pages WHERE id = ${pageId}
      UNION
      SELECT p.id, p.parent_id, p.author_id, p.project_id, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id WHERE up.depth < 100
    )
    SELECT id, author_id, project_id FROM up ORDER BY depth
  `)) as unknown as Array<{ id: number; author_id: number | null; project_id: number | null }>;
  if (!chain.length) return [];
  const [self, ...above] = chain;
  const [users, restrictions, memberships] = await Promise.all([
    db.select().from(schema.users).where(and(inArray(schema.users.id, ids), eq(schema.users.active, true))),
    db.select().from(schema.pageRestrictions).where(and(inArray(schema.pageRestrictions.pageId, chain.map((p) => p.id)), eq(schema.pageRestrictions.kind, 'view'))),
    db.select().from(schema.userGroups).where(inArray(schema.userGroups.userId, ids)),
  ]);
  // A view restriction also lets in the people listed for editing that page.
  const listedRows = restrictions.length
    ? await db.select().from(schema.pageRestrictions).where(inArray(schema.pageRestrictions.pageId, restrictions.map((r) => r.pageId)))
    : [];

  const out: User[] = [];
  for (const user of users) {
    const isAdmin = await isAdminUser(user);
    if (!isAdmin) {
      if (!(await isInternalUser(user))) continue;
      if (self.project_id !== null && !(await checkProjectPermission(user, self.project_id, 'BROWSE_PROJECTS'))) continue;
    }
    const groups = new Set(memberships.filter((m) => m.userId === user.id).map((m) => m.groupId));
    const factsOf = (id: number): RestrictionFacts => {
      const listed = listedRows.some((r) => r.pageId === id && ((r.subjectType === 'user' && r.subjectId === user.id) || (r.subjectType === 'group' && groups.has(r.subjectId))));
      return { hasView: restrictions.some((r) => r.pageId === id), hasEdit: false, listedView: listed, listedEdit: false };
    };
    const facts: PageFacts = { inProject: self.project_id !== null, isAuthor: self.author_id === user.id, isAdmin, isProjectAdmin: false, canEditInProject: false, locked: false };
    if (canViewInherited(facts, factsOf(self.id), above.map((a) => ({ isAuthor: a.author_id === user.id, r: factsOf(a.id) })))) out.push(user);
  }
  return out;
}

/* ------------------------------ watching ------------------------------ */

export async function watchPage(pageId: number, userId: number): Promise<void> {
  await db.insert(schema.pageWatchers).values({ pageId, userId }).onConflictDoNothing();
}

export async function unwatchPage(pageId: number, userId: number): Promise<void> {
  await db.delete(schema.pageWatchers).where(and(eq(schema.pageWatchers.pageId, pageId), eq(schema.pageWatchers.userId, userId)));
}

export async function watchState(pageId: number, userId: number): Promise<{ watching: boolean; count: number }> {
  const rows = await db.select({ userId: schema.pageWatchers.userId }).from(schema.pageWatchers).where(eq(schema.pageWatchers.pageId, pageId));
  return { watching: rows.some((r) => r.userId === userId), count: rows.length };
}

const watcherIds = async (pageId: number) =>
  (await db.select({ userId: schema.pageWatchers.userId }).from(schema.pageWatchers).where(eq(schema.pageWatchers.pageId, pageId))).map((r) => r.userId);

/* ------------------------------ sending ------------------------------ */

/** Usernames mentioned in a text. Markdown escapes (`@john\_doe`, as visual editors write them) are undone first. */
const mentions = (text: string) => mentionedUsernames(text.replace(/\\([._-])/g, '$1'));

async function userIdsByName(names: string[]): Promise<number[]> {
  if (!names.length) return [];
  const rows = await db.select({ id: schema.users.id }).from(schema.users).where(inArray(sql<string>`lower(${schema.users.username})`, names));
  return rows.map((r) => r.id);
}

/** Recipients who have no inbox entry of this kind with this link yet within the collapse window. */
async function notRecentlyTold(userIds: number[], kind: InboxKind, link: string): Promise<number[]> {
  if (!userIds.length) return [];
  const T = schema.inboxNotifications;
  const rows = await db.select({ userId: T.userId }).from(T).where(and(
    inArray(T.userId, userIds), eq(T.link, link), kind === 'mention' ? eq(T.kind, 'mention') : undefined,
    sql`${T.createdAt} > now() - make_interval(mins => ${COLLAPSE_MINUTES})`,
  ));
  const told = new Set(rows.map((r) => r.userId));
  return userIds.filter((id) => !told.has(id));
}

interface Message { kind: InboxKind; push: PushKind; title: string; body: string; link: string; tag: string }

async function deliver(recipients: User[], m: Message): Promise<void> {
  if (!recipients.length) return;
  const ids = recipients.map((u) => u.id);
  await recordInbox(ids, { kind: m.kind, title: m.title, body: m.body, link: m.link });
  await sendPush(ids, { title: m.title, body: m.body, url: m.link, tag: m.tag, kind: m.push });
  try {
    await queueEmails(recipients.map((u) => u.email).filter(Boolean), 'module-notice', {
      subject: m.title.slice(0, 200), heading: m.title, lines: [m.body.slice(0, 500)],
      url: `${process.env.WEB_URL || 'http://localhost:3001'}${m.link}`,
    });
  } catch (e) {
    console.error('[pages] mail failed:', e instanceof Error ? e.message : 'error');
  }
}

/** One page at a time, so that two saves in quick succession see each other's inbox entries. */
const queues = new Map<number, Promise<void>>();
function background(pageId: number, job: () => Promise<void>): void {
  const next = (queues.get(pageId) ?? Promise.resolve()).then(job)
    .catch((e) => console.error('[pages] notification failed:', e instanceof Error ? e.message : 'error'))
    .finally(() => { if (queues.get(pageId) === next) queues.delete(pageId); });
  queues.set(pageId, next);
}

/** Mentions go to whoever is named, watchers get the rest; nobody hears about their own action or gets both. */
async function announce(pageId: number, actor: User, named: string[], mention: Message, others: { ids: number[]; message: Message } | null) {
  const mentionIds = (await userIdsByName(named)).filter((id) => id !== actor.id);
  const mentioned = await usersWhoCanViewPage(pageId, mentionIds);
  const fresh = new Set(await notRecentlyTold(mentioned.map((u) => u.id), 'mention', mention.link));
  await deliver(mentioned.filter((u) => fresh.has(u.id)), mention);
  if (!others) return;
  const skip = new Set([actor.id, ...mentioned.map((u) => u.id)]);
  let ids = others.ids.filter((id) => !skip.has(id));
  // Only edits are collapsed: every comment is something new to read.
  if (others.message.kind === 'update') ids = await notRecentlyTold(ids, 'update', others.message.link);
  await deliver(await usersWhoCanViewPage(pageId, ids), others.message);
}

const clip = (s: string) => s.slice(0, 300);

export async function onPageCreated(page: Pick<PageRow, 'id' | 'title' | 'body'>, actor: User): Promise<void> {
  try { await watchPage(page.id, actor.id); } catch (e) { console.error('[pages] watch failed:', e instanceof Error ? e.message : 'error'); }
  const link = `/pages/${page.id}?by=${actor.id}`;
  background(page.id, () => announce(page.id, actor, mentions(page.body),
    { kind: 'mention', push: 'mention', title: `${actor.displayName} mentioned you on the page "${page.title}"`, body: page.title, link, tag: `page-mention-${page.id}` }, null));
}

/** `before` is the page as it was, `after` as saved. */
export async function onPageEdited(before: Pick<PageRow, 'body'>, after: PageRef & Pick<PageRow, 'body'>, actor: User): Promise<void> {
  const old = new Set(mentions(before.body));
  const added = mentions(after.body).filter((n) => !old.has(n));
  const link = `/pages/${after.id}?by=${actor.id}`;
  background(after.id, async () => announce(after.id, actor, added,
    { kind: 'mention', push: 'mention', title: `${actor.displayName} mentioned you on the page "${after.title}"`, body: after.title, link, tag: `page-mention-${after.id}` },
    { ids: await watcherIds(after.id), message: { kind: 'update', push: 'comment', title: `${actor.displayName} edited the page "${after.title}"`, body: after.title, link, tag: `page-edit-${after.id}` } }));
}

export async function onPageComment(page: PageRef, comment: Pick<CommentRow, 'id' | 'body'>, actor: User): Promise<void> {
  try { await watchPage(page.id, actor.id); } catch (e) { console.error('[pages] watch failed:', e instanceof Error ? e.message : 'error'); }
  const link = `/pages/${page.id}?comment=${comment.id}`;
  background(page.id, async () => announce(page.id, actor, mentions(comment.body),
    { kind: 'mention', push: 'mention', title: `${actor.displayName} mentioned you on the page "${page.title}"`, body: clip(comment.body), link, tag: `page-comment-${comment.id}` },
    { ids: await watcherIds(page.id), message: { kind: 'comment', push: 'comment', title: `${actor.displayName} commented on the page "${page.title}"`, body: clip(comment.body), link, tag: `page-comment-${comment.id}` } }));
}

/** An edited comment only notifies the people it newly mentions. */
export async function onPageCommentEdited(page: PageRef, before: Pick<CommentRow, 'id' | 'body'>, body: string, actor: User): Promise<void> {
  const old = new Set(mentions(before.body));
  const added = mentions(body).filter((n) => !old.has(n));
  if (!added.length) return;
  background(page.id, () => announce(page.id, actor, added,
    { kind: 'mention', push: 'mention', title: `${actor.displayName} mentioned you on the page "${page.title}"`, body: clip(body), link: `/pages/${page.id}?comment=${before.id}`, tag: `page-comment-${before.id}` }, null));
}
