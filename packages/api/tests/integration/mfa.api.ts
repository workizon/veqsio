import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { hotp, stepAt } from '../../src/auth/totp';

const json = (body: unknown, cookie?: string) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
const codeAt = (secret: string, stepOffset = 0) => hotp(secret, stepAt(Date.now()) + stepOffset);

describe('Two-step sign-in (TOTP)', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let userId: number;
  let cookie: string;
  let secret: string;
  let recovery: string[];

  const password = (u = 'admin', p = 'admin123') => app.request('/rest/auth/1/session', json({ username: u, password: p }));

  beforeAll(async () => {
    testSql = createTestSql();
    const seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    userId = seeded.user.id;
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 12) }).where(eq(schema.users.id, userId));
    cookie = (await password()).headers.get('set-cookie') || '';
  }, 60000);
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('endpoints need a session; login is unchanged while it is off', async () => {
    expect((await app.request('/rest/auth/1/mfa')).status).toBe(401);
    expect((await app.request('/rest/auth/1/mfa/setup', { method: 'POST' })).status).toBe(401);
    const res = await password();
    expect(res.status).toBe(200);
    expect((await res.json()).mfaRequired).toBeUndefined();
    expect(await (await app.request('/rest/auth/1/mfa', { headers: { Cookie: cookie } })).json()).toMatchObject({ enabled: false });
  });

  test('setup gives a secret that is stored encrypted, and a wrong code does not turn it on', async () => {
    const res = await app.request('/rest/auth/1/mfa/setup', { method: 'POST', headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = await res.json();
    secret = body.secret;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(body.otpauthUri).toStartWith('otpauth://totp/');
    const [row] = await db.select().from(schema.userMfa).where(eq(schema.userMfa.userId, userId));
    expect(row.secretEnc).toStartWith('v1.');
    expect(row.secretEnc).not.toContain(secret);
    expect((await app.request('/rest/auth/1/mfa/enable', json({ code: '000000', password: 'admin123' }, cookie))).status).toBe(400);
    expect((await app.request('/rest/auth/1/mfa/enable', json({ code: codeAt(secret), password: 'wrongpw' }, cookie))).status).toBe(400);
    expect((await password()).status).toBe(200); // still no second step
  });

  test('a right code turns it on and returns ten recovery codes', async () => {
    const res = await app.request('/rest/auth/1/mfa/enable', json({ code: codeAt(secret), password: 'admin123' }, cookie));
    expect(res.status).toBe(200);
    recovery = (await res.json()).recoveryCodes;
    expect(recovery).toHaveLength(10);
    expect(await (await app.request('/rest/auth/1/mfa', { headers: { Cookie: cookie } })).json()).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
    expect((await app.request('/rest/auth/1/mfa/setup', { method: 'POST', headers: { Cookie: cookie } })).status).toBe(409);
  });

  test('password alone no longer gives a session', async () => {
    const res = await password();
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    const body = await res.json();
    expect(body.mfaRequired).toBe(true);
    expect(body.mfaToken).toBeTruthy();
    expect((await password('admin', 'wrong')).status).toBe(401);
  });

  test('second step: wrong code refused, right code gives the session, a used code does not work twice', async () => {
    const { mfaToken } = await (await password()).json();
    expect((await app.request('/rest/auth/1/session/mfa', json({ mfaToken, code: '123456' }))).status).toBe(401);
    expect((await app.request('/rest/auth/1/session/mfa', json({ mfaToken: 'nope', code: codeAt(secret, 1) }))).status).toBe(401);
    // enable() consumed the current step, so use the next one (inside the drift window)
    const ok = await app.request('/rest/auth/1/session/mfa', json({ mfaToken, code: codeAt(secret, 1) }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toContain('session=');
    const again = (await (await password()).json()).mfaToken;
    expect((await app.request('/rest/auth/1/session/mfa', json({ mfaToken: again, code: codeAt(secret, 1) }))).status).toBe(401); // replay
    expect((await app.request('/rest/auth/1/session/mfa', json({ mfaToken, code: codeAt(secret, 1) }))).status).toBe(401); // token used up
  });

  test('a challenge ends after five wrong codes, even if the sixth is right', async () => {
    const { mfaToken } = await (await password()).json();
    for (let i = 0; i < 5; i++) expect((await app.request('/rest/auth/1/session/mfa', json({ mfaToken, code: '111111' }))).status).toBe(401);
    expect((await app.request('/rest/auth/1/session/mfa', json({ mfaToken, code: codeAt(secret, -1) }))).status).toBe(401);
  });

  test('a recovery code works once', async () => {
    const t1 = (await (await password()).json()).mfaToken;
    const ok = await app.request('/rest/auth/1/session/mfa', json({ mfaToken: t1, code: recovery[0].toUpperCase() }));
    expect(ok.status).toBe(200);
    const t2 = (await (await password()).json()).mfaToken;
    expect((await app.request('/rest/auth/1/session/mfa', json({ mfaToken: t2, code: recovery[0] }))).status).toBe(401);
    expect(await (await app.request('/rest/auth/1/mfa', { headers: { Cookie: cookie } })).json()).toMatchObject({ recoveryCodesLeft: 9 });
  });

  test('turning it off needs the password and a code; the audit log records the change', async () => {
    expect((await app.request('/rest/auth/1/mfa/disable', json({ password: 'wrong', code: recovery[1] }, cookie))).status).toBe(400);
    expect((await app.request('/rest/auth/1/mfa/disable', json({ password: 'admin123', code: '000000' }, cookie))).status).toBe(400);
    expect((await app.request('/rest/auth/1/mfa/disable', json({ password: 'admin123', code: recovery[1] }, cookie))).status).toBe(200);
    expect(await (await app.request('/rest/auth/1/mfa', { headers: { Cookie: cookie } })).json()).toMatchObject({ enabled: false });
    const res = await password();
    expect((await res.json()).mfaRequired).toBeUndefined();
    const rows = await testSql`select action from audit_log where action like 'mfa.%'`;
    expect(rows.map((r: any) => r.action)).toEqual(expect.arrayContaining(['mfa.enabled', 'mfa.disabled', 'mfa.recovery_code_used']));
  });

  test('an administrator can reset someone else\'s two-step sign-in', async () => {
    const [other] = await db.insert(schema.users).values({ username: 'lost', email: 'lost@example.com', displayName: 'Lost', passwordHash: await (await import('bcryptjs')).hash('pw123456', 12) }).returning();
    await db.insert(schema.userMfa).values({ userId: other.id, secretEnc: 'v1.x.y.z', enabledAt: new Date(), recoveryHashes: [] });
    expect((await password('lost', 'pw123456').then((r) => r.json())).mfaRequired).toBe(true);
    // the admin's user list says who has it on (and only that person)
    const list = await (await app.request('/rest/api/2/user?query=lost', { headers: { Cookie: cookie } })).json();
    expect(list.values.find((u: any) => u.key === 'lost').mfaEnabled).toBe(true);
    const all = await (await app.request('/rest/api/2/user?maxResults=100', { headers: { Cookie: cookie } })).json();
    expect(all.values.filter((u: any) => u.mfaEnabled).map((u: any) => u.key)).toEqual(['lost']);
    const res = await app.request(`/rest/auth/1/mfa/users/${other.id}`, { method: 'DELETE', headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expect((await (await app.request('/rest/api/2/user?query=lost', { headers: { Cookie: cookie } })).json()).values[0].mfaEnabled).toBeUndefined();
    expect((await (await password('lost', 'pw123456')).json()).mfaRequired).toBeUndefined();
    expect((await app.request(`/rest/auth/1/mfa/users/${other.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status).toBe(404);
  });
});
