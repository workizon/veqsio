import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { setScmFetch } from '../../src/scm/providers';
import { signState, verifyState } from '../../src/scm/oauth';

describe('Personal Git accounts (OAuth and pasted tokens)', () => {
  let seeded: any;
  let admin = '';
  let bob = '';
  let bobId = 0;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let issueKey = '';
  let repoId = 0;
  let authHeaders: Array<Record<string, string>> = [];
  const login = async (username: string) => (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });

  beforeAll(async () => {
    process.env.PLUGINS_ALLOW_PRIVATE_HOSTS = 'true';
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    const [b] = await db.insert(schema.users).values({ username: 'bob', email: 'bob@veqsio.local', displayName: 'Bob', passwordHash: hash }).returning();
    bobId = b.id;
    await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey: 'BROWSE_PROJECTS', anyUser: true });
    await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey: 'EDIT_ISSUES', anyUser: true });
    admin = await login('admin');
    bob = await login('bob');
    issueKey = (await (await call(admin, 'POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary: 'Fix the login page' } })).json()).key;
    // a repository WITHOUT a project token
    repoId = (await (await call(admin, 'POST', '/rest/api/2/project/TEST/repositories', { provider: 'gitlab', name: 'acme/web' })).json()).id;
  }, 60000);
  afterAll(async () => { setScmFetch(null); await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('state is signed, expires and belongs to one person', () => {
    const s = signState(7, 'github', '');
    expect(verifyState(s, 7)).toEqual({ provider: 'github', baseUrl: '' });
    expect(verifyState(s, 8)).toBeNull();
    expect(verifyState(s + 'x', 7)).toBeNull();
    expect(verifyState(signState(7, 'github', '', Date.now() - 11 * 60_000), 7)).toBeNull();
  });

  test('only an administrator registers OAuth apps; the secret never comes back', async () => {
    const body = { provider: 'gitlab', clientId: 'cid', clientSecret: 'top-secret-value' };
    expect((await call(bob, 'PUT', '/rest/api/2/admin/scm-oauth-apps', body)).status).toBe(403);
    expect((await call(admin, 'PUT', '/rest/api/2/admin/scm-oauth-apps', { ...body, baseUrl: 'ftp://x' })).status).toBe(400);
    const ok = await call(admin, 'PUT', '/rest/api/2/admin/scm-oauth-apps', body);
    expect(ok.status).toBe(200);
    expect((await ok.json()).redirectUri).toContain('/rest/api/2/scm-oauth/callback');
    const list = await (await call(admin, 'GET', '/rest/api/2/admin/scm-oauth-apps')).json();
    expect(list.apps).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain('top-secret-value');
  });

  test('no token anywhere: creating a branch is refused with a hint', async () => {
    const r = await call(bob, 'POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: repoId });
    expect(r.status).toBe(400);
    expect((await r.json()).errorMessages[0]).toContain('Connect your Git account');
    const dev = await (await call(bob, 'GET', `/rest/api/2/issue/${issueKey}/development`)).json();
    expect(dev.repositories[0].canCreateBranch).toBe(false);
  });

  test('connect with OAuth: start, callback, token stored encrypted and used as Bearer', async () => {
    const start = await call(bob, 'POST', '/rest/api/2/user/scm-accounts/oauth/start', { provider: 'gitlab' });
    expect(start.status).toBe(200);
    const url = new URL((await start.json()).url);
    expect(url.origin + url.pathname).toBe('https://gitlab.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('cid');
    const state = url.searchParams.get('state')!;
    expect((await call(bob, 'POST', '/rest/api/2/user/scm-accounts/oauth/start', { provider: 'github' })).status).toBe(404); // no app for GitHub
    // someone else's state is refused
    const stolen = await call(admin, 'GET', `/rest/api/2/scm-oauth/callback?code=abc&state=${encodeURIComponent(state)}`);
    expect(stolen.headers.get('location')).toContain('git=expired');
    setScmFetch((async (u: string) => {
      if (u.endsWith('/oauth/token')) return new Response(JSON.stringify({ access_token: 'oauth-access', refresh_token: 'oauth-refresh', expires_in: 7200 }), { status: 200 });
      if (u.endsWith('/api/v4/user')) return new Response(JSON.stringify({ username: 'bobby' }), { status: 200 });
      return new Response('{}', { status: 200 });
    }) as any);
    const cb = await call(bob, 'GET', `/rest/api/2/scm-oauth/callback?code=abc&state=${encodeURIComponent(state)}`);
    expect(cb.headers.get('location')).toContain('git=connected');
    const mine = await (await call(bob, 'GET', '/rest/api/2/user/scm-accounts')).json();
    expect(mine.accounts[0]).toMatchObject({ provider: 'gitlab', kind: 'oauth', account: 'bobby' });
    const [row] = await db.select().from(schema.userScmTokens).where(eq(schema.userScmTokens.userId, bobId));
    expect(row.tokenEnc).not.toContain('oauth-access');

    authHeaders = [];
    setScmFetch((async (u: string, init?: RequestInit) => { authHeaders.push({ url: u, ...(init?.headers as any) }); return new Response('{}', { status: 200 }); }) as any);
    const dev = await (await call(bob, 'GET', `/rest/api/2/issue/${issueKey}/development`)).json();
    expect(dev.repositories[0].canCreateBranch).toBe(true);
    const br = await call(bob, 'POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: repoId });
    expect(br.status).toBe(201);
    expect(authHeaders[0].Authorization).toBe('Bearer oauth-access');
    expect(authHeaders[0]['PRIVATE-TOKEN']).toBeUndefined();
    // Admin has no account of their own and no project token
    expect((await call(admin, 'POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: repoId, name: 'x1' })).status).toBe(400);
  });

  test('an expired OAuth token is refreshed before use', async () => {
    await db.update(schema.userScmTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.userScmTokens.userId, bobId));
    const seen: string[] = [];
    setScmFetch((async (u: string, init?: RequestInit) => {
      seen.push(u);
      if (u.endsWith('/oauth/token')) { expect(String(init?.body)).toContain('grant_type=refresh_token'); return new Response(JSON.stringify({ access_token: 'fresh', expires_in: 7200 }), { status: 200 }); }
      authHeaders = [{ ...(init?.headers as any) }];
      return new Response('{}', { status: 200 });
    }) as any);
    const br = await call(bob, 'POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: repoId, name: 'second-branch' });
    expect(br.status).toBe(201);
    expect(authHeaders[0].Authorization).toBe('Bearer fresh');
  });

  test('a pasted personal access token works too (private token header on GitLab), and people only see their own accounts', async () => {
    const mine = (await (await call(bob, 'GET', '/rest/api/2/user/scm-accounts')).json()).accounts[0];
    expect((await call(admin, 'DELETE', `/rest/api/2/user/scm-accounts/${mine.id}`)).status).toBe(200); // not theirs: nothing is deleted
    expect((await (await call(bob, 'GET', '/rest/api/2/user/scm-accounts')).json()).accounts).toHaveLength(1);
    expect((await call(bob, 'POST', '/rest/api/2/user/scm-accounts/token', { provider: 'gitlab', token: 'short' })).status).toBe(400);
    expect((await call(bob, 'POST', '/rest/api/2/user/scm-accounts/token', { provider: 'gitlab', token: 'glpat-personal-token' })).status).toBe(201);
    const accounts = (await (await call(bob, 'GET', '/rest/api/2/user/scm-accounts')).json()).accounts;
    expect(accounts).toHaveLength(1);
    expect(accounts[0].kind).toBe('pat');
    setScmFetch((async (_u: string, init?: RequestInit) => { authHeaders = [{ ...(init?.headers as any) }]; return new Response('{}', { status: 200 }); }) as any);
    expect((await call(bob, 'POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: repoId, name: 'third-branch' })).status).toBe(201);
    expect(authHeaders[0]['PRIVATE-TOKEN']).toBe('glpat-personal-token');
    expect((await call(bob, 'DELETE', `/rest/api/2/user/scm-accounts/${accounts[0].id}`)).status).toBe(200);
    expect((await (await call(bob, 'GET', '/rest/api/2/user/scm-accounts')).json()).accounts).toHaveLength(0);
  });
});
