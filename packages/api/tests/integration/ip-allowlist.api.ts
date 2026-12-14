import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import { useTestLicense, clearTestLicense } from '../test-license';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { invalidateInstanceSettings } from '../../src/settings/instance';

describe('IP allow-list (Enterprise: advanced permissions)', () => {
  let admin = '';
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  const MINE = '203.0.113.7';
  const OTHER = '198.51.100.9';
  const from = (ip: string, headers: Record<string, string> = {}) => ({ 'X-Forwarded-For': ip, ...headers });
  const put = (body: unknown, ip = MINE) => app.request('/rest/api/2/admin/settings', { method: 'PUT', headers: from(ip, { 'Content-Type': 'application/json', Cookie: admin }), body: JSON.stringify(body) });
  const get = (path: string, ip: string, cookie = admin) => app.request(path, { headers: from(ip, { Cookie: cookie }) });
  const reset = async () => { await testSql`DELETE FROM system_settings WHERE key LIKE 'instance.ipAllowlist%'`; invalidateInstanceSettings(); };

  beforeAll(async () => {
    await useTestLicense({ features: ['advanced_permissions'] });
    testSql = createTestSql();
    const seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('pw-123456', 4) }).where(eq(schema.users.id, seeded.user.id));
    admin = (await app.request('/rest/auth/1/session', { method: 'POST', headers: from(MINE, { 'Content-Type': 'application/json' }), body: JSON.stringify({ username: 'admin', password: 'pw-123456' }) })).headers.get('set-cookie') || '';
  });
  afterAll(async () => {
    delete process.env.IP_ALLOWLIST_DISABLE;
    await reset(); await clearTestLicense(); await resetTestDb(testSql); await testSql.end();
  });

  test('off by default: every address gets in', async () => {
    expect((await get('/rest/api/2/serverInfo', OTHER)).status).toBe(200);
  });

  test('refuses a bad entry, an empty list, and a list that would lock the caller out', async () => {
    const bad = await put({ ipAllowlist: ['not-an-address'] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).errorMessages[0]).toContain('not-an-address');
    const empty = await put({ ipAllowlistEnabled: true, ipAllowlist: [] });
    expect(empty.status).toBe(400);
    const lockout = await put({ ipAllowlistEnabled: true, ipAllowlist: ['10.0.0.0/8'] });
    expect(lockout.status).toBe(400);
    const body = await lockout.json();
    expect(body.yourAddress).toBe(MINE);
    expect(body.errorMessages[0]).toContain('lock you out');
    expect((await get('/rest/api/2/serverInfo', OTHER)).status).toBe(200); // nothing was saved
  });

  test('enabled with the caller in the list: others get 403, listed addresses and ranges work', async () => {
    expect((await put({ ipAllowlist: ['203.0.113.0/24', '2001:db8::/32'], ipAllowlistEnabled: true })).status).toBe(200);
    const blocked = await get('/rest/api/2/serverInfo', OTHER);
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).ipRestricted).toBe(true);
    expect((await get('/rest/api/2/serverInfo', '203.0.113.200')).status).toBe(200);
    expect((await get('/rest/api/2/serverInfo', '2001:db8::5')).status).toBe(200);
    // the sign-in is closed too, and a valid session from the wrong address is refused
    const login = await app.request('/rest/auth/1/session', { method: 'POST', headers: from(OTHER, { 'Content-Type': 'application/json' }), body: JSON.stringify({ username: 'admin', password: 'pw-123456' }) });
    expect(login.status).toBe(403);
    expect((await get('/rest/api/2/myself', OTHER)).status).toBe(403);
    expect((await get('/rest/api/2/myself', MINE)).status).toBe(200);
  });

  test('a spoofed first X-Forwarded-For entry does not help (our proxy adds the last one)', async () => {
    const r = await app.request('/rest/api/2/serverInfo', { headers: { 'X-Forwarded-For': `${MINE}, ${OTHER}` } });
    expect(r.status).toBe(403);
  });

  test('health, metrics and the inbound endpoints stay reachable from anywhere', async () => {
    for (const path of ['/health', '/rest/api/2/webhooks/inbound/x', '/rest/webhooks/scm/github/x', '/rest/public/intake/x']) {
      expect((await app.request(path, { headers: from(OTHER) })).status).not.toBe(403);
    }
  });

  test('editing the list from a listed address must keep that address in it', async () => {
    expect((await put({ ipAllowlist: ['10.0.0.0/8'] })).status).toBe(400);
    expect((await put({ ipAllowlist: ['203.0.113.7', '10.0.0.0/8'] })).status).toBe(200);
  });

  test('it can be switched off from a listed address, and then everybody gets in', async () => {
    expect((await put({ ipAllowlistEnabled: false })).status).toBe(200);
    expect((await get('/rest/api/2/serverInfo', OTHER)).status).toBe(200);
  });

  test('IP_ALLOWLIST_DISABLE=1 is the way back in', async () => {
    expect((await put({ ipAllowlistEnabled: true, ipAllowlist: [MINE] })).status).toBe(200);
    expect((await get('/rest/api/2/serverInfo', OTHER)).status).toBe(403);
    process.env.IP_ALLOWLIST_DISABLE = '1';
    expect((await get('/rest/api/2/serverInfo', OTHER)).status).toBe(200);
    delete process.env.IP_ALLOWLIST_DISABLE;
    expect((await get('/rest/api/2/serverInfo', OTHER)).status).toBe(403);
  });

  test('without the licence it is not enforced, and cannot be turned on', async () => {
    await clearTestLicense();
    expect((await get('/rest/api/2/serverInfo', OTHER)).status).toBe(200); // a lapsed licence must not lock anybody out
    await put({ ipAllowlistEnabled: false }, MINE);
    const r = await put({ ipAllowlistEnabled: true, ipAllowlist: [MINE] });
    expect(r.status).toBe(402);
    expect((await r.json()).feature).toBe('advanced_permissions');
    await useTestLicense({ features: ['advanced_permissions'] });
  });

  test('the list is not part of the configuration document', async () => {
    await reset();
    await put({ ipAllowlist: [MINE] });
    const doc = await (await get('/rest/api/2/admin/config/export', MINE)).json();
    expect('ipAllowlist' in doc.settings).toBe(false);
    expect('ipAllowlistEnabled' in doc.settings).toBe(false);
    const rep = await (await app.request('/rest/api/2/admin/config/import?dryRun=true', { method: 'POST', headers: from(MINE, { 'Content-Type': 'application/json', Cookie: admin }), body: JSON.stringify({ ...doc, settings: { ...doc.settings, ipAllowlistEnabled: true, ipAllowlist: ['10.0.0.0/8'] } }) })).json();
    expect(rep.errors).toEqual([]);
    expect(rep.warnings.join(' ')).toContain('ipAllowlist');
  });
});
