import { eq } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../db'
import { disabledFeatures, projectDisabledFeatures } from '../features'

/** Planning poker switched off, for the whole instance or for this project. Data is kept either way. */
export async function pokerOff(projectId: number): Promise<boolean> {
  if ((await disabledFeatures()).has('poker')) return true
  const [p] = await db.select({ key: schema.projects.projectKey }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1)
  return !!p && (await projectDisabledFeatures(p.key)).has('poker')
}
