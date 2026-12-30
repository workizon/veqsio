/** Access rules shared by the enterprise modules, so each module does not invent its own. */
import type { Context, Next } from 'hono'
import { eq, sql, type SQL } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import type { ModuleUser } from '@veqsio/sdk'
import { db } from '../db'
import { isInternalUser } from '../middleware/permissions'
import { getBrowsableProjectIds } from '../services/browse'
import { archivedAmong } from '../projects/archive-guard'
import { coreServices } from './core-services'

/** Portal customers are signed in but not colleagues: a module for internal use answers them 404, as core does for its own internal lists. */
export async function internalOnly(c: Context, next: Next) {
  const user = c.get('user') as typeof schema.users.$inferSelect | null
  if (user && !(await isInternalUser(user)) && !(await coreServices.staffDeskIds(user.id)).length) return c.json({ errorMessages: ['Resource not found'] }, 404)
  await next()
}

/** Projects whose issues the user may be shown: the ones they can browse and those of the service desks they work on. */
export async function visibleProjectIds(user: ModuleUser): Promise<number[]> {
  const [row] = await db.select().from(schema.users).where(eq(schema.users.id, user.id)).limit(1)
  if (!row) return []
  const [browsable, desks, staff] = await Promise.all([
    getBrowsableProjectIds(row), db.select({ id: schema.serviceDesks.id, projectId: schema.serviceDesks.projectId }).from(schema.serviceDesks), coreServices.staffDeskIds(user.id),
  ])
  return [...new Set([...browsable, ...desks.filter((d) => staff.includes(d.id)).map((d) => d.projectId)])]
}

/** SQL condition `alias.project_id` is one of the projects the user may be shown (goes together with issueVisibleSql, which checks security levels). */
export async function inVisibleProject(user: ModuleUser, alias: 'i' | 'j'): Promise<SQL> {
  const ids = await visibleProjectIds(user)
  if (!ids.length) return sql`FALSE`
  return sql`${sql.raw(alias)}.project_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`
}

/** Archived projects are read-only for modules too. */
export async function projectsArchived(ids: number[]): Promise<boolean> {
  return archivedAmong([...new Set(ids)])
}
