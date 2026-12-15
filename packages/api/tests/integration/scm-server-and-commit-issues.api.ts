import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { hmacHex } from '../../src/scm/parse';
import { setScmFetch } from '../../src/scm/providers';

describe('Bitbucket Server and issues created from commits', () => {
  let seeded: any;
  let cookie = '';
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let issueKey = '';
  let bb: { id: number; webhookSecret: string };
  let gh: { id: number; webhookSecret: string };
  const fetched: string[] = [];
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const bbHook = (payload: unknown, event: string, secret = bb.webhookSecret) => {
    const raw = JSON.stringify(payload);
    return app.request(`/rest/webhooks/scm/${bb.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-event-key': event, 'x-hub-signature': `sha256=${hmacHex(secret, raw)}` }, body: raw });
  };
  const ghPush = (commits: unknown[], login = 'dev') => {
    const raw = JSON.stringify({ sender: { login }, ref: 'refs/heads/main', repository: { html_url: 'https://github.com/acme/web' }, commits });
    return app.request(`/rest/webhooks/scm/${gh.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-github-event': 'push', 'x-hub-signature-256': `sha256=${hmacHex(gh.webhookSecret, raw)}` }, body: raw });
  };

  beforeAll(async () => {
    process.env.PLUGINS_ALLOW_PRIVATE_HOSTS = 'true';
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    await db.insert(schema.userScmTokens).values({ userId: seeded.user.id, provider: 'github', baseUrl: '', kind: 'oauth', tokenEnc: 'x', accountName: 'Dev' });
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 12) }).where(eq(schema.users.id, seeded.user.id));
    cookie = (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })).headers.get('set-cookie') || '';
    issueKey = (await (await call('POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary: 'Fix the login page' } })).json()).key;
  }, 60000);
  afterAll(async () => { setScmFetch(null); await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('a Bitbucket Server repository needs the server address and PROJECT/slug', async () => {
    const base = '/rest/api/2/project/TEST/repositories';
    expect((await call('POST', base, { provider: 'bitbucket_server', name: 'PRJ/web' })).status).toBe(400);
    expect((await call('POST', base, { provider: 'bitbucket_server', name: 'a/b/c', baseUrl: 'https://203.0.113.10' })).status).toBe(400);
    const r = await call('POST', base, { provider: 'bitbucket_server', name: 'PRJ/web', baseUrl: 'https://203.0.113.10', accessToken: 'http-token' });
    expect(r.status).toBe(201);
    bb = await r.json();
    expect((bb as any).webhookUrl).not.toContain('token='); // signed deliveries, the secret is not in the URL
  });

  test('deliveries must carry the X-Hub-Signature; branches, commits (read with the token) and pull requests are linked', async () => {
    expect((await app.request(`/rest/webhooks/scm/${bb.id}`, { method: 'POST', body: '{}' })).status).toBe(401);
    expect((await bbHook({}, 'repo:refs_changed', 'wrong')).status).toBe(401);
    fetched.length = 0;
    setScmFetch((async (url: string) => {
      fetched.push(url);
      return new Response(JSON.stringify({ values: [{ id: 'c0ffee1', message: `${issueKey} fix the form`, author: { displayName: 'Dev', emailAddress: 'dev@example.com' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as any);
    const push = await bbHook({ repository: { slug: 'web', links: { self: [{ href: 'https://203.0.113.10/projects/PRJ/repos/web/browse' }] } }, changes: [
      { ref: { id: `refs/heads/${issueKey}-form`, displayId: `${issueKey}-form`, type: 'BRANCH' }, fromHash: '0'.repeat(40), toHash: 'beef', type: 'ADD' },
      { ref: { id: 'refs/tags/v1', displayId: 'v1', type: 'TAG' }, fromHash: '0', toHash: 'x', type: 'ADD' },
    ] }, 'repo:refs_changed');
    expect(push.status).toBe(200);
    expect((await push.json()).linked).toBe(2); // the branch and the commit that was read from the server
    expect(fetched[0]).toContain('/rest/api/1.0/projects/PRJ/repos/web/commits?until=beef');
    expect(fetched[0]).not.toContain('since='); // a new branch has no old tip
    const pr = await bbHook({ pullRequest: { id: 7, title: `${issueKey} form`, state: 'OPEN', fromRef: { displayId: `${issueKey}-form` }, links: { self: [{ href: 'https://203.0.113.10/pr/7' }] }, author: { user: { displayName: 'Dev' } } } }, 'pr:opened');
    expect((await pr.json()).linked).toBe(1);
    await bbHook({ pullRequest: { id: 7, title: `${issueKey} form`, state: 'MERGED', fromRef: { displayId: `${issueKey}-form` } } }, 'pr:merged');
    const dev = await (await call('GET', `/rest/api/2/issue/${issueKey}/development`)).json();
    expect(dev.pullRequests[0]).toMatchObject({ ref: '7', status: 'merged', provider: 'bitbucket_server' });
    expect(dev.branches.length).toBe(1);
    expect(dev.commits.length).toBe(1);
  });

  test('a branch is created through the Bitbucket Server API', async () => {
    const calls: Array<{ url: string; body: any }> = [];
    setScmFetch((async (url: string, init: any) => { calls.push({ url, body: init?.body ? JSON.parse(init.body) : null }); return new Response('{}', { status: 200 }); }) as any);
    const res = await call('POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: bb.id });
    expect(res.status).toBeLessThan(300);
    expect(calls[0].url).toBe('https://203.0.113.10/rest/api/1.0/projects/PRJ/repos/web/branches');
    expect(calls[0].body.startPoint).toBe('refs/heads/main');
  });

  test('"#new-issue" in a commit creates an issue only when the repository allows it, once, and only for a known author', async () => {
    const r = await call('POST', '/rest/api/2/project/TEST/repositories', { provider: 'github', name: 'acme/web' });
    gh = await r.json();
    const [admin] = await testSql`SELECT email FROM users WHERE id = ${seeded.user.id}`;
    const commit = (sha: string, email: string, line = '#new-issue Cache the avatar lookups') => ({ id: sha, message: `Speed things up\n\n${line}\nmore detail`, url: `https://github.com/acme/web/commit/${sha}`, author: { name: 'Dev', email } });
    const count = async () => Number((await testSql`SELECT count(*)::int AS n FROM issues WHERE summary = 'Cache the avatar lookups'`)[0].n);

    await ghPush([commit('aaa111', admin.email)]);
    expect(await count()).toBe(0); // off by default

    expect((await call('PUT', `/rest/api/2/project/TEST/repositories/${gh.id}`, { createIssues: true })).status).toBe(200);
    expect((await call('PUT', `/rest/api/2/project/TEST/repositories/${gh.id}`, {})).status).toBe(400);
    const first = await ghPush([commit('bbb222', admin.email)]);
    expect((await first.json()).created).toBe(1);
    expect(await count()).toBe(1);
    const [made] = await testSql`SELECT i.issue_key, i.description, u.email FROM issues i JOIN users u ON u.id = i.reporter_id WHERE i.summary = 'Cache the avatar lookups'`;
    expect(made.email).toBe(admin.email); // created as the commit author
    expect(made.description).toContain('bbb222');
    expect(made.description).not.toContain('#new-issue');
    const links = await testSql`SELECT 1 FROM scm_links l JOIN issues i ON i.id = l.issue_id WHERE i.issue_key = ${made.issue_key} AND l.kind = 'commit'`;
    expect(links).toHaveLength(1); // the commit is linked to the issue it created

    await ghPush([commit('bbb222', admin.email)]); // webhook retry
    expect(await count()).toBe(1);
    await ghPush([commit('ccc333', admin.email)], 'attacker'); // the admin's e-mail typed by an account nobody connected
    expect(await count()).toBe(1);
    await ghPush([commit('ddd444', admin.email, 'new-issue without the hash sign')]);
    expect(await count()).toBe(1);
  });
});
