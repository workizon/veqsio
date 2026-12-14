import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';

const base = { format: 'veqsio-template', formatVersion: 1, version: '1.0.0', minVeqsio: '1.5.0', author: { name: 'Veqsio' }, license: 'CC0-1.0', description: 'd' };
const canned = () => ({ ...base, id: 'replies', kind: 'canned-responses', name: 'Replies', content: { responses: [{ title: 'Thanks', body: 'Thank you.' }, { title: 'Need info', body: 'Could you tell us more?' }] } });
const filters = () => ({ ...base, id: 'f', kind: 'filters', name: 'Filters', content: { filters: [{ name: 'My open', jql: 'assignee = currentUser() AND resolution = Unresolved' }] } });

describe('Canned response and filter template import', () => {
  let cookie: string;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let adminId: number;
  const post = (kind: string, body: unknown, c: string | undefined = cookie) => app.request(`/rest/api/2/admin/templates/${kind}/import`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(c ? { Cookie: c } : {}) }, body: JSON.stringify(body) });

  beforeAll(async () => {
    testSql = createTestSql();
    const seeded = await seedTestData(testSql);
    adminId = seeded.user.id;
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 12) }).where(eq(schema.users.id, seeded.user.id));
    await db.insert(schema.serviceDesks).values({ projectId: seeded.project.id, name: 'Help', slug: 'help' });
    cookie = (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })).headers.get('set-cookie') || '';
  }, 60000);
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('needs an administrator', async () => {
    expect((await post('filters', { bundle: filters() }, '')).status).toBe(401);
    expect((await post('canned-responses', { bundle: canned() }, '')).status).toBe(401);
  });

  test('canned responses: projectKey required, preview changes nothing, import appends', async () => {
    expect((await post('canned-responses', { bundle: canned() })).status).toBe(400);
    expect((await post('canned-responses', { bundle: canned(), projectKey: 'NOPE' })).status).toBe(404);
    const prev = await post('canned-responses', { bundle: canned(), projectKey: 'TEST' });
    expect(prev.status).toBe(200);
    expect((await prev.json()).items.map((i: { name: string }) => i.name)).toEqual(['Thanks', 'Need info']);
    expect(await db.select().from(schema.sdCannedResponses)).toHaveLength(0);
    const res = await post('canned-responses', { bundle: canned(), projectKey: 'TEST', dryRun: false });
    expect(res.status).toBe(201);
    const rows = await db.select().from(schema.sdCannedResponses).orderBy(schema.sdCannedResponses.sortOrder);
    expect(rows.map((r) => r.title)).toEqual(['Thanks', 'Need info']);
    expect(rows[0].createdBy).toBe(adminId);
  });

  test('canned responses: a second import never overwrites', async () => {
    const res = await post('canned-responses', { bundle: canned(), projectKey: 'TEST', dryRun: false });
    expect((await res.json()).items.map((i: { name: string }) => i.name)).toEqual(['Thanks (2)', 'Need info (2)']);
    expect(await db.select().from(schema.sdCannedResponses)).toHaveLength(4);
  });

  test('filters: created private, not starred, owned by the caller; repeat gets a suffix', async () => {
    expect((await post('filters', { bundle: filters() })).status).toBe(200);
    expect(await db.select().from(schema.filters)).toHaveLength(0);
    expect((await post('filters', { bundle: filters(), dryRun: false })).status).toBe(201);
    const [f] = await db.select().from(schema.filters);
    expect(f.authorId).toBe(adminId);
    expect(f.favourite).toBe(false);
    expect(f.shares).toEqual([]);
    const again = await post('filters', { bundle: filters(), dryRun: false });
    expect((await again.json()).items[0].name).toBe('My open (2)');
  });

  test('invalid bundles are refused', async () => {
    const bad = filters(); (bad.content.filters[0] as { jql: string }).jql = 'assignee = = =';
    expect((await post('filters', { bundle: bad })).status).toBe(400);
    expect((await post('filters', { bundle: canned() })).status).toBe(400);
    expect((await post('filters', { bundle: filters(), catalogId: 'x' })).status).toBe(400);
  });
});
