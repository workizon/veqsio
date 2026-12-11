/**
 * Access review campaigns with sign-off. Pure rules: what is put into a campaign, how a decision is validated, how a campaign
 * is summarised. The database work is in routes/access-reviews.ts.
 */
import { PERMISSION_INFO } from '../rbac/permission-info';
import type { ProjectReview, Via } from './permission-review';

export const DECISIONS = ['keep', 'revoke'] as const;
export type Decision = (typeof DECISIONS)[number];
export const isDecision = (v: unknown): v is Decision => (DECISIONS as readonly unknown[]).includes(v);

export const viaText = (v: Via): string =>
  v.type === 'role' ? `role ${v.name}${v.group ? ` (through group ${v.group})` : ''}` : v.type === 'group' ? `group ${v.name}` : v.type === 'lead' ? 'project lead' : 'direct';

export interface SnapshotItem { userId: number; username: string; displayName: string; active: boolean; permissions: Array<{ name: string; via: string[] }> }

/** The people of a project review who hold something, with a readable "how", ordered by username. */
export function snapshotItems(review: ProjectReview): SnapshotItem[] {
  return review.people
    .filter((p) => p.permissions.length > 0)
    .map((p) => ({ userId: p.id, username: p.username, displayName: p.displayName, active: p.active, permissions: p.permissions.map((x) => ({ name: PERMISSION_INFO[x.key]?.name ?? x.key, via: x.via.map(viaText) })) }))
    .sort((a, b) => a.username.localeCompare(b.username));
}

export interface Summary { total: number; pending: number; keep: number; revoke: number; complete: boolean; overdue: boolean }

export function summarize(items: ReadonlyArray<{ decision: string }>, dueDate: Date | null, status: string, now = new Date()): Summary {
  const c = (d: string) => items.filter((i) => i.decision === d).length;
  const pending = items.filter((i) => i.decision !== 'keep' && i.decision !== 'revoke').length;
  return { total: items.length, pending, keep: c('keep'), revoke: c('revoke'), complete: pending === 0, overdue: status === 'open' && !!dueDate && dueDate.getTime() < now.getTime() };
}
