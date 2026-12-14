import { describe, expect, test } from 'bun:test';
import { validateAutomationBundle, planAutomationImport, type AutomationBundle, type AutomationLookups } from './automation-bundle';

const bundle = (rules: unknown[] = [rule()], over: object = {}): AutomationBundle => ({
  format: 'veqsio-template', formatVersion: 1, id: 'x-rules', kind: 'automation', name: 'Triage rules', description: 'd', version: '1.0.0', minVeqsio: '1.5.0',
  author: { name: 'Veqsio' }, license: 'CC0-1.0', tags: ['t'], content: { rules: rules as never }, ...over,
});
function rule(over: object = {}) {
  return {
    name: 'Label urgent bugs', description: 'Adds a label', triggers: ['issue_created'],
    conditions: [{ type: 'issue_type_is', issueType: 'Bug' }, { type: 'priority_is', priority: 'High' }],
    actions: [{ type: 'add_label', label: 'urgent' }, { type: 'update_field', field: 'priority', value: 'Highest' }], ...over,
  };
}
const lookups = (over: Partial<AutomationLookups> = {}): AutomationLookups => ({
  issueTypes: new Map([['bug', 3]]), priorities: new Map([['high', 2], ['highest', 1]]), statuses: new Map([['open', 7]]), resolutions: new Map([['done', 9]]), ruleNames: new Set(), ...over,
});

describe('validateAutomationBundle', () => {
  test('a good bundle has no errors', () => expect(validateAutomationBundle(bundle(), '1.5.0')).toEqual([]));
  test('needs a newer Veqsio, wrong kind, unknown keys', () => {
    expect(validateAutomationBundle(bundle([rule()], { minVeqsio: '9.0.0' }), '1.5.0').join()).toContain('needs Veqsio 9.0.0');
    expect(validateAutomationBundle(bundle([rule()], { kind: 'workflow' }), '1.5.0').join()).toContain('not an automation template');
    expect(validateAutomationBundle(bundle([rule({ x: 1 })]), '1.5.0').join()).toContain("unknown key 'x'");
  });
  test('refuses what is not portable or dangerous', () => {
    const errs = (r: object) => validateAutomationBundle(bundle([rule(r)]), '1.5.0').join(' | ');
    expect(errs({ actions: [{ type: 'send_webhook', url: 'x' }] })).toContain("unsupported type 'send_webhook'");
    expect(errs({ actions: [{ type: 'assign_issue', assigneeId: 3 }] })).toContain("unsupported type 'assign_issue'");
    expect(errs({ actions: [{ type: 'transition_issue', transitionId: 3 }] })).toContain("unsupported type 'transition_issue'");
    expect(errs({ actions: [{ type: 'set_priority', priorityId: 2 }] })).toContain('database id');
    expect(errs({ actions: [{ type: 'add_comment', body: 'see https://evil.example' }] })).toContain('link, script');
    expect(errs({ triggers: ['issue_deleted'] })).toContain('triggers must list');
    expect(errs({ actions: [{ type: 'update_field', field: 'status', value: 'Done' }] })).toContain("'field' must be one of");
    expect(errs({ conditions: [{ type: 'field_equals', field: 'priority', value: 'x' }] })).toContain("'field' must be one of");
    expect(errs({ actions: [] })).toContain('actions must be a list of 1 to 10');
  });
  test('duplicate rule names and too many rules', () => {
    expect(validateAutomationBundle(bundle([rule(), rule()]), '1.5.0').join()).toContain('used twice');
    expect(validateAutomationBundle(bundle(Array.from({ length: 11 }, (_, i) => rule({ name: `r${i}` }))), '1.5.0').join()).toContain('At most 10 rules');
  });
});

describe('planAutomationImport', () => {
  test('names become ids', () => {
    const p = planAutomationImport(bundle(), lookups());
    expect(p.errors).toEqual([]);
    const r = p.rules[0];
    expect(r.conditions).toEqual([{ conditionType: 'issue_type_is', config: { issueTypeId: 3 } }, { conditionType: 'priority_is', config: { priorityId: 2 } }]);
    expect(r.actions).toEqual([{ actionType: 'add_label', config: { label: 'urgent' } }, { actionType: 'update_field', config: { field: 'priority', value: 1 } }]);
    expect(r.triggers).toEqual([{ triggerType: 'issue_created', config: {} }]);
  });
  test('a missing name is an error, never a silently broader rule', () => {
    const p = planAutomationImport(bundle(), lookups({ issueTypes: new Map() }));
    expect(p.errors.join()).toContain('issue type "Bug"');
    expect(p.rules).toEqual([]);
  });
  test('dropMissing leaves the whole rule out and keeps the others', () => {
    const b = bundle([rule(), rule({ name: 'Other', conditions: [], actions: [{ type: 'log_action', message: 'hi' }] })]);
    const p = planAutomationImport(b, lookups({ issueTypes: new Map() }), { dropMissing: true });
    expect(p.errors).toEqual([]);
    expect(p.rules.map((r) => r.name)).toEqual(['Other']);
    expect(p.warnings.join()).toContain('left out');
    expect(planAutomationImport(bundle(), lookups({ issueTypes: new Map() }), { dropMissing: true }).errors.join()).toContain('Nothing to import');
  });
  test('a taken name gets a suffix', () => {
    const p = planAutomationImport(bundle(), lookups({ ruleNames: new Set(['label urgent bugs']) }));
    expect(p.rules[0].name).toBe('Label urgent bugs (2)');
    expect(p.warnings.join()).toContain('already exists');
  });
  test('JQL gets a warning to test first', () => {
    const p = planAutomationImport(bundle([rule({ conditions: [{ type: 'jql_match', jql: 'priority = High' }] })]), lookups());
    expect(p.warnings.join()).toContain('JQL');
  });
});
