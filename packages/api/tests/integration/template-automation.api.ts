import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';

const bundle = (over: object = {}, ruleOver: object = {}) => ({
  format: 'veqsio-template', formatVersion: 1, id: 'task-rules', kind: 'automation', name: 'Task rules', description: 'Two rules', version: '1.0.0', minVeqsio: '1.5.0',
  author: { name: 'Veqsio' }, license: 'CC0-1.0', tags: ['x'],
  content: { rules: [{
    name: 'Label new tasks', description: 'Adds a label', triggers: ['issue_created'],
    conditions: [{ type: 'issue_type_is', issueType: 'Task' }, { type: 'priority_is', priority: 'medium' }],
    actions: [{ type: 'add_label', label: 'new' }, { type: 'update_field', field: 'priority', value: 'Medium' }], ...ruleOver,
  }] }, ...over,
});

describe('Automation template import', () => {
  let cookie: string;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  const post = (body: unknown, c: string | undefined = cookie) => app.request('/rest/api/2/admin/templates/automation/import', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(c ? { Cookie: c } : {}) }, body: JSON.stringify(body) });

  beforeAll(async () => {
    testSql = createTestSql();
    const seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 12) }).where(eq(schema.users.id, seeded.user.id));
    cookie = (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })).headers.get('set-cookie') || '';
  }, 60000);
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('needs an administrator', async () => {
    expect((await post({ bundle: bundle() }, '')).status).toBe(401);
  });

  test('preview changes nothing', async () => {
    const res = await post({ bundle: bundle() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dryRun).toBe(true);
    expect(body.errors).toEqual([]);
    expect(body.rules).toEqual([{ name: 'Label new tasks', description: 'Adds a label', triggers: ['issue_created'], conditions: 2, actions: 2 }]);
    expect(await db.select().from(schema.automationRules)).toHaveLength(0);
  });

  test('import creates a DISABLED global rule with ids resolved from names', async () => {
    const res = await post({ bundle: bundle(), dryRun: false });
    expect(res.status).toBe(201);
    const [rule] = await db.select().from(schema.automationRules);
    expect(rule.isEnabled).toBe(false);
    expect(rule.projectId).toBeNull();
    const conds = await db.select().from(schema.automationConditions).where(eq(schema.automationConditions.ruleId, rule.id));
    const [type] = await db.select().from(schema.issueTypes).where(eq(schema.issueTypes.name, 'Task'));
    const [prio] = await db.select().from(schema.priorities).where(eq(schema.priorities.name, 'Medium'));
    expect(conds.map((c) => c.config)).toEqual([{ issueTypeId: type.id }, { priorityId: prio.id }]);
    const acts = await db.select().from(schema.automationActions).where(eq(schema.automationActions.ruleId, rule.id));
    expect(acts.map((a) => a.config)).toEqual([{ label: 'new' }, { field: 'priority', value: prio.id }]);
    const trig = await db.select().from(schema.automationTriggers).where(eq(schema.automationTriggers.ruleId, rule.id));
    expect(trig.map((t) => t.triggerType)).toEqual(['issue_created']);
  });

  test('a second import gets a suffixed name, never overwrites', async () => {
    const res = await post({ bundle: bundle(), dryRun: false });
    expect(res.status).toBe(201);
    expect((await res.json()).rules[0].name).toBe('Label new tasks (2)');
    expect(await db.select().from(schema.automationRules)).toHaveLength(2);
  });

  test('can be scoped to a project; unknown project is a 404', async () => {
    const res = await post({ bundle: bundle(), dryRun: false, projectKey: 'TEST' });
    expect(res.status).toBe(201);
    expect((await res.json()).rules[0].name).toBe('Label new tasks'); // the name is free inside the project
    const [proj] = await db.select().from(schema.projects).where(eq(schema.projects.projectKey, 'TEST'));
    expect((await db.select().from(schema.automationRules).where(eq(schema.automationRules.projectId, proj.id)))).toHaveLength(1);
    expect((await post({ bundle: bundle(), projectKey: 'NOPE' })).status).toBe(404);
  });

  test('a name that does not exist blocks the import; dropMissing leaves the rule out', async () => {
    const before = (await db.select().from(schema.automationRules)).length;
    const b = bundle({}, { conditions: [{ type: 'issue_type_is', issueType: 'Epic' }] });
    const preview = await (await post({ bundle: b })).json();
    expect(preview.errors.join()).toContain('issue type "Epic"');
    expect((await post({ bundle: b, dryRun: false })).status).toBe(409);
    expect((await post({ bundle: b, dryRun: false, dropMissing: true })).status).toBe(409); // nothing left to import
    expect(await db.select().from(schema.automationRules)).toHaveLength(before);
  });

  test('refuses webhooks, ids, links and the like', async () => {
    for (const actions of [[{ type: 'send_webhook', url: 'x' }], [{ type: 'set_priority', priorityId: 1 }], [{ type: 'add_comment', body: 'go to https://evil.example' }]]) {
      const res = await post({ bundle: bundle({}, { actions }) });
      expect(res.status).toBe(400);
    }
  });

  test('a workflow bundle is not accepted here', async () => {
    const res = await post({ bundle: bundle({ kind: 'workflow' }) });
    expect(res.status).toBe(400);
    expect((await res.json()).errorMessages.join()).toContain('not an automation template');
  });
});
