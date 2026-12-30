/**
 * Optional JQL filter on SLA goals. Evaluated with the existing JQL engine against the issues table,
 * so a goal can use anything the engine can express (labels, components, assignee, status, ...).
 */
import { and, inArray } from 'drizzle-orm'
import { db } from '../db'
import * as schema from '@veqsio/db'
import { parseJQLSafe, type JQLContext } from '../jql'
import { loadJQLContext } from '../jql/context'

export const jqlContext = (): Promise<JQLContext> => loadJQLContext()

/** Returns an error message if the JQL cannot be parsed by the engine. */
export async function validateGoalJql(jql: string): Promise<string | null> {
  const parsed = parseJQLSafe(jql, await jqlContext())
  return parsed.success ? null : parsed.error
}

/** For each JQL string: the subset of `issueIds` it matches. Invalid JQL matches nothing. */
export async function evaluateGoalJql(jqls: string[], issueIds: number[]): Promise<Map<string, Set<number>>> {
  const out = new Map<string, Set<number>>()
  const distinct = [...new Set(jqls)]
  if (distinct.length === 0 || issueIds.length === 0) return out
  const ctx = await jqlContext()
  for (const jql of distinct) {
    const parsed = parseJQLSafe(jql, ctx)
    if (!parsed.success) { out.set(jql, new Set()); continue }
    try {
      const rows = await db.select({ id: schema.issues.id }).from(schema.issues)
        .where(and(inArray(schema.issues.id, issueIds), parsed.result.where))
      out.set(jql, new Set(rows.map((r) => r.id)))
    } catch (e) {
      console.error('[servicedesk] goal JQL evaluation failed', e)
      out.set(jql, new Set())
    }
  }
  return out
}
