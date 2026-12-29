import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';

describe('Issue create accepts a project key, as Jira clients send it', () => {
  let seeded: any;
  let cookie: string;
  let testSql: ReturnType<typeof createTestSql>;
  const post = (path: string, body: unknown) =>
    app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
  const fields = (project: unknown, extra: Record<string, unknown> = {}) => ({ fields: { project, issuetype: { id: seeded.issueType.id }, summary: 'By key', priority: { id: seeded.priority.id }, ...extra } });

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    const db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 12) }).where(eq(schema.users.id, seeded.user.id));
    const login = await app.request('/rest/auth/1/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    cookie = login.headers.get('set-cookie') || '';
  });
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); });

  test('creates by key and by id', async () => {
    for (const project of [{ key: 'TEST' }, { key: 'test' }, { id: seeded.project.id }, { id: String(seeded.project.id) }]) {
      const res = await post('/rest/api/2/issue', fields(project));
      expect(res.status).toBe(201);
      expect((await res.json()).key).toMatch(/^TEST-\d+$/);
    }
    const bulk = await post('/rest/api/2/issue/bulk', { issueUpdates: [fields({ key: 'TEST' })] });
    expect(bulk.status).toBe(201);
  });

  test('says what is wrong with a 400, never a server error', async () => {
    const cases: Array<[unknown, RegExp]> = [
      [fields({ key: 'NOPE' }), /Project not found/],
      [fields({ id: 999999 }), /Project not found/],
      [fields({ id: 'abc' }), /Project not found/],
      [fields(undefined), /project is required/],
      [fields({ key: 'TEST' }, { issuetype: { name: 'Task' } }), /issue type is required/],
      [fields({ key: 'TEST' }, { summary: '  ' }), /summary is required/],
    ];
    for (const [body, message] of cases) {
      const res = await post('/rest/api/2/issue', body);
      expect(res.status).toBe(400);
      expect((await res.json()).errorMessages[0]).toMatch(message);
    }
  });
});
