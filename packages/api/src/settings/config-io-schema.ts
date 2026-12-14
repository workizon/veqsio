/**
 * Configuration as code, part 2: the building blocks of how work is modelled. Issue types, priorities, statuses, resolutions,
 * workflows (with their conditions, validators and post-functions in the portable template form), workflow schemes, custom
 * fields (contexts and options) and the workflow scheme of each project.
 *
 * Everything is matched by name, so ids never travel. Applying only adds and updates, it never deletes. An existing workflow is
 * left as it is (a half-applied change to a running workflow is worse than none): new workflows are created, existing ones are
 * reported. Rules that refer to roles, groups or resolutions by name must find them on the target, or the import stops.
 */
import { and, eq, sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { STATUS_CATEGORY_VALUES } from '../workflow/status-groups';
import { buildWorkflowBundle, planWorkflowImport, validateWorkflowBundle, type ImportLookups, type WorkflowBundle } from '../templates/workflow-bundle';
import { checkConverted, createWorkflowFromPlan, loadWorkflowLookups } from '../templates/workflow-apply';
import { logWorkflowChange } from '../workflow/governance';

const HEX = /^#[0-9a-fA-F]{6}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string | null | undefined => (v === undefined ? undefined : v === null ? null : typeof v === 'string' && v.length <= max ? v : undefined);
const lc = (s: string) => s.toLowerCase();

export interface SchemaReport { changes: string[]; warnings: string[]; errors: string[] }
type Op = () => Promise<void>;

/* ------------------------------------------------------------------ */
/*  Export                                                             */
/* ------------------------------------------------------------------ */

export interface SchemaExport {
  issueTypes: Array<{ name: string; description: string | null; isSubtask: boolean; color: string | null }>;
  priorities: Array<{ name: string; description: string | null; color: string | null; sortOrder: number }>;
  statuses: Array<{ name: string; description: string | null; category: string; color: string | null; sortOrder: number; allowNewIssues: boolean }>;
  resolutions: Array<{ name: string; description: string | null }>;
  workflows: Array<{ name: string; description: string | null; statuses: WorkflowBundle['content']['statuses']; transitions: WorkflowBundle['content']['transitions'] }>;
  workflowSchemes: Array<{ name: string; description: string | null; items: Array<{ issueType: string; workflow: string }> }>;
  customFields: Array<{
    name: string; type: string; description: string | null; defaultValue: string | null; searcherKey: string | null; isGlobal: boolean
    contexts: Array<{ project: string | null; issueType: string | null; defaultValue: string | null; options: Array<{ value: string; sortOrder: number; description: string | null; color: string | null; archived: boolean }> }>
  }>;
  /** Project key -> name of its workflow scheme (null = the default workflow). */
  projectWorkflowSchemes: Record<string, string | null>;
  /** Things that could not be exported exactly (a condition that is not portable, a workflow without transitions). */
  notes: string[];
}

export async function exportSchema(): Promise<SchemaExport> {
  const notes: string[] = [];
  const [types, prios, sts, resos, wfs, trs, schemes, items, assoc, fields, ctxs, opts, projects, roles, groups] = await Promise.all([
    db.select().from(schema.issueTypes).orderBy(schema.issueTypes.id),
    db.select().from(schema.priorities).orderBy(schema.priorities.sortOrder, schema.priorities.id),
    db.select().from(schema.statuses).orderBy(schema.statuses.sortOrder, schema.statuses.id),
    db.select().from(schema.resolutions).orderBy(schema.resolutions.id),
    db.select().from(schema.workflows).orderBy(schema.workflows.id),
    db.select().from(schema.workflowTransitions).orderBy(schema.workflowTransitions.id),
    db.select().from(schema.workflowSchemes).orderBy(schema.workflowSchemes.id),
    db.select().from(schema.workflowSchemeItems),
    db.select().from(schema.workflowSchemeAssociations),
    db.select().from(schema.customFields).orderBy(schema.customFields.id),
    db.select().from(schema.customFieldContexts).orderBy(schema.customFieldContexts.id),
    db.select().from(schema.customFieldOptions).orderBy(schema.customFieldOptions.sortOrder, schema.customFieldOptions.id),
    db.select({ id: schema.projects.id, key: schema.projects.projectKey }).from(schema.projects),
    db.select({ id: schema.projectRoles.id, name: schema.projectRoles.name }).from(schema.projectRoles),
    db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups),
  ]);
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const statusById = new Map(sts.map((s) => [s.id, s]));
  const wfName = new Map(wfs.map((w) => [w.id, w.name]));
  const projKey = new Map(projects.map((p) => [p.id, p.key]));
  const schemeName = new Map(schemes.map((s) => [s.id, s.name]));
  const roleNames = new Map(roles.map((r) => [r.id, r.name]));
  const groupNames = new Map(groups.map((g) => [g.id, g.name]));
  const resolutionNames = new Map(resos.map((r) => [r.id, r.name]));

  const workflows: SchemaExport['workflows'] = [];
  for (const w of wfs) {
    const mine = trs.filter((t) => t.workflowId === w.id);
    const used = new Set<number>();
    for (const t of mine) { if (t.fromStatusId !== null) used.add(t.fromStatusId); used.add(t.toStatusId); }
    const layout = (w.designerLayout as { nodes?: Record<string, unknown> } | null)?.nodes ?? {};
    for (const k of Object.keys(layout)) if (statusById.has(Number(k))) used.add(Number(k));
    if (!mine.length || !used.size) { notes.push(`Workflow "${w.name}" has no transitions and was not exported`); continue; }
    const { bundle, errors, warnings } = buildWorkflowBundle({
      name: w.name, description: w.description,
      statuses: [...used].map((id) => statusById.get(id)!).filter(Boolean).map((s) => ({ id: s.id, name: s.name, category: String(s.category), color: s.color, description: s.description, allowNewIssues: s.allowNewIssues })),
      transitions: mine.map((t) => ({ name: t.name, fromStatusId: t.fromStatusId, toStatusId: t.toStatusId, screenId: t.screenId, conditions: (t.conditions as unknown[]) ?? [], validators: (t.validators as unknown[]) ?? [], postFunctions: (t.postFunctions as unknown[]) ?? [] })),
      roleNames, groupNames, resolutionNames,
    }, { author: 'Veqsio configuration export', license: 'MIT' });
    for (const x of warnings) notes.push(`Workflow "${w.name}": ${x}`);
    if (errors.length) { for (const x of errors) notes.push(`Workflow "${w.name}" was not exported: ${x}`); continue; }
    workflows.push({ name: w.name, description: w.description, statuses: bundle.content.statuses, transitions: bundle.content.transitions });
  }

  return {
    issueTypes: types.map((t) => ({ name: t.name, description: t.description, isSubtask: !!t.isSubtask, color: t.color })),
    priorities: prios.map((p) => ({ name: p.name, description: p.description, color: p.color, sortOrder: p.sortOrder ?? 0 })),
    statuses: sts.map((s) => ({ name: s.name, description: s.description, category: String(s.category), color: s.color, sortOrder: s.sortOrder ?? 0, allowNewIssues: s.allowNewIssues })),
    resolutions: resos.map((r) => ({ name: r.name, description: r.description })),
    workflows,
    workflowSchemes: schemes.map((s) => ({
      name: s.name, description: s.description,
      items: items.filter((i) => i.schemeId === s.id).map((i) => ({ issueType: typeName.get(i.issueTypeId) ?? '', workflow: wfName.get(i.workflowId) ?? '' })).filter((i) => i.issueType && i.workflow),
    })),
    customFields: fields.map((f) => ({
      name: f.name, type: f.fieldType, description: f.description, defaultValue: f.defaultValue, searcherKey: f.searcherKey, isGlobal: f.isGlobal ?? true,
      contexts: ctxs.filter((c) => c.customFieldId === f.id).map((c) => ({
        project: c.projectId === null ? null : projKey.get(c.projectId) ?? null,
        issueType: c.issueTypeId === null ? null : typeName.get(c.issueTypeId) ?? null,
        defaultValue: c.defaultValue,
        options: opts.filter((o) => o.contextId === c.id).map((o) => ({ value: o.value, sortOrder: o.sortOrder ?? 0, description: o.description, color: o.color, archived: o.archived })),
      })),
    })),
    projectWorkflowSchemes: Object.fromEntries(projects.map((p) => [p.key, assoc.find((a) => a.projectId === p.id)?.schemeId ?? null]).map(([k, id]) => [k as string, id === null ? null : schemeName.get(id as number) ?? null]).sort(([a], [b]) => String(a).localeCompare(String(b)))),
    notes,
  };
}

/* ------------------------------------------------------------------ */
/*  Import                                                             */
/* ------------------------------------------------------------------ */

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Validates the schema part of a document and returns the operations that apply it, in dependency order. Nothing is written here.
 * Names that the document itself creates count as existing for the references in later parts.
 */
export async function planSchemaImport(doc: Record<string, unknown>, report: SchemaReport): Promise<Op[]> {
  const ops: Op[] = [];
  const ids = { types: new Map<string, number>(), statuses: new Map<string, number>(), priorities: new Map<string, number>(), resolutions: new Map<string, number>(), workflows: new Map<string, number>(), schemes: new Map<string, number>(), fields: new Map<string, number>() };
  const schemeItems = await db.select().from(schema.workflowSchemeItems);
  const fieldContexts = await db.select().from(schema.customFieldContexts);
  const fieldOptions = await db.select().from(schema.customFieldOptions);
  const [types, prios, sts, resos, wfs, schemes, fields, projects] = await Promise.all([
    db.select().from(schema.issueTypes), db.select().from(schema.priorities), db.select().from(schema.statuses), db.select().from(schema.resolutions),
    db.select().from(schema.workflows), db.select().from(schema.workflowSchemes), db.select().from(schema.customFields),
    db.select({ id: schema.projects.id, key: schema.projects.projectKey }).from(schema.projects),
  ]);
  for (const t of types) ids.types.set(lc(t.name), t.id);
  for (const s of sts) ids.statuses.set(lc(s.name), s.id);
  for (const p of prios) ids.priorities.set(lc(p.name), p.id);
  for (const r of resos) ids.resolutions.set(lc(r.name), r.id);
  for (const w of wfs) ids.workflows.set(lc(w.name), w.id);
  for (const s of schemes) ids.schemes.set(lc(s.name), s.id);
  const existing = { workflows: new Set(ids.workflows.keys()) };
  const projectByKey = new Map(projects.map((p) => [p.key.toUpperCase(), p.id]));
  const known = { types: new Set(ids.types.keys()), statuses: new Set(ids.statuses.keys()), resolutions: new Set(ids.resolutions.keys()), workflows: new Set(ids.workflows.keys()), schemes: new Set(ids.schemes.keys()) };
  const err = (m: string) => report.errors.push(m);

  /* ---- plain lists ---- */
  const patchOf = (row: Record<string, unknown> | undefined, want: Record<string, unknown>): { patch: Record<string, unknown>; fields: string[] } => {
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(want)) if (v !== undefined && row && JSON.stringify(row[k] ?? null) !== JSON.stringify(v)) patch[k] = v;
    return { patch, fields: Object.keys(patch) };
  };

  for (const raw of asList(doc.issueTypes)) {
    const name = isObj(raw) ? text(raw.name, 100) : undefined;
    if (!name || !isObj(raw)) { err('Every issue type needs a name of at most 100 characters'); continue; }
    if (raw.color !== undefined && raw.color !== null && !(typeof raw.color === 'string' && HEX.test(raw.color))) { err(`Issue type ${name}: color must look like #rrggbb`); continue; }
    const want = { description: text(raw.description, 5000), isSubtask: typeof raw.isSubtask === 'boolean' ? raw.isSubtask : undefined, color: raw.color === null ? undefined : (raw.color as string | undefined) };
    const row = types.find((t) => lc(t.name) === lc(name));
    if (!row) {
      report.changes.push(`issue type ${name} (new)`); known.types.add(lc(name));
      ops.push(async () => { const [r] = await db.insert(schema.issueTypes).values({ name, description: want.description ?? null, isSubtask: want.isSubtask ?? false, color: want.color ?? '#0052CC' }).returning({ id: schema.issueTypes.id }); ids.types.set(lc(name), r.id); });
    } else {
      const { patch, fields: f } = patchOf(row as never, want);
      if (f.length) { report.changes.push(`issue type ${name}: ${f.join(', ')}`); ops.push(async () => { await db.update(schema.issueTypes).set(patch).where(eq(schema.issueTypes.id, row.id)); }); }
    }
  }

  for (const raw of asList(doc.priorities)) {
    const name = isObj(raw) ? text(raw.name, 100) : undefined;
    if (!name || !isObj(raw)) { err('Every priority needs a name of at most 100 characters'); continue; }
    if (raw.color !== undefined && raw.color !== null && !(typeof raw.color === 'string' && HEX.test(raw.color))) { err(`Priority ${name}: color must look like #rrggbb`); continue; }
    const want = { description: text(raw.description, 5000), color: raw.color === null ? undefined : (raw.color as string | undefined), sortOrder: Number.isInteger(raw.sortOrder) ? (raw.sortOrder as number) : undefined };
    const row = prios.find((t) => lc(t.name) === lc(name));
    if (!row) {
      report.changes.push(`priority ${name} (new)`);
      ops.push(async () => { await db.insert(schema.priorities).values({ name, description: want.description ?? null, color: want.color ?? '#666666', sortOrder: want.sortOrder ?? 0 }); });
    } else {
      const { patch, fields: f } = patchOf(row as never, want);
      if (f.length) { report.changes.push(`priority ${name}: ${f.join(', ')}`); ops.push(async () => { await db.update(schema.priorities).set(patch).where(eq(schema.priorities.id, row.id)); }); }
    }
  }

  const docStatuses = new Map<string, Record<string, unknown>>();
  for (const raw of asList(doc.statuses)) {
    const name = isObj(raw) ? text(raw.name, 100) : undefined;
    if (!name || !isObj(raw)) { err('Every status needs a name of at most 100 characters'); continue; }
    const rowNow = sts.find((t) => lc(t.name) === lc(name));
    // A status keeps whatever category it already has (older installs may hold values that are no longer offered); a new or changed category must be valid.
    if (typeof raw.category !== 'string' || (raw.category !== rowNow?.category && !(STATUS_CATEGORY_VALUES as readonly string[]).includes(raw.category))) { err(`Status ${name}: category must be one of ${STATUS_CATEGORY_VALUES.join(', ')}`); continue; }
    if (raw.color !== undefined && raw.color !== null && !(typeof raw.color === 'string' && HEX.test(raw.color))) { err(`Status ${name}: color must look like #rrggbb`); continue; }
    docStatuses.set(lc(name), raw);
    const want = { description: text(raw.description, 5000), category: raw.category, color: raw.color === null ? undefined : (raw.color as string | undefined), sortOrder: Number.isInteger(raw.sortOrder) ? (raw.sortOrder as number) : undefined, allowNewIssues: typeof raw.allowNewIssues === 'boolean' ? raw.allowNewIssues : undefined };
    const row = sts.find((t) => lc(t.name) === lc(name));
    if (!row) {
      report.changes.push(`status ${name} (new)`); known.statuses.add(lc(name));
      ops.push(async () => {
        const [m] = await db.select({ m: sql<number>`coalesce(max(${schema.statuses.sortOrder}), 0)::int` }).from(schema.statuses);
        const [r] = await db.insert(schema.statuses).values({ name, description: want.description ?? null, category: want.category as never, color: want.color ?? '#666666', sortOrder: want.sortOrder ?? (m?.m ?? 0) + 1, allowNewIssues: want.allowNewIssues ?? true }).returning({ id: schema.statuses.id });
        ids.statuses.set(lc(name), r.id);
      });
    } else {
      const { patch, fields: f } = patchOf(row as never, want);
      if (f.length) { report.changes.push(`status ${name}: ${f.join(', ')}`); ops.push(async () => { await db.update(schema.statuses).set(patch as never).where(eq(schema.statuses.id, row.id)); }); }
    }
  }

  for (const raw of asList(doc.resolutions)) {
    const name = isObj(raw) ? text(raw.name, 100) : undefined;
    if (!name || !isObj(raw)) { err('Every resolution needs a name of at most 100 characters'); continue; }
    const description = text(raw.description, 5000);
    const row = resos.find((t) => lc(t.name) === lc(name));
    if (!row) {
      report.changes.push(`resolution ${name} (new)`); known.resolutions.add(lc(name));
      ops.push(async () => { const [r] = await db.insert(schema.resolutions).values({ name, description: description ?? null }).returning({ id: schema.resolutions.id }); ids.resolutions.set(lc(name), r.id); });
    } else if (description !== undefined && (row.description ?? null) !== description) {
      report.changes.push(`resolution ${name}: description`); ops.push(async () => { await db.update(schema.resolutions).set({ description }).where(eq(schema.resolutions.id, row.id)); });
    }
  }

  /* ---- workflows ---- */
  const wfDocs = asList(doc.workflows);
  const seenWf = new Set<string>();
  if (wfDocs.length) {
    const real = await loadWorkflowLookups();
    // Statuses and resolutions that this very document creates must count as present when the workflow is checked.
    const virtual: ImportLookups = { ...real, statuses: new Map(real.statuses), resolutions: new Map(real.resolutions) };
    for (const [k, s] of docStatuses) if (!virtual.statuses.has(k)) virtual.statuses.set(k, { id: -1, name: String(s.name), category: String(s.category) });
    for (const k of known.resolutions) if (!virtual.resolutions.has(k)) virtual.resolutions.set(k, 2_000_000_000);
    const toBundle = (w: Record<string, unknown>, name: string): WorkflowBundle => ({
      format: 'veqsio-template', formatVersion: 1, id: 'configuration', kind: 'workflow', name, description: (typeof w.description === 'string' && w.description.trim()) || name,
      version: '1.0.0', minVeqsio: '1.0.0', author: { name: 'Veqsio configuration' }, license: 'MIT',
      content: { statuses: asList(w.statuses) as never, transitions: asList(w.transitions) as never },
    });
    for (const raw of wfDocs) {
      const name = isObj(raw) ? text(raw.name, 255) : undefined;
      if (!name || !isObj(raw)) { err('Every workflow needs a name of at most 255 characters'); continue; }
      if (seenWf.has(lc(name))) { err(`Workflow "${name}" is listed twice`); continue; }
      seenWf.add(lc(name));
      if (existing.workflows.has(lc(name))) { report.warnings.push(`Workflow "${name}" already exists here and is kept as it is (existing workflows are never changed by an import)`); continue; }
      const bundle = toBundle(raw, name);
      const problems = validateWorkflowBundle(bundle);
      if (problems.length) { for (const p of problems) err(`Workflow "${name}": ${p}`); continue; }
      const plan = planWorkflowImport(bundle, virtual);
      checkConverted(plan);
      for (const e of plan.errors) err(`Workflow "${name}": ${e}`);
      for (const w of plan.warnings) report.warnings.push(`Workflow "${name}": ${w}`);
      if (plan.errors.length) continue;
      report.changes.push(`workflow ${name} (new, ${plan.transitions.length} transitions)`); known.workflows.add(lc(name));
      ops.push(async () => {
        // Planned again against the real database: statuses created earlier in this run now have ids.
        const fresh = planWorkflowImport(bundle, await loadWorkflowLookups());
        checkConverted(fresh);
        if (fresh.errors.length) throw new Error(`Workflow "${name}": ${fresh.errors.join('; ')}`);
        const wf = await db.transaction((tx) => createWorkflowFromPlan(tx, fresh));
        ids.workflows.set(lc(name), wf.id);
        await logWorkflowChange(wf.id, null, { targetType: 'workflow', action: 'created', summary: 'Workflow created by a configuration import' });
      });
    }
  }

  /* ---- workflow schemes ---- */
  for (const raw of asList(doc.workflowSchemes)) {
    const name = isObj(raw) ? text(raw.name, 255) : undefined;
    if (!name || !isObj(raw)) { err('Every workflow scheme needs a name of at most 255 characters'); continue; }
    const mapping: Array<[string, string]> = [];
    let bad = false;
    for (const it of asList(raw.items)) {
      const t = isObj(it) && typeof it.issueType === 'string' ? it.issueType : null;
      const w = isObj(it) && typeof it.workflow === 'string' ? it.workflow : null;
      if (!t || !w) { err(`Workflow scheme ${name}: every item needs issueType and workflow`); bad = true; continue; }
      if (!known.types.has(lc(t))) { err(`Workflow scheme ${name}: issue type "${t}" does not exist here and is not in the document`); bad = true; }
      if (!known.workflows.has(lc(w))) { err(`Workflow scheme ${name}: workflow "${w}" does not exist here and is not in the document`); bad = true; }
      mapping.push([lc(t), lc(w)]);
    }
    if (bad) continue;
    const description = text(raw.description, 5000);
    const present = schemes.find((s) => lc(s.name) === lc(name));
    known.schemes.add(lc(name));
    const have = present ? schemeItems.filter((i) => i.schemeId === present.id) : [];
    const differs = mapping.filter(([t, w]) => { const tid = ids.types.get(t), wid = ids.workflows.get(w); return tid === undefined || wid === undefined || !have.some((i) => i.issueTypeId === tid && i.workflowId === wid); });
    const descChanged = !!present && description !== undefined && (present.description ?? null) !== description;
    if (!present) report.changes.push(`workflow scheme ${name} (new, ${mapping.length} items)`);
    else if (differs.length || descChanged) report.changes.push(`workflow scheme ${name}: ${differs.length} items${descChanged ? ', description' : ''}`);
    else continue;
    ops.push(async () => {
      let id = ids.schemes.get(lc(name));
      if (id === undefined) { const [r] = await db.insert(schema.workflowSchemes).values({ name, description: description ?? null }).returning({ id: schema.workflowSchemes.id }); id = r.id; ids.schemes.set(lc(name), id); }
      for (const [t, w] of mapping) {
        const issueTypeId = ids.types.get(t)!, workflowId = ids.workflows.get(w)!;
        await db.insert(schema.workflowSchemeItems).values({ schemeId: id, issueTypeId, workflowId }).onConflictDoUpdate({ target: [schema.workflowSchemeItems.schemeId, schema.workflowSchemeItems.issueTypeId], set: { workflowId } });
      }
    });
  }

  /* ---- custom fields ---- */
  for (const raw of asList(doc.customFields)) {
    const name = isObj(raw) ? text(raw.name, 255) : undefined;
    const type = isObj(raw) ? text(raw.type, 50) : undefined;
    if (!name || !type || !isObj(raw)) { err('Every custom field needs a name (at most 255 characters) and a type'); continue; }
    const row = fields.find((f) => lc(f.name) === lc(name) && f.fieldType === type);
    const ctxPlans: Array<{ projectId: number | null; typeKey: string | null; defaultValue: string | null; options: Array<{ value: string; sortOrder: number; description: string | null; color: string | null; archived: boolean }>; label: string }> = [];
    for (const c of asList(raw.contexts)) {
      if (!isObj(c)) { err(`Custom field ${name}: a context must be an object`); continue; }
      const pk = typeof c.project === 'string' ? c.project.toUpperCase() : null;
      const tk = typeof c.issueType === 'string' ? c.issueType : null;
      if (pk !== null && !projectByKey.has(pk)) { report.warnings.push(`Custom field ${name}: project ${pk} does not exist here; that context was skipped`); continue; }
      if (tk !== null && !known.types.has(lc(tk))) { err(`Custom field ${name}: issue type "${tk}" does not exist here and is not in the document`); continue; }
      const options: Array<{ value: string; sortOrder: number; description: string | null; color: string | null; archived: boolean }> = [];
      for (const o of asList(c.options)) {
        const v = isObj(o) ? text(o.value, 255) : undefined;
        if (!v || !isObj(o)) { err(`Custom field ${name}: every option needs a value of at most 255 characters`); continue; }
        if (o.color !== undefined && o.color !== null && !(typeof o.color === 'string' && HEX.test(o.color))) { err(`Custom field ${name}, option ${v}: color must look like #rrggbb`); continue; }
        options.push({ value: v, sortOrder: Number.isInteger(o.sortOrder) ? (o.sortOrder as number) : options.length, description: text(o.description, 5000) ?? null, color: (o.color as string | null | undefined) ?? null, archived: o.archived === true });
      }
      ctxPlans.push({ projectId: pk === null ? null : projectByKey.get(pk)!, typeKey: tk === null ? null : lc(tk), defaultValue: text(c.defaultValue, 5000) ?? null, options, label: `${pk ?? 'all projects'} / ${tk ?? 'all issue types'}` });
    }
    const description = text(raw.description, 5000);
    const defaultValue = text(raw.defaultValue, 5000);
    const searcherKey = text(raw.searcherKey, 100);
    const isGlobal = typeof raw.isGlobal === 'boolean' ? raw.isGlobal : undefined;
    if (!row) report.changes.push(`custom field ${name} (new, ${ctxPlans.length} contexts)`);
    else {
      const { fields: f } = patchOf(row as never, { description, defaultValue, searcherKey, isGlobal });
      if (f.length) report.changes.push(`custom field ${name}: ${f.join(', ')}`);
    }
    ops.push(async () => {
      let fieldId = row?.id;
      if (!row) {
        const [r] = await db.insert(schema.customFields).values({ name, fieldType: type, description: description ?? null, defaultValue: defaultValue ?? null, searcherKey: searcherKey ?? null, isGlobal: isGlobal ?? true }).returning({ id: schema.customFields.id });
        fieldId = r.id;
      } else {
        const { patch } = patchOf(row as never, { description, defaultValue, searcherKey, isGlobal });
        if (Object.keys(patch).length) await db.update(schema.customFields).set(patch).where(eq(schema.customFields.id, row.id));
      }
      ids.fields.set(`${lc(name)}|${type}`, fieldId!);
      for (const cp of ctxPlans) {
        const typeId = cp.typeKey === null ? null : ids.types.get(cp.typeKey)!;
        const all = await db.select().from(schema.customFieldContexts).where(eq(schema.customFieldContexts.customFieldId, fieldId!));
        let ctx = all.find((c) => c.projectId === cp.projectId && c.issueTypeId === typeId);
        if (!ctx) [ctx] = await db.insert(schema.customFieldContexts).values({ customFieldId: fieldId!, projectId: cp.projectId, issueTypeId: typeId, defaultValue: cp.defaultValue }).returning();
        const have = new Set((await db.select({ v: schema.customFieldOptions.value }).from(schema.customFieldOptions).where(and(eq(schema.customFieldOptions.customFieldId, fieldId!), eq(schema.customFieldOptions.contextId, ctx.id)))).map((o) => lc(o.v)));
        for (const o of cp.options) {
          if (have.has(lc(o.value))) continue;
          await db.insert(schema.customFieldOptions).values({ customFieldId: fieldId!, contextId: ctx.id, value: o.value, sortOrder: o.sortOrder, description: o.description, color: o.color, archived: o.archived });
        }
      }
    });
    for (const cp of ctxPlans) {
      const ctx = row ? fieldContexts.find((c) => c.customFieldId === row.id && c.projectId === cp.projectId && c.issueTypeId === (cp.typeKey === null ? null : ids.types.get(cp.typeKey) ?? -1)) : undefined;
      const have = new Set(ctx ? fieldOptions.filter((o) => o.contextId === ctx.id).map((o) => lc(o.value)) : []);
      const missing = cp.options.filter((o) => !have.has(lc(o.value)));
      if (row && !ctx) report.changes.push(`custom field ${name}: context ${cp.label}`);
      else if (row && missing.length) report.changes.push(`custom field ${name}: ${missing.length} new options for ${cp.label}`);
      else if (!row && cp.options.length) report.changes.push(`custom field ${name}: options for ${cp.label}`);
    }
  }

  /* ---- project -> workflow scheme ---- */
  const assignments = isObj(doc.projectWorkflowSchemes) ? doc.projectWorkflowSchemes : {};
  const current = await db.select().from(schema.workflowSchemeAssociations);
  for (const [key, val] of Object.entries(assignments)) {
    const pid = projectByKey.get(key.toUpperCase());
    if (pid === undefined) { report.warnings.push(`Project ${key} does not exist here; its workflow scheme was skipped`); continue; }
    if (val !== null && typeof val !== 'string') { err(`Project ${key}: workflow scheme must be a name or null`); continue; }
    if (typeof val === 'string' && !known.schemes.has(lc(val))) { err(`Project ${key}: workflow scheme "${val}" does not exist here and is not in the document`); continue; }
    const now = current.find((a) => a.projectId === pid);
    const nowName = now ? schemes.find((s) => s.id === now.schemeId)?.name ?? null : null;
    if ((nowName === null ? null : lc(nowName)) === (val === null ? null : lc(val))) continue;
    report.changes.push(`${key.toUpperCase()}: workflow scheme ${val ?? '(default workflow)'}`);
    ops.push(async () => {
      if (val === null) { await db.delete(schema.workflowSchemeAssociations).where(eq(schema.workflowSchemeAssociations.projectId, pid)); return; }
      await db.insert(schema.workflowSchemeAssociations).values({ projectId: pid, schemeId: ids.schemes.get(lc(val))! }).onConflictDoUpdate({ target: schema.workflowSchemeAssociations.projectId, set: { schemeId: ids.schemes.get(lc(val))! } });
    });
  }
  return ops;
}
