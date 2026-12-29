import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { eq, sql, inArray } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { requireAuth, type AppContext } from '../auth/middleware';
import { requireGlobalPermission } from '../rbac/middleware';
import { logWorkflowChange } from '../workflow/governance';
import { workflowStatusIds } from '../workflow/definition';
import { loadWorkflowLookups, checkConverted, createWorkflowFromPlan } from '../templates/workflow-apply';
import { loadCatalog, loadCatalogBundle, CatalogError, catalogUrl } from '../templates/catalog';
import { validateAutomationBundle, planAutomationImport, type AutomationBundle, type AutomationLookups } from '../templates/automation-bundle';
import { validateListBundle, planListImport, type ListBundle, type ListKind } from '../templates/list-bundles';
import { MAX_BUNDLE_BYTES, validateWorkflowBundle, planWorkflowImport, missingRolesAndGroups, buildWorkflowBundle, type WorkflowBundle, type ImportLookups, type ImportPlan } from '../templates/workflow-bundle';

/**
 * Template import (SYSTEM_ADMIN only).
 *
 *   GET  /rest/api/2/admin/templates/catalog
 *   POST /rest/api/2/admin/templates/workflow/import   {bundle | catalogId, dryRun?, dropMissing?}
 *   POST /rest/api/2/admin/templates/automation/import {bundle | catalogId, dryRun?, dropMissing?, projectKey?}  (rules arrive disabled)
 *
 *   POST /rest/api/2/admin/templates/canned-responses/import {bundle | catalogId, dryRun?, projectKey}  (service desk of that project)
 *   POST /rest/api/2/admin/templates/filters/import          {bundle | catalogId, dryRun?}               (private filters of the caller)
 *
 * dryRun (default true) returns the plan and changes nothing; dryRun=false applies it in one transaction.
 * Format: the veqsio-marketplace repository, docs/FORMAT.md.
 */
const app = new Hono<AppContext>();
const guard = [requireAuth, requireGlobalPermission('SYSTEM_ADMIN')] as const;

app.get('/rest/api/2/admin/templates/catalog', ...guard, async (c) => {
  try { return c.json({ ...(await loadCatalog()), configuredUrl: catalogUrl() }); }
  catch (e) { if (e instanceof CatalogError) return c.json({ errorMessages: [e.message], configuredUrl: catalogUrl() }, 502); throw e; }
});

app.post('/rest/api/2/admin/templates/workflow/import', ...guard, zValidator('json', z.object({
  bundle: z.unknown().optional(),
  /** Import a listing of the catalog instead of an uploaded bundle. */
  catalogId: z.string().max(80).optional(),
  dryRun: z.boolean().optional(),
  dropMissing: z.boolean().optional(),
  /** Create the project roles and groups the bundle names and this instance lacks (empty: nobody is in them yet). */
  createMissing: z.boolean().optional(),
}), (r, c) => { if (!r.success) return c.json({ errorMessages: r.error.issues.map((i) => i.message) }, 400); }), async (c) => {
  const input = c.req.valid('json');
  let raw: unknown = input.bundle;
  if (input.catalogId !== undefined) {
    if (input.bundle !== undefined) return c.json({ errorMessages: ['Send either a bundle or a catalogId, not both'] }, 400);
    try { raw = (await loadCatalogBundle(input.catalogId)).bundle; }
    catch (e) { if (e instanceof CatalogError) return c.json({ errorMessages: [e.message] }, 502); throw e; }
  } else if (raw === undefined) return c.json({ errorMessages: ['A bundle or a catalogId is required'] }, 400);
  if (JSON.stringify(raw ?? null).length > MAX_BUNDLE_BYTES) return c.json({ errorMessages: ['The bundle is larger than 256 KB'] }, 413);
  const problems = validateWorkflowBundle(raw);
  if (problems.length) return c.json({ errorMessages: problems }, 400);
  const bundle = raw as WorkflowBundle;

  const lookups = await loadWorkflowLookups();
  const missing = input.createMissing ? missingRolesAndGroups(bundle, lookups) : { roles: [], groups: [] };
  // stand-in ids, so that the preview shows the workflow as it will be; the real ones exist only after the import
  missing.roles.forEach((n, i) => lookups.roles.set(n.toLowerCase(), 2_000_000_000 + i));
  missing.groups.forEach((n, i) => lookups.groups.set(n.toLowerCase(), 2_000_000_000 + i));
  let plan = planWorkflowImport(bundle, lookups, { dropMissing: input.dropMissing });
  checkConverted(plan);
  const willCreate = [
    ...missing.roles.map((n) => `Project role "${n}" will be created. Nobody has it yet: add people in the projects that use this workflow`),
    ...missing.groups.map((n) => `Group "${n}" will be created. It has no members yet: add people before the workflow is used`),
  ];
  const preview = {
    template: { id: bundle.id, name: bundle.name, version: bundle.version, author: bundle.author.name, license: bundle.license },
    workflowName: plan.workflowName,
    statuses: plan.statuses.map((s) => ({ name: s.name, action: s.action, category: s.category })),
    transitions: plan.transitions.map((t) => ({ name: t.name, from: t.from, to: t.to, conditions: t.conditions.length, validators: t.validators.length, postFunctions: t.postFunctions.length })),
    errors: plan.errors,
    warnings: [...willCreate, ...plan.warnings],
  };
  if (input.dryRun !== false) return c.json({ dryRun: true, ...preview });
  if (plan.errors.length) return c.json({ errorMessages: plan.errors }, 409);

  // one transaction: when the workflow cannot be created, no role or group is left behind
  const created = await db.transaction(async (tx) => {
    for (const name of missing.roles) {
      const [row] = await tx.insert(schema.projectRoles).values({ name }).returning();
      lookups.roles.set(name.toLowerCase(), row!.id);
    }
    for (const name of missing.groups) {
      const [row] = await tx.insert(schema.groups).values({ name }).returning();
      lookups.groups.set(name.toLowerCase(), row!.id);
    }
    if (missing.roles.length || missing.groups.length) {
      plan = planWorkflowImport(bundle, lookups, { dropMissing: input.dropMissing });
      checkConverted(plan);
    }
    return createWorkflowFromPlan(tx, plan);
  }).catch((e: Error) => e);
  if (created instanceof Error) {
    if (created.message === 'NAME_TAKEN') return c.json({ errorMessages: [`A workflow named "${plan.workflowName}" already exists. Run the preview again`] }, 409);
    throw created;
  }
  await logWorkflowChange(created.id, c.get('user')?.id, {
    targetType: 'workflow', action: 'created',
    summary: `Workflow imported from template "${bundle.name}" ${bundle.version} by ${bundle.author.name}`,
    details: { templateId: bundle.id, templateVersion: bundle.version, license: bundle.license },
  });
  // the notes of the preview speak of the future; after the import they say what happened
  const done = [
    ...missing.roles.map((n) => `Project role "${n}" was created. Nobody has it yet: add people in the projects that use this workflow`),
    ...missing.groups.map((n) => `Group "${n}" was created. It has no members yet: add people before the workflow is used`),
  ];
  return c.json({ dryRun: false, id: created.id, ...preview, warnings: [...done, ...plan.warnings] }, 201);
});

async function loadAutomationLookups(projectId: number | null): Promise<AutomationLookups> {
  const [types, prios, sts, resos, rules] = await Promise.all([
    db.select({ id: schema.issueTypes.id, name: schema.issueTypes.name }).from(schema.issueTypes),
    db.select({ id: schema.priorities.id, name: schema.priorities.name }).from(schema.priorities),
    db.select({ id: schema.statuses.id, name: schema.statuses.name }).from(schema.statuses),
    db.select({ id: schema.resolutions.id, name: schema.resolutions.name }).from(schema.resolutions),
    db.select({ name: schema.automationRules.name }).from(schema.automationRules).where(projectId === null ? sql`${schema.automationRules.projectId} is null` : eq(schema.automationRules.projectId, projectId)),
  ]);
  const m = (rows: { id: number; name: string }[]) => new Map(rows.map((r) => [r.name.toLowerCase(), r.id]));
  return { issueTypes: m(types), priorities: m(prios), statuses: m(sts), resolutions: m(resos), ruleNames: new Set(rules.map((r) => r.name.toLowerCase())) };
}

app.post('/rest/api/2/admin/templates/automation/import', ...guard, zValidator('json', z.object({
  bundle: z.unknown().optional(),
  catalogId: z.string().max(80).optional(),
  dryRun: z.boolean().optional(),
  dropMissing: z.boolean().optional(),
  /** Scope the rules to one project; without it they are global rules. */
  projectKey: z.string().max(50).optional(),
}), (r, c) => { if (!r.success) return c.json({ errorMessages: r.error.issues.map((i) => i.message) }, 400); }), async (c) => {
  const input = c.req.valid('json');
  let raw: unknown = input.bundle;
  if (input.catalogId !== undefined) {
    if (input.bundle !== undefined) return c.json({ errorMessages: ['Send either a bundle or a catalogId, not both'] }, 400);
    try { raw = (await loadCatalogBundle(input.catalogId)).bundle; }
    catch (e) { if (e instanceof CatalogError) return c.json({ errorMessages: [e.message] }, 502); throw e; }
  } else if (raw === undefined) return c.json({ errorMessages: ['A bundle or a catalogId is required'] }, 400);
  if (JSON.stringify(raw ?? null).length > MAX_BUNDLE_BYTES) return c.json({ errorMessages: ['The bundle is larger than 256 KB'] }, 413);
  const problems = validateAutomationBundle(raw);
  if (problems.length) return c.json({ errorMessages: problems }, 400);
  const bundle = raw as AutomationBundle;

  let projectId: number | null = null;
  if (input.projectKey) {
    const [p] = await db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.projectKey, input.projectKey)).limit(1);
    if (!p) return c.json({ errorMessages: [`Project ${input.projectKey} does not exist`] }, 404);
    projectId = p.id;
  }
  const plan = planAutomationImport(bundle, await loadAutomationLookups(projectId), { dropMissing: input.dropMissing });
  const preview = {
    template: { id: bundle.id, name: bundle.name, version: bundle.version, author: bundle.author.name, license: bundle.license },
    scope: input.projectKey ?? null,
    rules: plan.rules.map((r) => ({ name: r.name, description: r.description, triggers: r.triggers.map((t) => t.triggerType), conditions: r.conditions.length, actions: r.actions.length })),
    errors: plan.errors,
    warnings: plan.warnings,
  };
  if (input.dryRun !== false) return c.json({ dryRun: true, ...preview });
  if (plan.errors.length) return c.json({ errorMessages: plan.errors }, 409);

  const user = c.get('user')!;
  const ids = await db.transaction(async (tx) => {
    const out: number[] = [];
    for (const r of plan.rules) {
      // Imported rules never start running by themselves: an administrator reads them and switches them on.
      const [rule] = await tx.insert(schema.automationRules).values({ name: r.name, description: r.description, projectId, isEnabled: false, createdBy: user.id }).returning({ id: schema.automationRules.id });
      await tx.insert(schema.automationTriggers).values(r.triggers.map((t) => ({ ruleId: rule.id, triggerType: t.triggerType, config: t.config })));
      if (r.conditions.length) await tx.insert(schema.automationConditions).values(r.conditions.map((cond, i) => ({ ruleId: rule.id, conditionType: cond.conditionType, operator: 'AND', config: cond.config, position: i })));
      await tx.insert(schema.automationActions).values(r.actions.map((a, i) => ({ ruleId: rule.id, actionType: a.actionType, config: a.config, position: i })));
      out.push(rule.id);
    }
    return out;
  });
  return c.json({ dryRun: false, ids, ...preview }, 201);
});

const listImportBody = z.object({
  bundle: z.unknown().optional(),
  catalogId: z.string().max(80).optional(),
  dryRun: z.boolean().optional(),
  projectKey: z.string().max(50).optional(),
}, );

function listImportRoute(kind: ListKind) {
  app.post(`/rest/api/2/admin/templates/${kind}/import`, ...guard, zValidator('json', listImportBody, (r, c) => { if (!r.success) return c.json({ errorMessages: r.error.issues.map((i) => i.message) }, 400); }), async (c) => {
    const input = c.req.valid('json');
    let raw: unknown = input.bundle;
    if (input.catalogId !== undefined) {
      if (input.bundle !== undefined) return c.json({ errorMessages: ['Send either a bundle or a catalogId, not both'] }, 400);
      try { raw = (await loadCatalogBundle(input.catalogId)).bundle; }
      catch (e) { if (e instanceof CatalogError) return c.json({ errorMessages: [e.message] }, 502); throw e; }
    } else if (raw === undefined) return c.json({ errorMessages: ['A bundle or a catalogId is required'] }, 400);
    if (JSON.stringify(raw ?? null).length > MAX_BUNDLE_BYTES) return c.json({ errorMessages: ['The bundle is larger than 256 KB'] }, 413);
    const problems = validateListBundle(kind, raw);
    if (problems.length) return c.json({ errorMessages: problems }, 400);
    const bundle = raw as ListBundle;
    const user = c.get('user')!;

    let deskId: number | null = null;
    if (kind === 'canned-responses') {
      if (!input.projectKey) return c.json({ errorMessages: ['projectKey is required: canned responses belong to one service desk'] }, 400);
      const [d] = await db.select({ id: schema.serviceDesks.id }).from(schema.serviceDesks)
        .innerJoin(schema.projects, eq(schema.projects.id, schema.serviceDesks.projectId))
        .where(eq(schema.projects.projectKey, input.projectKey)).limit(1);
      if (!d) return c.json({ errorMessages: [`Project ${input.projectKey} has no service desk`] }, 404);
      deskId = d.id;
    }
    const existing = kind === 'canned-responses'
      ? await db.select({ n: schema.sdCannedResponses.title }).from(schema.sdCannedResponses).where(eq(schema.sdCannedResponses.serviceDeskId, deskId!))
      : await db.select({ n: schema.filters.name }).from(schema.filters).where(eq(schema.filters.authorId, user.id));
    const plan = planListImport(bundle, new Set(existing.map((r) => r.n.toLowerCase())));
    const preview = {
      template: { id: bundle.id, name: bundle.name, version: bundle.version, author: bundle.author.name, license: bundle.license },
      scope: input.projectKey ?? null,
      items: plan.items.map((i) => ({ name: i.name, text: i.text })),
      errors: plan.errors,
      warnings: plan.warnings,
    };
    if (input.dryRun !== false) return c.json({ dryRun: true, ...preview });
    if (plan.errors.length) return c.json({ errorMessages: plan.errors }, 409);
    const ids = await db.transaction(async (tx) => {
      if (kind === 'canned-responses') {
        const [{ m }] = await tx.select({ m: sql<number>`coalesce(max(${schema.sdCannedResponses.sortOrder}), 0)::int` }).from(schema.sdCannedResponses).where(eq(schema.sdCannedResponses.serviceDeskId, deskId!));
        const rows = await tx.insert(schema.sdCannedResponses).values(plan.items.map((i, n) => ({ serviceDeskId: deskId!, title: i.name, body: i.text, sortOrder: m + n + 1, createdBy: user.id }))).returning({ id: schema.sdCannedResponses.id });
        return rows.map((r) => r.id);
      }
      const rows = await tx.insert(schema.filters).values(plan.items.map((i) => ({ name: i.name, jql: i.text, authorId: user.id, favourite: false, shares: [] }))).returning({ id: schema.filters.id });
      return rows.map((r) => r.id);
    });
    return c.json({ dryRun: false, ids, ...preview }, 201);
  });
}
listImportRoute('canned-responses');
listImportRoute('filters');

app.post('/rest/api/2/admin/templates/workflow/:id/export', ...guard, zValidator('json', z.object({
  author: z.string().trim().min(1).max(100),
  license: z.string().trim().min(1).max(40),
  description: z.string().trim().max(1000).optional(),
}), (r, c) => { if (!r.success) return c.json({ errorMessages: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }, 400); }), async (c) => {
  const id = /^\d+$/.test(c.req.param('id')) && Number(c.req.param('id')) < 2_147_483_647 ? Number(c.req.param('id')) : null;
  if (id === null) return c.json({ errorMessages: ['Invalid workflow id'] }, 400);
  const [wf] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, id)).limit(1);
  if (!wf) return c.json({ errorMessages: ['Workflow not found'] }, 404);
  const list = (v: unknown): unknown[] => { if (Array.isArray(v)) return v; if (typeof v === 'string') { try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; } } return []; };
  const trs = await db.select().from(schema.workflowTransitions).where(eq(schema.workflowTransitions.workflowId, id)).orderBy(schema.workflowTransitions.id);
  const layout = ((wf.designerLayout as { nodes?: Record<string, unknown> } | null)?.nodes) ?? {};
  const statusIds = workflowStatusIds(layout, trs.map((t) => ({ name: t.name, fromStatusId: t.fromStatusId, toStatusId: t.toStatusId })));
  const sts = statusIds.length ? await db.select().from(schema.statuses).where(inArray(schema.statuses.id, statusIds)).orderBy(schema.statuses.sortOrder) : [];
  const [roles, groups, resolutions] = await Promise.all([
    db.select({ id: schema.projectRoles.id, name: schema.projectRoles.name }).from(schema.projectRoles),
    db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups),
    db.select({ id: schema.resolutions.id, name: schema.resolutions.name }).from(schema.resolutions),
  ]);
  const input = c.req.valid('json');
  const out = buildWorkflowBundle({
    name: wf.name, description: wf.description,
    statuses: sts.map((s) => ({ id: s.id, name: s.name, category: String(s.category), color: s.color, description: s.description, allowNewIssues: s.allowNewIssues })),
    transitions: trs.map((t) => ({ name: t.name, fromStatusId: t.fromStatusId, toStatusId: t.toStatusId, conditions: list(t.conditions), validators: list(t.validators), postFunctions: list(t.postFunctions), screenId: t.screenId })),
    roleNames: new Map(roles.map((r) => [r.id, r.name])), groupNames: new Map(groups.map((g) => [g.id, g.name])), resolutionNames: new Map(resolutions.map((r) => [r.id, r.name])),
  }, input);
  if (out.errors.length) return c.json({ errorMessages: out.errors }, 422);
  return c.json({ bundle: out.bundle, warnings: out.warnings });
});

export default app;
