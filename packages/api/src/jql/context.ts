/** The one place that loads the names JQL needs (statuses, people, groups, sprints, ...). Used by search, SLA goals and automation. */
import { and, eq } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../db'
import type { JQLContext } from './types'

const byName = (rows: Array<{ id: number; name: string }>) => Object.fromEntries(rows.map((r) => [r.name.toLowerCase(), r.id]))

export async function loadJQLContext(currentUserId?: number): Promise<JQLContext> {
  const [statuses, priorities, issueTypes, projects, users, resolutions, cfields, cfRefs, members, sprints] = await Promise.all([
    db.select({ id: schema.statuses.id, name: schema.statuses.name }).from(schema.statuses),
    db.select({ id: schema.priorities.id, name: schema.priorities.name }).from(schema.priorities),
    db.select({ id: schema.issueTypes.id, name: schema.issueTypes.name }).from(schema.issueTypes),
    db.select({ id: schema.projects.id, name: schema.projects.name, key: schema.projects.projectKey }).from(schema.projects),
    db.select({ id: schema.users.id, name: schema.users.username }).from(schema.users),
    db.select({ id: schema.resolutions.id, name: schema.resolutions.name }).from(schema.resolutions),
    db.select({ id: schema.customFields.id, name: schema.customFields.name }).from(schema.customFields),
    db.select({ externalId: schema.migrationExternalRefs.externalId, localId: schema.migrationExternalRefs.localId }).from(schema.migrationExternalRefs)
      .where(and(eq(schema.migrationExternalRefs.source, 'jira'), eq(schema.migrationExternalRefs.entityType, 'customfield'))),
    db.select({ name: schema.groups.name, userId: schema.userGroups.userId }).from(schema.userGroups).innerJoin(schema.groups, eq(schema.groups.id, schema.userGroups.groupId)),
    db.select({ id: schema.sprints.id, state: schema.sprints.state }).from(schema.sprints),
  ])
  const groupMembers: Record<string, number[]> = {}
  for (const m of members) (groupMembers[m.name.toLowerCase()] ??= []).push(m.userId)
  return {
    currentUserId,
    statusNames: byName(statuses),
    priorityNames: byName(priorities),
    issueTypeNames: byName(issueTypes),
    projectKeys: byName(projects.map((p) => ({ id: p.id, name: p.key }))),
    projectNames: byName(projects),
    userNames: byName(users),
    resolutionNames: byName(resolutions),
    customFieldNames: byName(cfields),
    customFieldJiraIds: Object.fromEntries(cfRefs.map((r) => [Number(r.externalId.replace('customfield_', '')), r.localId])),
    groupMembers,
    openSprintIds: sprints.filter((s) => s.state === 'active').map((s) => s.id),
    closedSprintIds: sprints.filter((s) => s.state === 'closed').map((s) => s.id),
  }
}
