import { sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { STATUS_GROUPS } from '../workflow/status-groups';
import { validateItems, normalizeItems, type ItemKind } from '../workflow/definition';
import type { ImportLookups, ImportPlan } from './workflow-bundle';

const CATEGORY_COLORS: Record<string, string> = Object.fromEntries(STATUS_GROUPS.map((g) => [g.id, g.color]));

export async function loadWorkflowLookups(): Promise<ImportLookups> {
  const [sts, roles, groups, resolutions, wfs] = await Promise.all([
    db.select({ id: schema.statuses.id, name: schema.statuses.name, category: schema.statuses.category }).from(schema.statuses),
    db.select({ id: schema.projectRoles.id, name: schema.projectRoles.name }).from(schema.projectRoles),
    db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups),
    db.select({ id: schema.resolutions.id, name: schema.resolutions.name }).from(schema.resolutions),
    db.select({ name: schema.workflows.name }).from(schema.workflows),
  ]);
  const byName = <T extends { name: string }>(rows: T[]) => new Map(rows.map((r) => [r.name.toLowerCase(), r]));
  return {
    statuses: new Map(sts.map((s) => [s.name.toLowerCase(), { id: s.id, name: s.name, category: String(s.category) }])),
    roles: new Map([...byName(roles)].map(([k, v]) => [k, v.id])),
    groups: new Map([...byName(groups)].map(([k, v]) => [k, v.id])),
    resolutions: new Map([...byName(resolutions)].map(([k, v]) => [k, v.id])),
    workflowNames: new Set(wfs.map((w) => w.name.toLowerCase())),
  };
}


/** Product-level validation of the converted items (ids filled in), on top of the bundle checks. */
export function checkConverted(plan: ImportPlan) {
  for (const t of plan.transitions) {
    for (const [kind, list] of [['condition', t.conditions], ['validator', t.validators], ['postFunction', t.postFunctions]] as [ItemKind, unknown[]][]) {
      for (const e of validateItems(kind, list)) plan.errors.push(`Transition "${t.name}": ${e.message}`);
    }
  }
}

/** Creates the planned workflow (and the statuses it needs) inside the caller's transaction. Throws NAME_TAKEN when the name was taken meanwhile. */
export async function createWorkflowFromPlan(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], plan: ImportPlan) {
  // Re-check the name inside the transaction so two imports cannot both take it.
  const dup = await tx.select({ id: schema.workflows.id }).from(schema.workflows).where(sql`lower(${schema.workflows.name}) = ${plan.workflowName.toLowerCase()}`).limit(1);
  if (dup.length) throw new Error('NAME_TAKEN');
  const [max] = await tx.select({ m: sql<number>`coalesce(max(${schema.statuses.sortOrder}), 0)::int` }).from(schema.statuses);
  let order = max?.m ?? 0;
  const ids = new Map<string, number>();
  for (const s of plan.statuses) {
    if (s.action === 'reuse') { ids.set(s.name.toLowerCase(), s.existingId!); continue; }
    const [row] = await tx.insert(schema.statuses).values({
      name: s.name, description: s.description ?? null, category: s.category as never,
      color: s.color ?? CATEGORY_COLORS[s.category], sortOrder: ++order, allowNewIssues: s.allowNewIssues ?? true,
    }).returning({ id: schema.statuses.id });
    ids.set(s.name.toLowerCase(), row.id);
  }
  const nodes: Record<string, { x: number; y: number }> = {};
  for (const [name, pos] of Object.entries(plan.layout)) nodes[String(ids.get(name.toLowerCase())!)] = pos;
  const [wf] = await tx.insert(schema.workflows).values({ name: plan.workflowName, description: plan.description, isDefault: false, designerLayout: { nodes } }).returning();
  await tx.insert(schema.workflowTransitions).values(plan.transitions.map((t) => ({
    workflowId: wf.id, name: t.name,
    fromStatusId: t.from === null ? null : ids.get(t.from.toLowerCase())!, toStatusId: ids.get(t.to.toLowerCase())!, screenId: null,
    conditions: normalizeItems(t.conditions), validators: normalizeItems(t.validators), postFunctions: normalizeItems(t.postFunctions),
  })));
  return wf;
}
