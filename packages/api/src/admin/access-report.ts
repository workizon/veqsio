/**
 * More access-review reports, next to the per-project permission review (admin/permission-review.ts):
 *  - everything one person can reach (the reverse of the project view),
 *  - groups with their members,
 *  - accounts with no recorded activity,
 *  - pages with view/edit restrictions.
 * The builders are pure (no database); the loaders at the bottom read what they need.
 */
import { eq, inArray, max } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { reviewProjects, type ProjectReview, type Via } from './permission-review';
import { PERMISSION_INFO } from '../rbac/permission-info';

export interface UserAccess {
  user: { id: number; username: string; displayName: string; email: string; active: boolean };
  groups: string[];
  projects: Array<{ key: string; name: string; permissions: Array<{ key: string; name: string; via: Via[] }> }>;
  /** Permissions every signed-in user has anyway, per project (not listed under the person). */
  everyone: Array<{ key: string; permissions: string[] }>;
  pages: Array<{ id: number; title: string; kind: 'view' | 'edit'; via: string }>;
}

/** Pure: what one person holds, taken from the project reviews. */
export function buildUserAccess(reviews: readonly ProjectReview[], userId: number): Pick<UserAccess, 'projects' | 'everyone'> {
  const projects: UserAccess['projects'] = [];
  const everyone: UserAccess['everyone'] = [];
  for (const r of reviews) {
    const me = r.people.find((p) => p.id === userId);
    if (me && me.permissions.length) projects.push({ key: r.project.key, name: r.project.name, permissions: me.permissions.map((p) => ({ key: p.key, name: PERMISSION_INFO[p.key]?.name ?? p.key, via: p.via })) });
    const open = [...new Set([...r.anyone, ...r.loggedIn])].sort();
    if (open.length) everyone.push({ key: r.project.key, permissions: open.map((k) => PERMISSION_INFO[k]?.name ?? k) });
  }
  return { projects, everyone };
}

export interface InactiveRow { id: number; username: string; displayName: string; email: string; createdAt: string | null; lastActivity: string | null; daysIdle: number | null }

/** Pure: active accounts with no recorded activity for `days` days, or ever. Never-active accounts older than the window count; brand-new ones do not. */
export function classifyInactive(
  users: Array<{ id: number; username: string; displayName: string; email: string; active: boolean; createdAt: Date | null }>,
  lastActivity: ReadonlyMap<number, Date>,
  days: number,
  now = new Date(),
): InactiveRow[] {
  const cutoff = now.getTime() - days * 86_400_000;
  const rows: InactiveRow[] = [];
  for (const u of users) {
    if (!u.active) continue;
    const last = lastActivity.get(u.id) ?? null;
    const ref = last ?? u.createdAt;
    if (!ref || ref.getTime() > cutoff) continue;
    rows.push({ id: u.id, username: u.username, displayName: u.displayName, email: u.email, createdAt: u.createdAt?.toISOString() ?? null, lastActivity: last?.toISOString() ?? null, daysIdle: Math.floor((now.getTime() - ref.getTime()) / 86_400_000) });
  }
  return rows.sort((a, b) => (b.daysIdle ?? 0) - (a.daysIdle ?? 0) || a.username.localeCompare(b.username));
}

export interface GroupRow { id: number; name: string; members: Array<{ username: string; displayName: string; active: boolean }> }

export function buildGroupReport(
  groups: ReadonlyArray<{ id: number; name: string }>,
  members: ReadonlyArray<{ userId: number; groupId: number }>,
  users: ReadonlyArray<{ id: number; username: string; displayName: string; active: boolean }>,
): GroupRow[] {
  const byId = new Map(users.map((u) => [u.id, u]));
  return groups.map((g) => ({
    id: g.id, name: g.name,
    members: members.filter((m) => m.groupId === g.id).map((m) => byId.get(m.userId)).filter((u): u is NonNullable<typeof u> => !!u)
      .map((u) => ({ username: u.username, displayName: u.displayName, active: u.active })).sort((a, b) => a.username.localeCompare(b.username)),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

/* ------------------------------- loaders ------------------------------- */

export async function userAccess(userId: number): Promise<UserAccess | null> {
  const [u] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, email: schema.users.email, active: schema.users.active }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!u) return null;
  const groupRows = await db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.userGroups).innerJoin(schema.groups, eq(schema.groups.id, schema.userGroups.groupId)).where(eq(schema.userGroups.userId, userId));
  const reviews = await reviewProjects();
  const { projects, everyone } = buildUserAccess(reviews, userId);
  const groupIds = groupRows.map((g) => g.id);
  const restr = await db.select({ pageId: schema.pageRestrictions.pageId, kind: schema.pageRestrictions.kind, subjectType: schema.pageRestrictions.subjectType, subjectId: schema.pageRestrictions.subjectId, title: schema.pages.title })
    .from(schema.pageRestrictions).innerJoin(schema.pages, eq(schema.pages.id, schema.pageRestrictions.pageId));
  const pages = restr
    .filter((r) => (r.subjectType === 'user' && r.subjectId === userId) || (r.subjectType === 'group' && groupIds.includes(r.subjectId)))
    .map((r) => ({ id: r.pageId, title: r.title, kind: r.kind as 'view' | 'edit', via: r.subjectType === 'user' ? 'directly' : `group ${groupRows.find((g) => g.id === r.subjectId)?.name ?? r.subjectId}` }));
  return { user: { ...u, active: u.active !== false }, groups: groupRows.map((g) => g.name).sort(), projects, everyone, pages };
}

export async function groupReport(): Promise<GroupRow[]> {
  const [groups, members, users] = await Promise.all([
    db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups),
    db.select({ userId: schema.userGroups.userId, groupId: schema.userGroups.groupId }).from(schema.userGroups),
    db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, active: schema.users.active }).from(schema.users),
  ]);
  return buildGroupReport(groups, members, users.map((u) => ({ ...u, active: u.active !== false })));
}

export async function inactiveUsers(days: number): Promise<InactiveRow[]> {
  const [users, issueAct, commentAct] = await Promise.all([
    db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, email: schema.users.email, active: schema.users.active, createdAt: schema.users.createdAt }).from(schema.users),
    db.select({ id: schema.issues.reporterId, at: max(schema.issues.createdAt) }).from(schema.issues).groupBy(schema.issues.reporterId),
    db.select({ id: schema.comments.authorId, at: max(schema.comments.createdAt) }).from(schema.comments).groupBy(schema.comments.authorId),
  ]);
  const last = new Map<number, Date>();
  for (const r of [...issueAct, ...commentAct]) if (r.id !== null && r.at && (!last.has(r.id) || r.at > last.get(r.id)!)) last.set(r.id, r.at);
  return classifyInactive(users.map((u) => ({ ...u, active: u.active !== false })), last, days);
}

export interface RestrictedPageRow { id: number; title: string; scope: string; kind: 'view' | 'edit'; subjectType: 'user' | 'group'; subject: string; author: string | null }

export async function restrictedPages(): Promise<RestrictedPageRow[]> {
  const rows = await db.select({
    id: schema.pages.id, title: schema.pages.title, projectKey: schema.projects.projectKey, authorName: schema.users.displayName,
    kind: schema.pageRestrictions.kind, subjectType: schema.pageRestrictions.subjectType, subjectId: schema.pageRestrictions.subjectId,
  }).from(schema.pageRestrictions)
    .innerJoin(schema.pages, eq(schema.pages.id, schema.pageRestrictions.pageId))
    .leftJoin(schema.projects, eq(schema.projects.id, schema.pages.projectId))
    .leftJoin(schema.users, eq(schema.users.id, schema.pages.authorId));
  const userIds = rows.filter((r) => r.subjectType === 'user').map((r) => r.subjectId);
  const groupIds = rows.filter((r) => r.subjectType === 'group').map((r) => r.subjectId);
  const [us, gs] = await Promise.all([
    userIds.length ? db.select({ id: schema.users.id, name: schema.users.displayName }).from(schema.users).where(inArray(schema.users.id, userIds)) : [],
    groupIds.length ? db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups).where(inArray(schema.groups.id, groupIds)) : [],
  ]);
  const nm = new Map<string, string>([...us.map((u) => [`user:${u.id}`, u.name] as const), ...gs.map((g) => [`group:${g.id}`, g.name] as const)]);
  return rows.map((r) => ({ id: r.id, title: r.title, scope: r.projectKey ?? 'Workspace', kind: r.kind as 'view' | 'edit', subjectType: r.subjectType as 'user' | 'group', subject: nm.get(`${r.subjectType}:${r.subjectId}`) ?? `#${r.subjectId}`, author: r.authorName }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.kind.localeCompare(b.kind));
}
