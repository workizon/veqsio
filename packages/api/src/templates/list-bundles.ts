import { VERSION } from '../version';
import { FORBIDDEN, SEMVER, MAX_BUNDLE_BYTES, compareSemver, isObj } from './workflow-bundle';
import { tokenize, parseJQLTokens } from '../jql';

/**
 * Two simple template kinds of the "veqsio-template" format v1 (see the veqsio-marketplace repository, docs/FORMAT.md):
 *   - "canned-responses": reply texts for one service desk (content.responses: [{ title, body }])
 *   - "filters":          saved JQL filters (content.filters: [{ name, jql }])
 * Pure: nothing here touches the database. Nothing is ever overwritten; a taken name gets a "(2)" suffix.
 * Imported filters belong to the importing admin, are private (no shares) and not starred.
 */

export type ListKind = 'canned-responses' | 'filters';
const KEY: Record<ListKind, 'responses' | 'filters'> = { 'canned-responses': 'responses', filters: 'filters' };
const SPEC: Record<ListKind, { name: string; text: string; nameMax: number; textMax: number; max: number }> = {
  'canned-responses': { name: 'title', text: 'body', nameMax: 200, textMax: 10_000, max: 50 },
  filters: { name: 'name', text: 'jql', nameMax: 255, textMax: 2000, max: 30 },
};

export interface ListBundle {
  format: 'veqsio-template'; formatVersion: 1; id: string; kind: ListKind; name: string; description: string
  version: string; minVeqsio: string; author: { name: string }; license: string; tags?: string[]
  content: { responses?: Array<{ title: string; body: string }>; filters?: Array<{ name: string; jql: string }> }
}

export function validateListBundle(kind: ListKind, raw: unknown, currentVersion: string = VERSION): string[] {
  const errors: string[] = [];
  if (!isObj(raw)) return ['The file is not a template bundle (expected a JSON object)'];
  const text = JSON.stringify(raw);
  if (text.length > MAX_BUNDLE_BYTES) errors.push('The bundle is larger than 256 KB');
  if (FORBIDDEN.test(text)) errors.push('The bundle contains a link, script or secret-looking text, which bundles must not');
  if (raw.format !== 'veqsio-template') errors.push("format must be 'veqsio-template'");
  if (raw.formatVersion !== 1) errors.push('This bundle format version is not supported (expected 1)');
  if (raw.kind !== kind) errors.push(`This is not a ${kind} template (got '${String(raw.kind)}')`);
  for (const k of ['name', 'description', 'license']) if (typeof raw[k] !== 'string' || !(raw[k] as string).trim()) errors.push(`${k} is required`);
  if (typeof raw.version !== 'string' || !SEMVER.test(raw.version)) errors.push('version must look like 1.2.3');
  if (typeof raw.minVeqsio !== 'string' || !SEMVER.test(raw.minVeqsio)) errors.push('minVeqsio must look like 1.2.3');
  else if (compareSemver(raw.minVeqsio, currentVersion) > 0) errors.push(`This template needs Veqsio ${raw.minVeqsio} or newer (this server runs ${currentVersion})`);
  if (!isObj(raw.author) || typeof raw.author.name !== 'string' || !raw.author.name.trim()) errors.push('author.name is required');
  const allowed = ['format', 'formatVersion', 'id', 'kind', 'name', 'description', 'version', 'minVeqsio', 'author', 'license', 'tags', 'content'];
  for (const k of Object.keys(raw)) if (!allowed.includes(k)) errors.push(`Unknown top-level key '${k}'`);
  if (!isObj(raw.content)) return [...errors, 'content is required'];
  const key = KEY[kind]; const spec = SPEC[kind];
  for (const k of Object.keys(raw.content)) if (k !== key) errors.push(`Unknown key '${k}' in content`);
  const items = raw.content[key];
  if (!Array.isArray(items) || !items.length) return [...errors, `content.${key} must be a non-empty list`];
  if (items.length > spec.max) errors.push(`At most ${spec.max} items`);
  const seen = new Set<string>();
  items.forEach((it, i) => {
    const w = `Item #${i + 1}`;
    if (!isObj(it)) { errors.push(`${w}: must be an object`); return; }
    for (const k of Object.keys(it)) if (k !== spec.name && k !== spec.text) errors.push(`${w}: unknown key '${k}'`);
    const nm = it[spec.name]; const tx = it[spec.text];
    if (typeof nm !== 'string' || !nm.trim() || nm.length > spec.nameMax) { errors.push(`${w}: '${spec.name}' is required text of at most ${spec.nameMax} characters`); return; }
    if (typeof tx !== 'string' || !tx.trim() || tx.length > spec.textMax) errors.push(`${w}: '${spec.text}' is required text of at most ${spec.textMax} characters`);
    if (seen.has(nm.toLowerCase())) errors.push(`${w}: the ${spec.name} '${nm}' is used twice`);
    seen.add(nm.toLowerCase());
    if (kind === 'filters' && typeof tx === 'string') {
      // Syntax only: names (statuses, projects, users) are resolved when the filter runs, on the importing instance.
      try { parseJQLTokens(tokenize(tx)); } catch (e) { errors.push(`${w}: invalid JQL: ${e instanceof Error ? e.message : String(e)}`); }
    }
  });
  return errors;
}

export interface ListPlan { items: Array<{ name: string; text: string }>; errors: string[]; warnings: string[] }

function nextFreeName(name: string, taken: Set<string>, max: number): string {
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; n < 1000; n++) {
    const cand = `${name.slice(0, max - 8)} (${n})`;
    if (!taken.has(cand.toLowerCase())) return cand;
  }
  return `${name.slice(0, max - 20)} (${Date.now()})`;
}

/** `taken`: lower-case names already present in the target (the desk's responses, or the importing user's filters). */
export function planListImport(bundle: ListBundle, taken: Set<string>): ListPlan {
  const kind = bundle.kind; const spec = SPEC[kind];
  const plan: ListPlan = { items: [], errors: [], warnings: [] };
  const used = new Set(taken);
  const src = (kind === 'filters' ? bundle.content.filters : bundle.content.responses) as Array<Record<string, string>>;
  for (const it of src) {
    const name = nextFreeName(it[spec.name], used, spec.nameMax);
    used.add(name.toLowerCase());
    if (name !== it[spec.name]) plan.warnings.push(`"${it[spec.name]}" already exists here; this one will be called "${name}"`);
    plan.items.push({ name, text: it[spec.text] });
  }
  if (kind === 'filters') plan.warnings.push('Filters are created private (not shared, not starred); share them yourself once you have checked the results');
  return plan;
}
