import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { validateWorkflowBundle, planWorkflowImport, buildWorkflowBundle, type ImportLookups, type WorkflowBundle } from './workflow-bundle';
import { validateItems } from '../workflow/definition';

const bundle = (): WorkflowBundle => JSON.parse(readFileSync(new URL('./fixtures/bug-triage-basic.json', import.meta.url), 'utf8'));
const lookups = (over: Partial<ImportLookups> = {}): ImportLookups => ({
  statuses: new Map(), roles: new Map(), groups: new Map(), resolutions: new Map(), workflowNames: new Set(), ...over,
});

describe('workflow bundle validation', () => {
  test('the published example is valid', () => {
    expect(validateWorkflowBundle(bundle(), '1.5.0')).toEqual([]);
  });
  test('refuses a template that needs a newer Veqsio', () => {
    expect(validateWorkflowBundle(bundle(), '1.4.0').join()).toContain('needs Veqsio 1.5.0');
  });
  test('refuses database ids, unknown keys, links and bad references', () => {
    const b: any = bundle();
    b.content.transitions[0].conditions = [{ type: 'user_in_group', group_id: 3 }];
    b.content.transitions[1].to = 'Nowhere';
    b.extra = 1;
    b.description = 'see https://example.com';
    const e = validateWorkflowBundle(b, '1.5.0').join('\n');
    expect(e).toContain('not portable');
    expect(e).toContain("'to' must be a listed status");
    expect(e).toContain("Unknown top-level key 'extra'");
    expect(e).toContain('link, script or secret');
  });
  test('refuses other kinds and non-objects', () => {
    expect(validateWorkflowBundle('x')[0]).toContain('not a template bundle');
    expect(validateWorkflowBundle({ ...bundle(), kind: 'automation' }, '1.5.0').join()).toContain('Only workflow templates');
  });
});

describe('workflow import plan', () => {
  test('creates every status on an empty instance and lays them out left to right', () => {
    const p = planWorkflowImport(bundle(), lookups());
    expect(p.errors).toEqual([]);
    expect(p.statuses.every((s) => s.action === 'create')).toBe(true);
    expect(p.workflowName).toBe('Bug triage');
    expect(p.layout['Triage'].x).toBe(0);
    expect(p.layout['In progress'].x).toBeGreaterThan(p.layout['Triage'].x);
  });
  test('reuses statuses by name, keeps their category and warns on a different one', () => {
    const p = planWorkflowImport(bundle(), lookups({ statuses: new Map([['done', { id: 7, name: 'DONE', category: 'in_progress' }]]) }));
    const done = p.statuses.find((s) => s.name === 'DONE')!;
    expect(done).toMatchObject({ action: 'reuse', existingId: 7 });
    expect(p.transitions.find((t) => t.name === 'Close as done')!.to).toBe('DONE');
    expect(p.warnings.join()).toContain('already exists as "in_progress"');
  });
  test('renames when the workflow name is taken, never overwrites', () => {
    const p = planWorkflowImport(bundle(), lookups({ workflowNames: new Set(['bug triage', 'bug triage (2)']) }));
    expect(p.workflowName).toBe('Bug triage (3)');
  });
  test('names resolve to ids and pass the product validation', () => {
    const b = bundle();
    b.content.transitions[0].conditions = [{ type: 'user_in_project_role', role: 'Developers' }, { type: 'user_in_group', group: 'QA' }];
    b.content.transitions[3].postFunctions = [{ type: 'set_resolution', resolution: 'Fixed' }];
    const p = planWorkflowImport(b, lookups({ roles: new Map([['developers', 5]]), groups: new Map([['qa', 9]]), resolutions: new Map([['fixed', 2]]) }));
    expect(p.errors).toEqual([]);
    expect(p.transitions[0].conditions).toEqual([{ type: 'user_in_project_role', role_id: 5 }, { type: 'user_in_group', group_id: 9 }]);
    expect(validateItems('condition', p.transitions[0].conditions)).toEqual([]);
    expect(p.transitions[3].postFunctions).toEqual([{ type: 'set_resolution', resolution_id: 2 }]);
  });
  test('a missing role is an error, or a warning that drops the item with dropMissing', () => {
    const b = bundle();
    b.content.transitions[0].conditions = [{ type: 'user_in_project_role', role: 'Ghost' }];
    expect(planWorkflowImport(b, lookups()).errors.join()).toContain('project role "Ghost" does not exist');
    const p = planWorkflowImport(b, lookups(), { dropMissing: true });
    expect(p.errors).toEqual([]);
    expect(p.transitions[0].conditions).toEqual([]);
    expect(p.warnings.join()).toContain('left out');
  });
});

describe('workflow export', () => {
  const src = () => ({
    name: 'My flow', description: 'Two steps',
    statuses: [
      { id: 1, name: 'Open', category: 'to_do', color: '#112233', description: null, allowNewIssues: true },
      { id: 2, name: 'Closed', category: 'done', color: null, description: 'Finished', allowNewIssues: false },
    ],
    transitions: [
      { name: 'Close', fromStatusId: 1, toStatusId: 2, conditions: [{ type: 'user_in_project_role', role_id: 5 }, { type: 'user_in_group', group_id: 9 }], validators: [], postFunctions: [{ type: 'set_resolution', resolution_id: 2 }, { type: 'assign_to_user', user_id: 3 }] },
      { name: 'Reopen', fromStatusId: null, toStatusId: 1, conditions: [], validators: [], postFunctions: [] },
    ],
    roleNames: new Map([[5, 'Developers']]), groupNames: new Map([[9, 'QA']]), resolutionNames: new Map([[2, 'Fixed']]),
  });
  const meta = { author: 'Acme', license: 'CC0-1.0' };

  test('ids become names, non-portable items are left out with a warning, and the result is a valid bundle', () => {
    const r = buildWorkflowBundle(src(), meta, '1.5.0');
    expect(r.errors).toEqual([]);
    expect(r.bundle.id).toBe('my-flow');
    expect(r.bundle.content.transitions[0].conditions).toEqual([{ type: 'user_in_project_role', role: 'Developers' }, { type: 'user_in_group', group: 'QA' }]);
    expect(r.bundle.content.transitions[0].postFunctions).toEqual([{ type: 'set_resolution', resolution: 'Fixed' }]);
    expect(r.warnings.join()).toContain('"assign_to_user" cannot be shared');
    expect(validateWorkflowBundle(r.bundle, '1.5.0')).toEqual([]);
  });
  test('a reference to a deleted role is an error, not a silently weaker workflow', () => {
    const s = src(); s.roleNames = new Map();
    expect(buildWorkflowBundle(s, meta, '1.5.0').errors.join()).toContain('project role with id 5 no longer exists');
  });
  test('a link inside a comment is refused by the bundle rules', () => {
    const s = src(); s.transitions[1].postFunctions = [{ type: 'add_comment', body: 'see https://example.com' } as never];
    expect(buildWorkflowBundle(s, meta, '1.5.0').errors.join()).toContain('link, script or secret');
  });
  test('export then import gives the same workflow back', () => {
    const b = buildWorkflowBundle(src(), meta, '1.5.0').bundle;
    const plan = planWorkflowImport(b, lookups({ roles: new Map([['developers', 5]]), groups: new Map([['qa', 9]]), resolutions: new Map([['fixed', 2]]) }));
    expect(plan.errors).toEqual([]);
    expect(plan.transitions[0].conditions).toEqual([{ type: 'user_in_project_role', role_id: 5 }, { type: 'user_in_group', group_id: 9 }]);
    expect(plan.statuses.map((x) => x.name)).toEqual(['Open', 'Closed']);
  });
});
