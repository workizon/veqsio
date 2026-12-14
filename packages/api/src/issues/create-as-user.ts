/**
 * Creates an issue on behalf of a known user outside the REST route (commit messages, chat commands): the same permission
 * check, field rules, cache invalidation, realtime event and notifications as `POST /rest/api/2/issue`, without a session.
 * Returns a message instead of throwing for the expected refusals, so callers can answer in their own channel.
 */
import { and, asc, eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { checkProjectPermission } from '../middleware/permissions';
import { applyFieldRules, loadFieldRuleFacts } from './field-rules';
import { createIssue } from './service';
import { invalidateIssueCache } from '../middleware/cache';
import { publishIssue } from '../realtime/publish';
import { notifyIssueCreated } from '../services/notifications';

export type CreateAsUserResult = { ok: true; key: string; id: number } | { ok: false; reason: string };

/** The issue type a message-created issue gets: "Task" when the instance has one, otherwise the first one that is not a sub-task. */
export async function defaultIssueTypeId(): Promise<number | null> {
  const rows = await db.select().from(schema.issueTypes).where(eq(schema.issueTypes.isSubtask, false)).orderBy(asc(schema.issueTypes.id));
  return (rows.find((t) => t.name.toLowerCase() === 'task') ?? rows[0])?.id ?? null;
}

export async function createIssueAsUser(user: { id: number }, input: { projectId: number; summary: string; description?: string; issueTypeId?: number }): Promise<CreateAsUserResult> {
  const summary = input.summary.replace(/\s+/g, ' ').trim().slice(0, 255);
  if (summary.length < 3) return { ok: false, reason: 'The summary is too short' };
  if (!(await checkProjectPermission(user as never, input.projectId, 'CREATE_ISSUES'))) return { ok: false, reason: 'You may not create issues in this project' };
  const issueTypeId = input.issueTypeId ?? (await defaultIssueTypeId());
  if (!issueTypeId) return { ok: false, reason: 'The instance has no issue type to create from' };
  const data = { projectId: input.projectId, issueTypeId, summary, description: input.description } as Parameters<typeof createIssue>[0];
  const ruled = applyFieldRules(data.customFields, data.projectId, issueTypeId, await loadFieldRuleFacts(data.projectId, issueTypeId));
  if (ruled.missing.length) return { ok: false, reason: `Required field${ruled.missing.length === 1 ? '' : 's'} missing: ${ruled.missing.join(', ')}. Create the issue in Veqsio` };
  if (ruled.values.length) data.customFields = ruled.values as typeof data.customFields;
  const issue = await createIssue(data, user.id);
  await invalidateIssueCache();
  publishIssue('issue.created', issue, user.id);
  try { await notifyIssueCreated(issue); } catch (e) { console.error('[notification] Failed to send create notification:', e); }
  return { ok: true, key: issue.key, id: issue.id };
}

export async function activeUserByEmail(email: string) {
  const { sql } = await import('drizzle-orm');
  const [u] = await db.select().from(schema.users).where(and(sql`lower(${schema.users.email}) = ${email.toLowerCase()}`, eq(schema.users.active, true))).limit(1);
  return u ?? null;
}
