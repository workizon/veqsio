import { and, asc, eq, isNull } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../db'
import { disabledFeatures, projectDisabledFeatures } from '../features'
import { normalizeCategory } from '../workflow/transition-meta'

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Feature switched off, for the whole instance or for this project. Data is kept either way. */
export async function featureOffFor(id: 'checklists' | 'diagrams', projectId: number, ex: Executor = db): Promise<boolean> {
  if ((await disabledFeatures()).has(id)) return true
  const [p] = await ex.select({ key: schema.projects.projectKey }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1)
  return !!p && (await projectDisabledFeatures(p.key)).has(id)
}

export class ChecklistBlockedError extends Error {}

/**
 * The reason why the issue may not move from one status to the other because of its checklist, or null.
 * Only entering a done-category status from a status that is not done is guarded. EVERY code path that changes the
 * status of an existing issue must ask this before writing (data imports are the only exception).
 */
export async function checklistBlocker(
  ex: Executor, issueId: number, fromStatusId: number, toStatusId: number, projectId: number,
): Promise<string | null> {
  if (fromStatusId === toStatusId) return null
  const open = await ex.select({ text: schema.issueChecklistItems.text }).from(schema.issueChecklistItems)
    .where(and(eq(schema.issueChecklistItems.issueId, issueId), eq(schema.issueChecklistItems.required, true), isNull(schema.issueChecklistItems.doneAt)))
    .orderBy(asc(schema.issueChecklistItems.position), asc(schema.issueChecklistItems.id))
  if (open.length === 0) return null
  const category = async (id: number) =>
    normalizeCategory((await ex.select({ c: schema.statuses.category }).from(schema.statuses).where(eq(schema.statuses.id, id)).limit(1))[0]?.c)
  if ((await category(toStatusId)) !== 'done' || (await category(fromStatusId)) === 'done') return null
  if (await featureOffFor('checklists', projectId, ex)) return null
  // the item texts stay out of the message: it travels into logs, automation results and bulk reports
  return `Required checklist items are not done (${open.length}). Complete them before moving the issue to a done status.`
}
