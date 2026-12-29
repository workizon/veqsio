import { VERSION } from '../version';
import { FORBIDDEN, SEMVER, MAX_BUNDLE_BYTES, compareSemver, isObj, type BundleItem } from './workflow-bundle';

/**
 * Automation rule templates ("veqsio-template" format v1, kind "automation"; see the veqsio-marketplace repository, docs/FORMAT.md).
 * Pure: this module checks a bundle and turns it into an import plan WITHOUT touching the database; the route supplies the lookups.
 *
 * Only what can travel between instances is allowed. Issue types, priorities, statuses and resolutions are written by NAME and resolved here.
 * Not portable, so not allowed: actions that point at people, other issues, URLs or mail addresses (assign, create issue, link issue,
 * webhook, e-mail) and workflow transitions (their ids belong to one workflow). Imported rules always arrive DISABLED.
 */

export const TRIGGERS = ['issue_created', 'issue_updated', 'issue_commented', 'issue_transitioned', 'manual'] as const;
const TEXT_FIELDS = ['summary', 'description', 'environment', 'key'];
const NAME_FIELDS = ['priority', 'resolution'];
const NAME_RE = /^[a-z_]{2,40}$/;

type Ref = 'issueType' | 'priority' | 'status' | 'resolution';
interface ItemSpec { params: string[]; required: string[]; ref?: { param: string; kind: Ref; to: string } }
const CONDITIONS: Record<string, ItemSpec> = {
  jql_match: { params: ['jql'], required: ['jql'] },
  field_equals: { params: ['field', 'value'], required: ['field', 'value'] },
  field_changed: { params: ['field'], required: ['field'] },
  issue_type_is: { params: ['issueType'], required: ['issueType'], ref: { param: 'issueType', kind: 'issueType', to: 'issueTypeId' } },
  priority_is: { params: ['priority'], required: ['priority'], ref: { param: 'priority', kind: 'priority', to: 'priorityId' } },
  status_is: { params: ['status'], required: ['status'], ref: { param: 'status', kind: 'status', to: 'statusId' } },
  reporter_is_current_user: { params: [], required: [] },
  issue_is_subtask: { params: [], required: [] },
};
const ACTIONS: Record<string, ItemSpec> = {
  add_comment: { params: ['body'], required: ['body'] },
  add_label: { params: ['label'], required: ['label'] },
  remove_label: { params: ['label'], required: ['label'] },
  set_priority: { params: ['priority'], required: ['priority'], ref: { param: 'priority', kind: 'priority', to: 'priorityId' } },
  update_field: { params: ['field', 'value'], required: ['field', 'value'] },
  log_action: { params: ['message'], required: ['message'] },
};

export interface BundleRule { name: string; description?: string; triggers: string[]; conditions?: BundleItem[]; actions: BundleItem[] }
export interface AutomationBundle {
  format: 'veqsio-template'; formatVersion: 1; id: string; kind: 'automation'; name: string; description: string
  version: string; minVeqsio: string; author: { name: string }; license: string; tags?: string[]
  content: { rules: BundleRule[] }
}

const MAX_RULES = 10;
const LIMITS: Record<string, number> = { jql: 2000, body: 5000, message: 500, label: 100, value: 1000 };

function checkItem(where: string, specs: Record<string, ItemSpec>, it: unknown, errors: string[]) {
  if (!isObj(it)) { errors.push(`${where}: must be an object`); return; }
  const spec = specs[String(it.type)];
  if (!spec) { errors.push(`${where}: unsupported type '${String(it.type)}'`); return; }
  for (const k of Object.keys(it)) {
    if (k === 'type') continue;
    if (/_id$|Id$/.test(k)) errors.push(`${where}: '${k}' is a database id and is not portable`);
    else if (!spec.params.includes(k)) errors.push(`${where}: unknown parameter '${k}'`);
  }
  for (const k of spec.required) if (typeof it[k] !== 'string' || !(it[k] as string).trim()) errors.push(`${where}: '${k}' is required text`);
  for (const k of spec.params) if (typeof it[k] === 'string' && (it[k] as string).length > (LIMITS[k] ?? 255)) errors.push(`${where}: '${k}' is too long`);
  if (it.type === 'field_equals' && typeof it.field === 'string' && !TEXT_FIELDS.includes(it.field)) errors.push(`${where}: 'field' must be one of ${TEXT_FIELDS.join(', ')}`);
  if (it.type === 'field_changed' && typeof it.field === 'string' && !NAME_RE.test(it.field)) errors.push(`${where}: 'field' is not a valid field name`);
  if (it.type === 'update_field' && typeof it.field === 'string' && ![...TEXT_FIELDS.filter((f) => f !== 'key'), ...NAME_FIELDS].includes(it.field)) errors.push(`${where}: 'field' must be one of summary, description, environment, priority, resolution`);
}

/** Structural check of an automation bundle. Returns human readable errors (empty = valid). */
export function validateAutomationBundle(raw: unknown, currentVersion: string = VERSION): string[] {
  const errors: string[] = [];
  if (!isObj(raw)) return ['The file is not a template bundle (expected a JSON object)'];
  const text = JSON.stringify(raw);
  if (text.length > MAX_BUNDLE_BYTES) errors.push('The bundle is larger than 256 KB');
  if (FORBIDDEN.test(text)) errors.push('The bundle contains a link, script or secret-looking text, which bundles must not');
  if (raw.format !== 'veqsio-template') errors.push("format must be 'veqsio-template'");
  if (raw.formatVersion !== 1) errors.push('This bundle format version is not supported (expected 1)');
  if (raw.kind !== 'automation') errors.push(`This is not an automation template (got '${String(raw.kind)}')`);
  for (const k of ['name', 'description', 'license']) if (typeof raw[k] !== 'string' || !(raw[k] as string).trim()) errors.push(`${k} is required`);
  if (typeof raw.version !== 'string' || !SEMVER.test(raw.version)) errors.push('version must look like 1.2.3');
  if (typeof raw.minVeqsio !== 'string' || !SEMVER.test(raw.minVeqsio)) errors.push('minVeqsio must look like 1.2.3');
  else if (compareSemver(raw.minVeqsio, currentVersion) > 0) errors.push(`This template needs Veqsio ${raw.minVeqsio} or newer (this server runs ${currentVersion})`);
  if (!isObj(raw.author) || typeof raw.author.name !== 'string' || !raw.author.name.trim()) errors.push('author.name is required');
  const allowed = ['format', 'formatVersion', 'id', 'kind', 'name', 'description', 'version', 'minVeqsio', 'author', 'license', 'tags', 'content'];
  for (const k of Object.keys(raw)) if (!allowed.includes(k)) errors.push(`Unknown top-level key '${k}'`);
  if (!isObj(raw.content)) return [...errors, 'content is required'];
  for (const k of Object.keys(raw.content)) if (k !== 'rules') errors.push(`Unknown key '${k}' in content`);
  const rules = raw.content.rules;
  if (!Array.isArray(rules) || !rules.length) return [...errors, 'content.rules must be a non-empty list'];
  if (rules.length > MAX_RULES) errors.push(`At most ${MAX_RULES} rules`);
  const names = new Set<string>();
  rules.forEach((r, i) => {
    const w = `Rule #${i + 1}`;
    if (!isObj(r) || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 255) { errors.push(`${w}: needs a name of at most 255 characters`); return; }
    if (names.has(r.name.toLowerCase())) errors.push(`${w}: the name '${r.name}' is used twice`);
    names.add(r.name.toLowerCase());
    for (const k of Object.keys(r)) if (!['name', 'description', 'triggers', 'conditions', 'actions'].includes(k)) errors.push(`${w}: unknown key '${k}'`);
    if (r.description !== undefined && (typeof r.description !== 'string' || r.description.length > 1000)) errors.push(`${w}: description must be text of at most 1000 characters`);
    if (!Array.isArray(r.triggers) || !r.triggers.length || r.triggers.length > 5 || r.triggers.some((t) => !(TRIGGERS as readonly string[]).includes(String(t)))) errors.push(`${w}: triggers must list 1 to 5 of ${TRIGGERS.join(', ')}`);
    if (r.conditions !== undefined && (!Array.isArray(r.conditions) || r.conditions.length > 10)) errors.push(`${w}: conditions must be a list of at most 10`);
    else (r.conditions as unknown[] | undefined)?.forEach((c, j) => checkItem(`${w} condition #${j + 1}`, CONDITIONS, c, errors));
    if (!Array.isArray(r.actions) || !r.actions.length || r.actions.length > 10) errors.push(`${w}: actions must be a list of 1 to 10`);
    else r.actions.forEach((a, j) => checkItem(`${w} action #${j + 1}`, ACTIONS, a, errors));
  });
  return errors;
}

export interface AutomationLookups {
  issueTypes: Map<string, number>;
  priorities: Map<string, number>;
  statuses: Map<string, number>;
  resolutions: Map<string, number>;
  /** Names of the rules already in the target scope (the project, or the global rules), lower-case. */
  ruleNames: Set<string>;
}
export interface PlannedRule {
  name: string;
  description: string | null;
  triggers: Array<{ triggerType: string; config: Record<string, unknown> }>;
  conditions: Array<{ conditionType: string; config: Record<string, unknown> }>;
  actions: Array<{ actionType: string; config: Record<string, unknown> }>;
}
export interface AutomationPlan { rules: PlannedRule[]; errors: string[]; warnings: string[] }

function nextFreeName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; n < 1000; n++) {
    const cand = `${name} (${n})`.slice(0, 255);
    if (!taken.has(cand.toLowerCase())) return cand;
  }
  return `${name} (${Date.now()})`.slice(0, 255);
}

/**
 * A name that does not exist here is an error: leaving a condition out would make the rule fire more often than its author meant.
 * With `dropMissing` the whole rule is left out instead (a warning), never just the condition.
 */
export function planAutomationImport(bundle: AutomationBundle, lookups: AutomationLookups, opts: { dropMissing?: boolean } = {}): AutomationPlan {
  const plan: AutomationPlan = { rules: [], errors: [], warnings: [] };
  const taken = new Set(lookups.ruleNames);
  const maps: Record<Ref, Map<string, number>> = { issueType: lookups.issueTypes, priority: lookups.priorities, status: lookups.statuses, resolution: lookups.resolutions };
  const label: Record<Ref, string> = { issueType: 'issue type', priority: 'priority', status: 'status', resolution: 'resolution' };

  for (const r of bundle.content.rules) {
    const missing: string[] = [];
    const resolve = (kind: Ref, name: string): number | null => {
      const id = maps[kind].get(name.toLowerCase());
      if (id === undefined) { missing.push(`${label[kind]} "${name}"`); return null; }
      return id;
    };
    const conditions = (r.conditions ?? []).map((c) => {
      const spec = CONDITIONS[c.type]; const config: Record<string, unknown> = {};
      for (const p of spec.params) {
        if (spec.ref?.param === p) { const id = resolve(spec.ref.kind, String(c[p])); config[spec.ref.to] = id; }
        else config[p] = c[p];
      }
      return { conditionType: c.type, config };
    });
    const actions = r.actions.map((a) => {
      const spec = ACTIONS[a.type]; const config: Record<string, unknown> = {};
      for (const p of spec.params) {
        if (spec.ref?.param === p) config[spec.ref.to] = resolve(spec.ref.kind, String(a[p]));
        else if (a.type === 'update_field' && p === 'value' && NAME_FIELDS.includes(String(a.field))) config.value = resolve(a.field === 'priority' ? 'priority' : 'resolution', String(a.value));
        else config[p] = a[p];
      }
      return { actionType: a.type, config };
    });
    if (missing.length) {
      const names = [...new Set(missing)];
      // same shape as the workflow import messages: the page groups equal reasons and offers to leave them out
      const msg = `Rule "${r.name}": ${names.join(', ')} ${names.length > 1 ? 'do' : 'does'} not exist here`;
      if (opts.dropMissing) plan.warnings.push(`${msg}, so the rule was left out`); else plan.errors.push(`${msg}. Create ${names.length > 1 ? 'them' : 'it'} first, or import without it`);
      continue;
    }
    const name = nextFreeName(r.name, taken);
    taken.add(name.toLowerCase());
    if (name !== r.name) plan.warnings.push(`A rule named "${r.name}" already exists here; this one will be called "${name}"`);
    plan.rules.push({ name, description: r.description ?? null, triggers: r.triggers.map((t) => ({ triggerType: t, config: {} })), conditions, actions });
  }
  if (!plan.rules.length && !plan.errors.length) plan.errors.push('Nothing to import: every rule was left out');
  if (plan.rules.some((r) => r.conditions.some((c) => c.conditionType === 'jql_match'))) plan.warnings.push('A condition uses JQL; it is checked when the rule runs, so test the rule before enabling it');
  return plan;
}
