/** Workflow template import: creating the project roles and groups the template names. */
import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import app from '../../src/app';

const bundle = {
  format: 'veqsio-template', formatVersion: 1, id: 'sec', kind: 'workflow', name: 'Security flow', description: 'd', version: '1.0.0', minVeqsio: '1.5.0',
  author: { name: 'Veqsio' }, license: 'CC0-1.0', tags: ['x'],
  content: {
    statuses: [{ name: 'Reported', category: 'to_do' }, { name: 'Fixed', category: 'done' }],
    transitions: [
      { name: 'Report', from: null, to: 'Reported' },
      { name: 'Fix', from: 'Reported', to: 'Fixed', conditions: [{ type: 'user_in_project_role', role: 'Security Team' }, { type: 'user_in_group', group: 'Risk Owners' }] },
    ],
  },
};

describe('Workflow template import', () => {
  let cookie: string;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  const post = (body: unknown) => app.request('/rest/api/2/admin/templates/workflow/import', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
  const roles = () => db.select().from(schema.projectRoles).where(eq(schema.projectRoles.name, 'Security Team'));
  const groups = () => db.select().from(schema.groups).where(eq(schema.groups.name, 'Risk Owners'));

  beforeAll(async () => {
    testSql = createTestSql();
    const seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 4) }).where(eq(schema.users.id, seeded.user.id));
    cookie = (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })).headers.get('set-cookie') || '';
  }, 60000);
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('without the option the missing names stop the import', async () => {
    const body = await (await post({ bundle })).json();
    expect(body.errors.join()).toContain('project role "Security Team" does not exist here');
    expect((await post({ bundle, dryRun: false })).status).toBe(409);
  });

  test('the preview announces what will be created and creates nothing', async () => {
    const body = await (await post({ bundle, createMissing: true })).json();
    expect(body.errors).toEqual([]);
    expect(body.warnings.join()).toContain('Group "Risk Owners" will be created');
    expect(await roles()).toHaveLength(0);
    expect(await groups()).toHaveLength(0);
  });

  test('the import creates them once and points the conditions at them', async () => {
    const res = await post({ bundle, createMissing: true, dryRun: false });
    expect(res.status).toBe(201);
    const [role] = await roles();
    const [group] = await groups();
    const rows = await db.select().from(schema.workflowTransitions).where(eq(schema.workflowTransitions.workflowId, (await res.json()).id));
    const stored = JSON.stringify(rows.map((r) => r.conditions));
    expect(stored).toContain(String(role!.id));
    expect(stored).toContain(String(group!.id));
    expect(stored).not.toContain('2000000000');
    expect((await post({ bundle, createMissing: true, dryRun: false })).status).toBe(201);
    expect(await roles()).toHaveLength(1);
  });
});
