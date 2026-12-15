import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { redis } from '../../src/services/cache';

describe('Groups of a user in the administration', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let seeded: any;
  let admin: string;
  let viewer: string;

  const login = async (username: string) => {
    const res = await app.request('/rest/auth/1/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }),
    });
    return res.headers.get('set-cookie') || '';
  };
  const req = (method: string, path: string, cookie: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    const db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    const [v] = await db.insert(schema.users).values({ username: 'viewer', email: 'v@x.test', displayName: 'Viewer', passwordHash: hash }).returning();
    await redis.del(`veqsio:ratelimit:user:${seeded.user.id}`, `veqsio:ratelimit:user:${v.id}`, 'veqsio:ratelimit:ip:unknown');
    admin = await login('admin');
    viewer = await login('viewer');
  });
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); });

  const find = async (cookie: string, key: string) => {
    const list = await (await req('GET', '/rest/api/2/user?maxResults=100', cookie)).json() as any;
    return list.values.find((u: any) => u.key === key);
  };

  test('an administrator sees the groups of every user in the list and on one user', async () => {
    expect((await req('POST', '/rest/api/2/group', admin, { name: 'testers' })).status).toBeLessThan(300);
    expect((await req('POST', '/rest/api/2/group', admin, { name: 'alpha' })).status).toBeLessThan(300);
    expect((await req('POST', '/rest/api/2/group/user?groupname=testers&username=viewer', admin)).status).toBe(200);
    expect((await req('POST', '/rest/api/2/group/user?groupname=alpha&username=viewer', admin)).status).toBe(200);
    const v = await find(admin, 'viewer');
    expect(v.groups).toEqual(['alpha', 'testers']);
    const adminRow = await find(admin, 'admin');
    expect(adminRow.groups).toEqual([]);
    const one = await (await req('GET', '/rest/api/2/user?username=viewer', admin)).json() as any;
    expect(one.groups).toEqual(['alpha', 'testers']);
  });

  test('removing a group is reflected in the list', async () => {
    expect((await req('DELETE', '/rest/api/2/group/user?groupname=alpha&username=viewer', admin)).status).toBe(200);
    expect((await find(admin, 'viewer')).groups).toEqual(['testers']);
  });

  test('other users do not see anybody\'s groups', async () => {
    const self = await (await req('GET', '/rest/api/2/user?username=viewer', viewer)).json() as any;
    expect(self.groups).toBeUndefined();
    const list = await (await req('GET', '/rest/api/2/user?maxResults=100', viewer)).json() as any;
    for (const u of list.values) expect(u.groups).toBeUndefined();
    expect((await req('POST', '/rest/api/2/group/user?groupname=testers&username=admin', viewer)).status).toBe(403);
  });
});
