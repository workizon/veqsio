import { compileUserPattern } from '../lib/safe-regex';
import { STATUS_CATEGORY_VALUES } from '../workflow/status-groups';
import { VERSION } from '../version';

/**
 * Template bundles ("veqsio-template" format v1, see the veqsio-marketplace repository, docs/FORMAT.md).
 * This module checks a workflow bundle and turns it into an import plan WITHOUT touching the database:
 * the route supplies the lookups (existing statuses, roles, groups, resolutions, workflow names).
 */

export const MAX_BUNDLE_BYTES = 256 * 1024;

export interface BundleStatus { name: string; category: string; color?: string; description?: string; allowNewIssues?: boolean }
export interface BundleItem { type: string; [param: string]: unknown }
export interface BundleTransition { name: string; from: string | null; to: string; conditions?: BundleItem[]; validators?: BundleItem[]; postFunctions?: BundleItem[] }
export interface WorkflowBundle {
  format: 'veqsio-template'; formatVersion: 1; id: string; kind: 'workflow'; name: string; description: string
  version: string; minVeqsio: string; author: { name: string }; license: string; tags?: string[]
  content: { statuses: BundleStatus[]; transitions: BundleTransition[] }
}

type Kind = 'condition' | 'validator' | 'postFunction';
/** Portable parameter names per item type, and the product parameter each name maps to. */
const PORTABLE: Record<Kind, Record<string, string[]>> = {
  condition: { always_true: [], user_in_project_role: ['role'], user_in_group: ['group'], permission_check: ['permission'], issue_field_value: ['field', 'operator'] },
  validator: { field_required: ['field'], field_regex: ['field', 'pattern'], approval_required: ['template'], module_check: ['check'] },
  postFunction: { request_approval: ['template'], set_resolution: ['resolution'], clear_field: ['field'], update_date: ['field'], add_comment: ['body'] },
};
const REF_PARAM: Record<string, 'role' | 'group' | 'resolution'> = { role: 'role', group: 'group', resolution: 'resolution' };
export const FORBIDDEN = /(https?:\/\/|<script|javascript:|BEGIN [A-Z ]*PRIVATE KEY|ghp_|sk_live_|rk_live_|AKIA[0-9A-Z]{8})/i;
export const SEMVER = /^\d+\.\d+\.\d+$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

/** Structural check of a workflow bundle. Returns human readable errors (empty = valid). */
export function validateWorkflowBundle(raw: unknown, currentVersion: string = VERSION): string[] {
  const errors: string[] = [];
  if (!isObj(raw)) return ['The file is not a template bundle (expected a JSON object)'];
  const text = JSON.stringify(raw);
  if (text.length > MAX_BUNDLE_BYTES) errors.push('The bundle is larger than 256 KB');
  if (FORBIDDEN.test(text)) errors.push('The bundle contains a link, script or secret-looking text, which bundles must not');
  if (raw.format !== 'veqsio-template') errors.push("format must be 'veqsio-template'");
  if (raw.formatVersion !== 1) errors.push('This bundle format version is not supported (expected 1)');
  if (raw.kind !== 'workflow') errors.push(`Only workflow templates can be imported here (got '${String(raw.kind)}')`);
  for (const k of ['name', 'description', 'license']) if (typeof raw[k] !== 'string' || !(raw[k] as string).trim()) errors.push(`${k} is required`);
  if (typeof raw.name === 'string' && raw.name.length > 255) errors.push('name is longer than 255 characters');
  if (typeof raw.version !== 'string' || !SEMVER.test(raw.version)) errors.push('version must look like 1.2.3');
  if (typeof raw.minVeqsio !== 'string' || !SEMVER.test(raw.minVeqsio)) errors.push('minVeqsio must look like 1.2.3');
  else if (compareSemver(raw.minVeqsio, currentVersion) > 0) errors.push(`This template needs Veqsio ${raw.minVeqsio} or newer (this server runs ${currentVersion})`);
  if (!isObj(raw.author) || typeof raw.author.name !== 'string' || !raw.author.name.trim()) errors.push('author.name is required');
  const allowed = ['format', 'formatVersion', 'id', 'kind', 'name', 'description', 'version', 'minVeqsio', 'author', 'license', 'tags', 'content'];
  for (const k of Object.keys(raw)) if (!allowed.includes(k)) errors.push(`Unknown top-level key '${k}'`);
  if (!isObj(raw.content)) return [...errors, 'content is required'];
  const c = raw.content;
  for (const k of Object.keys(c)) if (!['statuses', 'transitions'].includes(k)) errors.push(`Unknown key '${k}' in content`);
  const st = c.statuses, tr = c.transitions;
  if (!Array.isArray(st) || !st.length) return [...errors, 'content.statuses must be a non-empty list'];
  if (!Array.isArray(tr) || !tr.length) return [...errors, 'content.transitions must be a non-empty list'];
  if (st.length > 30) errors.push('At most 30 statuses');
  if (tr.length > 100) errors.push('At most 100 transitions');
  const names = new Set<string>();
  for (const s of st) {
    if (!isObj(s) || typeof s.name !== 'string' || !s.name.trim() || s.name.length > 100) { errors.push('Every status needs a name of at most 100 characters'); continue; }
    const key = s.name.toLowerCase();
    if (names.has(key)) errors.push(`Status '${s.name}' is listed twice`);
    names.add(key);
    if (typeof s.category !== 'string' || !(STATUS_CATEGORY_VALUES as readonly string[]).includes(s.category)) errors.push(`Status '${s.name}': category must be one of ${STATUS_CATEGORY_VALUES.join(', ')}`);
    if (s.color !== undefined && (typeof s.color !== 'string' || !HEX.test(s.color))) errors.push(`Status '${s.name}': color must look like #rrggbb`);
    if (s.allowNewIssues !== undefined && typeof s.allowNewIssues !== 'boolean') errors.push(`Status '${s.name}': allowNewIssues must be true or false`);
    if (s.description !== undefined && (typeof s.description !== 'string' || s.description.length > 500)) errors.push(`Status '${s.name}': description must be text of at most 500 characters`);
    for (const k of Object.keys(s)) if (!['name', 'category', 'color', 'description', 'allowNewIssues'].includes(k)) errors.push(`Status '${s.name}': unknown key '${k}'`);
  }
  const seen = new Set<string>();
  tr.forEach((t, i) => {
    const w = `Transition #${i + 1}`;
    if (!isObj(t) || typeof t.name !== 'string' || !t.name.trim() || t.name.length > 255) { errors.push(`${w}: needs a name of at most 255 characters`); return; }
    if (t.from !== null && !(typeof t.from === 'string' && names.has(t.from.toLowerCase()))) errors.push(`${w}: 'from' must be null or a listed status`);
    if (!(typeof t.to === 'string' && names.has(t.to.toLowerCase()))) errors.push(`${w}: 'to' must be a listed status`);
    const key = `${String(t.from).toLowerCase()}>${String(t.to).toLowerCase()}>${t.name.toLowerCase()}`;
    if (seen.has(key)) errors.push(`${w}: duplicate transition`);
    seen.add(key);
    for (const k of Object.keys(t)) if (!['name', 'from', 'to', 'conditions', 'validators', 'postFunctions'].includes(k)) errors.push(`${w}: unknown key '${k}'`);
    for (const kind of ['condition', 'validator', 'postFunction'] as Kind[]) {
      const list = t[kind + 's'];
      if (list === undefined) continue;
      if (!Array.isArray(list)) { errors.push(`${w}: ${kind}s must be a list`); continue; }
      if (list.length > 20) errors.push(`${w}: at most 20 ${kind}s`);
      list.forEach((it, j) => {
        const iw = `${w} ${kind} #${j + 1}`;
        if (!isObj(it)) { errors.push(`${iw}: must be an object`); return; }
        const params = PORTABLE[kind][String(it.type)];
        if (!params) { errors.push(`${iw}: unsupported type '${String(it.type)}'`); return; }
        for (const k of Object.keys(it)) {
          if (k === 'type') continue;
          if (/_id$|^screenId$/i.test(k)) errors.push(`${iw}: '${k}' is a database id and is not portable`);
          else if (!params.includes(k)) errors.push(`${iw}: unknown parameter '${k}'`);
        }
        if (it.type === 'field_regex') { if (!compileUserPattern(String(it.pattern))) errors.push(`${iw}: pattern is not a valid regular expression`); }
      });
    }
  });
  return errors;
}

/* ------------------------------------------------------------------ */
/*  Import plan                                                        */
/* ------------------------------------------------------------------ */

export interface ImportLookups {
  /** Existing statuses by lower-case name. */
  statuses: Map<string, { id: number; name: string; category: string }>;
  roles: Map<string, number>;
  groups: Map<string, number>;
  resolutions: Map<string, number>;
  /** Existing workflow names, lower-case. */
  workflowNames: Set<string>;
}

export interface PlannedTransition { name: string; from: string | null; to: string; conditions: BundleItem[]; validators: BundleItem[]; postFunctions: BundleItem[] }
export interface ImportPlan {
  workflowName: string;
  description: string | null;
  statuses: Array<{ name: string; action: 'reuse' | 'create'; existingId?: number; category: string; color?: string; description?: string; allowNewIssues?: boolean }>;
  transitions: PlannedTransition[];
  /** Positions by status name (the route maps them to ids). */
  layout: Record<string, { x: number; y: number }>;
  /** Things that stop the import. */
  errors: string[];
  /** Things worth knowing; the import still works. */
  warnings: string[];
}

function nextFreeName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; n < 1000; n++) {
    const cand = `${name} (${n})`.slice(0, 255);
    if (!taken.has(cand.toLowerCase())) return cand;
  }
  return `${name} (${Date.now()})`.slice(0, 255);
}

/** Simple left-to-right layout: columns by distance from the entry statuses. */
function layoutByDepth(statuses: string[], transitions: PlannedTransition[]): Record<string, { x: number; y: number }> {
  const depth = new Map<string, number>();
  const lc = (s: string) => s.toLowerCase();
  const entry = transitions.filter((t) => t.from === null).map((t) => lc(t.to));
  const queue = entry.length ? [...entry] : [lc(statuses[0])];
  for (const q of queue) depth.set(q, 0);
  while (queue.length) {
    const cur = queue.shift()!;
    for (const t of transitions) if (t.from && lc(t.from) === cur && !depth.has(lc(t.to))) { depth.set(lc(t.to), depth.get(cur)! + 1); queue.push(lc(t.to)); }
  }
  let extra = Math.max(0, ...depth.values()) + 1;
  const rowsInCol = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const s of statuses) {
    const d = depth.get(lc(s)) ?? extra++;
    const row = rowsInCol.get(d) ?? 0;
    rowsInCol.set(d, row + 1);
    out[s] = { x: d * 240, y: row * 120 };
  }
  return out;
}

/** Project roles and groups the bundle names that do not exist here, each once, as first written. */
export function missingRolesAndGroups(bundle: WorkflowBundle, lookups: ImportLookups): { roles: string[]; groups: string[] } {
  const found = { role: new Map<string, string>(), group: new Map<string, string>() };
  for (const t of bundle.content.transitions) {
    for (const it of [...(t.conditions ?? []), ...(t.validators ?? []), ...(t.postFunctions ?? [])]) {
      for (const [k, v] of Object.entries(it)) {
        const ref = REF_PARAM[k];
        const name = String(v).trim();
        if ((ref !== 'role' && ref !== 'group') || !name || name.length > 100) continue;
        const have = ref === 'role' ? lookups.roles : lookups.groups;
        if (!have.has(String(v).toLowerCase()) && !found[ref].has(name.toLowerCase())) found[ref].set(name.toLowerCase(), name);
      }
    }
  }
  return { roles: [...found.role.values()], groups: [...found.group.values()] };
}

/**
 * Builds the plan. References by name that do not exist here are errors, because dropping a condition would make
 * a transition more permissive than the author intended; `dropMissing` turns them into warnings and drops the item.
 */
export function planWorkflowImport(bundle: WorkflowBundle, lookups: ImportLookups, opts: { dropMissing?: boolean } = {}): ImportPlan {
  const errors: string[] = [];
  const warnings: string[] = [];
  const workflowName = nextFreeName(bundle.name.trim(), lookups.workflowNames);
  if (workflowName !== bundle.name.trim()) warnings.push(`A workflow named "${bundle.name}" already exists, so this one will be called "${workflowName}"`);

  const statuses: ImportPlan['statuses'] = bundle.content.statuses.map((s) => {
    const ex = lookups.statuses.get(s.name.toLowerCase());
    if (ex) {
      if (ex.category !== s.category) warnings.push(`Status "${ex.name}" already exists as "${ex.category}"; the template expects "${s.category}". The existing status is kept as it is`);
      return { name: ex.name, action: 'reuse' as const, existingId: ex.id, category: ex.category };
    }
    return { name: s.name, action: 'create' as const, category: s.category, color: s.color, description: s.description, allowNewIssues: s.allowNewIssues };
  });
  const canonical = new Map(statuses.map((s) => [s.name.toLowerCase(), s.name]));
  const canon = (n: string) => canonical.get(n.toLowerCase()) ?? n;

  const convert = (where: string, items: BundleItem[] | undefined): BundleItem[] => {
    const out: BundleItem[] = [];
    for (const it of items ?? []) {
      const next: BundleItem = { type: it.type };
      let dropped = false;
      for (const [k, v] of Object.entries(it)) {
        if (k === 'type') continue;
        const ref = REF_PARAM[k];
        if (!ref) { next[k] = v; continue; }
        const map = ref === 'role' ? lookups.roles : ref === 'group' ? lookups.groups : lookups.resolutions;
        const id = map.get(String(v).toLowerCase());
        if (id === undefined) {
          const label = ref === 'role' ? 'project role' : ref;
          if (opts.dropMissing) warnings.push(`${where}: ${label} "${String(v)}" does not exist here, so "${it.type}" was left out`);
          else errors.push(`${where}: ${label} "${String(v)}" does not exist here. Create it first, or import without it`);
          dropped = true;
        } else next[`${ref}_id`] = id;
      }
      if (!dropped) out.push(next);
    }
    return out;
  };

  const transitions: PlannedTransition[] = bundle.content.transitions.map((t) => {
    const where = `Transition "${t.name}"`;
    return {
      name: t.name, from: t.from === null ? null : canon(t.from), to: canon(t.to),
      conditions: convert(where, t.conditions), validators: convert(where, t.validators), postFunctions: convert(where, t.postFunctions),
    };
  });

  const reach = new Set(transitions.map((t) => t.to.toLowerCase()));
  const hasEntry = transitions.some((t) => t.from === null);
  if (!hasEntry) warnings.push('No transition starts from "any status", so people cannot move an issue into this workflow from outside it');
  for (const s of statuses) if (!reach.has(s.name.toLowerCase()) && !transitions.some((t) => t.from?.toLowerCase() === s.name.toLowerCase())) warnings.push(`Status "${s.name}" is not used by any transition`);

  return { workflowName, description: bundle.description, statuses, transitions, layout: layoutByDepth(statuses.map((s) => s.name), transitions), errors, warnings };
}

/* ------------------------------------------------------------------ */
/*  Export                                                             */
/* ------------------------------------------------------------------ */

export interface ExportSource {
  name: string;
  description: string | null;
  statuses: Array<{ id: number; name: string; category: string; color: string | null; description: string | null; allowNewIssues: boolean | null }>;
  transitions: Array<{ name: string; fromStatusId: number | null; toStatusId: number; conditions: unknown[]; validators: unknown[]; postFunctions: unknown[] }>;
  roleNames: Map<number, string>;
  groupNames: Map<number, string>;
  resolutionNames: Map<number, string>;
}

export interface ExportMeta { author: string; license: string; description?: string; version?: string }

function slug(name: string): string {
  let s = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  if (!/^[a-z]/.test(s)) s = `workflow-${s}`.replace(/-+$/, '');
  return s.length >= 3 ? s : `${s}-workflow`;
}

const ID_PARAM: Record<string, 'role' | 'group' | 'resolution'> = { role_id: 'role', group_id: 'group', resolution_id: 'resolution' };

/**
 * Turns a workflow into a portable bundle: database ids become names, screens and user references are left out
 * (reported in `warnings`). A reference to something that no longer exists is an error, because leaving a condition
 * out would publish a more permissive workflow than the one running here.
 */
export function buildWorkflowBundle(src: ExportSource, meta: ExportMeta, currentVersion: string = VERSION): { bundle: WorkflowBundle; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nameOf = new Map(src.statuses.map((s) => [s.id, s.name]));
  const where = (t: string) => `Transition "${t}"`;

  const convert = (kind: Kind, tName: string, list: unknown[]): BundleItem[] => {
    const out: BundleItem[] = [];
    for (const raw of list) {
      if (!isObj(raw) || typeof raw.type !== 'string') continue;
      const allowedParams = PORTABLE[kind][raw.type];
      if (!allowedParams) { warnings.push(`${where(tName)}: "${raw.type}" cannot be shared in a template and was left out`); continue; }
      const item: BundleItem = { type: raw.type };
      let skip = false;
      for (const [k, v] of Object.entries(raw)) {
        if (k === 'type' || v === undefined || v === null || v === '') continue;
        const ref = ID_PARAM[k];
        if (ref) {
          const map = ref === 'role' ? src.roleNames : ref === 'group' ? src.groupNames : src.resolutionNames;
          const n = typeof v === 'number' ? map.get(v) : undefined;
          if (!n) { errors.push(`${where(tName)}: the ${ref === 'role' ? 'project role' : ref} with id ${String(v)} no longer exists. Remove it from the transition first`); skip = true; } else item[ref] = n;
        } else if (allowedParams.includes(k)) item[k] = v;
      }
      if (!skip) out.push(item);
    }
    return out;
  };

  const transitions: BundleTransition[] = src.transitions.map((t) => {
    const from = t.fromStatusId === null ? null : nameOf.get(t.fromStatusId) ?? null;
    const to = nameOf.get(t.toStatusId) ?? '';
    const bt: BundleTransition = { name: t.name, from, to };
    const c = convert('condition', t.name, t.conditions), v = convert('validator', t.name, t.validators), p = convert('postFunction', t.name, t.postFunctions);
    if (c.length) bt.conditions = c;
    if (v.length) bt.validators = v;
    if (p.length) bt.postFunctions = p;
    return bt;
  });
  if (src.transitions.some((t) => (t as { screenId?: number | null }).screenId)) warnings.push('Transition screens are not part of a template and were left out');

  const statuses: BundleStatus[] = src.statuses.map((s) => {
    const o: BundleStatus = { name: s.name, category: s.category };
    if (s.color && HEX.test(s.color)) o.color = s.color;
    if (s.description) o.description = s.description.slice(0, 500);
    if (s.allowNewIssues === false) o.allowNewIssues = false;
    return o;
  });

  const bundle: WorkflowBundle = {
    format: 'veqsio-template', formatVersion: 1, id: slug(src.name), kind: 'workflow', name: src.name,
    description: (meta.description ?? src.description ?? '').trim() || src.name,
    version: meta.version ?? '1.0.0', minVeqsio: currentVersion, author: { name: meta.author.trim() }, license: meta.license.trim(),
    content: { statuses, transitions },
  };
  if (/\bjira\b/i.test(bundle.name)) warnings.push('The name contains a trademark; the marketplace does not accept that in a template name');
  for (const e of validateWorkflowBundle(bundle, currentVersion)) errors.push(e);
  return { bundle, errors, warnings };
}
