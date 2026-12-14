import { createHash, randomBytes } from 'crypto';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { parseJQLSafe } from '../jql';
import { buildJQLContext } from '../routes/search';
import { getBrowsableProjectIds } from './browse';
import { getVisibleFilter } from './filter-access';
import { issueVisibleSql } from '../security/issue-security';
import { decryptSecret, encryptSecret } from '../auth/secrets';
import { runCalendarSources } from '../modules/hooks';
import { buildCalendar, type IcalEvent } from '../lib/ical';

/**
 * Personal calendar feed: an iCalendar (.ics) subscription with the due dates of a person's open issues and whatever
 * licensed modules add (Plans: absences). The URL carries a random token and needs no sign-in, because calendar apps
 * cannot sign in; anybody holding the URL can read the feed, so it is private to the person, can be shown again, and
 * can be revoked or replaced at any time. What the feed contains is computed as that person at every request, with
 * the same project permissions and issue security levels as the application.
 */

export const MAX_FEED_ISSUES = 2000;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const TOUCH_EVERY_MS = 10 * 60_000;

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export const looksLikeToken = (s: string) => TOKEN_RE.test(s);

const baseUrl = () => (process.env.BASE_URL || process.env.WEB_URL || 'http://localhost:3001').replace(/\/+$/, '');

/** The public subscription address. `filterId` limits the feed to a saved filter instead of "assigned to me". */
export function feedUrl(token: string, filterId?: number | null): string {
  const base = (process.env.PUBLIC_URL || baseUrl()).replace(/\/+$/, '');
  return `${base}/rest/api/2/calendar/feed/${token}.ics${filterId ? `?filter=${filterId}` : ''}`;
}

export async function getFeedInfo(userId: number): Promise<{ url: string; createdAt: Date; lastUsedAt: Date | null } | null> {
  const [row] = await db.select().from(schema.calendarFeeds).where(eq(schema.calendarFeeds.userId, userId)).limit(1);
  if (!row) return null;
  return { url: feedUrl(decryptSecret(row.tokenEnc)), createdAt: row.createdAt, lastUsedAt: row.lastUsedAt };
}

/** Creates the feed, or replaces its token (the old URL stops working at once). */
export async function createOrReplaceFeed(userId: number): Promise<{ url: string; createdAt: Date }> {
  const token = newToken();
  const values = { userId, tokenHash: hashToken(token), tokenEnc: encryptSecret(token), createdAt: new Date(), lastUsedAt: null };
  await db.insert(schema.calendarFeeds).values(values)
    .onConflictDoUpdate({ target: schema.calendarFeeds.userId, set: { tokenHash: values.tokenHash, tokenEnc: values.tokenEnc, createdAt: values.createdAt, lastUsedAt: null } });
  return { url: feedUrl(token), createdAt: values.createdAt };
}

export async function revokeFeed(userId: number): Promise<boolean> {
  const gone = await db.delete(schema.calendarFeeds).where(eq(schema.calendarFeeds.userId, userId)).returning({ id: schema.calendarFeeds.userId });
  return gone.length > 0;
}

/** The active user a token belongs to, or null (unknown token, revoked, or the account is disabled). */
export async function userForToken(token: string) {
  if (!looksLikeToken(token)) return null;
  const [row] = await db.select({ feed: schema.calendarFeeds, user: schema.users }).from(schema.calendarFeeds)
    .innerJoin(schema.users, eq(schema.users.id, schema.calendarFeeds.userId))
    .where(eq(schema.calendarFeeds.tokenHash, hashToken(token))).limit(1);
  if (!row || !row.user.active) return null;
  if (!row.feed.lastUsedAt || Date.now() - row.feed.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    await db.update(schema.calendarFeeds).set({ lastUsedAt: new Date() }).where(eq(schema.calendarFeeds.userId, row.feed.userId)).catch(() => {}); // at most once per 10 minutes
  }
  return row.user;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

export type FeedResult = { ok: true; ics: string } | { ok: false; error: string };

/** The .ics text for a person. `filterId`: open issues of that saved filter (which the person must be able to see) instead of their own. */
export type AbsenceScope = 'own' | 'all' | 'none';

export async function buildFeed(user: typeof schema.users.$inferSelect, opts: { filterId?: number | null; absences?: AbsenceScope; now?: Date } = {}): Promise<FeedResult> {
  const now = opts.now ?? new Date();
  const projectIds = await getBrowsableProjectIds(user);
  let name = 'Veqsio: my due dates';
  let scope = projectIds.length ? and(eq(schema.issues.assigneeId, user.id), inArray(schema.issues.projectId, projectIds)) : undefined;

  if (opts.filterId) {
    const access = await getVisibleFilter(user, opts.filterId);
    if (!access) return { ok: false, error: 'Filter not found' };
    const parsed = parseJQLSafe(access.filter.jql, await buildJQLContext(user));
    if (!parsed.success) return { ok: false, error: 'The filter could not be evaluated' };
    const { where } = parsed.result;
    name = `Veqsio: ${access.filter.name}`;
    scope = projectIds.length ? (where ? and(where, inArray(schema.issues.projectId, projectIds)) : inArray(schema.issues.projectId, projectIds)) : undefined;
  }

  const events: IcalEvent[] = [];
  if (scope) {
    const rows = await db.select({
      id: schema.issues.id, key: schema.issues.issueKey, summary: schema.issues.summary, due: schema.issues.dueDate,
      status: schema.statuses.name, priority: schema.priorities.name, project: schema.projects.projectKey,
    })
      .from(schema.issues)
      .innerJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId))
      .leftJoin(schema.priorities, eq(schema.priorities.id, schema.issues.priorityId))
      .innerJoin(schema.projects, eq(schema.projects.id, schema.issues.projectId))
      .where(and(scope, isNotNull(schema.issues.dueDate), isNull(schema.issues.resolutionId), issueVisibleSql(user.id)))
      .orderBy(asc(schema.issues.dueDate)).limit(MAX_FEED_ISSUES);
    for (const r of rows) {
      if (!r.due) continue;
      const url = `${baseUrl()}/issues/${r.key}`;
      events.push({
        uid: `issue-${r.id}-due@veqsio`,
        summary: `${r.key}: ${r.summary}`,
        start: day(r.due),
        description: [`Due date of ${r.key}`, `Status: ${r.status}`, r.priority ? `Priority: ${r.priority}` : '', url].filter(Boolean).join('\n'),
        url,
        categories: [r.project],
      });
    }
  }

  // Licensed modules add their own entries (Plans: absences). A day of margin either way keeps timezone edges in.
  const from = day(new Date(now.getTime() - 31 * 86_400_000));
  const to = day(new Date(now.getTime() + 366 * 86_400_000));
  const absences = opts.absences ?? 'own';
  if (absences !== 'none') events.push(...(await runCalendarSources({ userId: user.id, from, to, scope: absences })));

  return { ok: true, ics: buildCalendar({ name, events, now }) };
}
