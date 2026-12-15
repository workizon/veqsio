import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { hmacHex } from '../../src/scm/parse';
import { setScmFetch } from '../../src/scm/providers';

describe('Azure DevOps, Forgejo and status changes from pull requests', () => {
  let seeded: any;
  let cookie = '';
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let issueKey = '';
  let issueId = 0;
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const statusOf = async () => {
    const [row] = await db.select({ name: schema.statuses.name }).from(schema.issues).innerJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId)).where(eq(schema.issues.id, issueId));
    return row.name;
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
    // To Do -> In Progress ("Start Progress", seeded) -> Done ("Finish")
    const [done] = await db.insert(schema.statuses).values({ name: 'Done', category: 'done', color: '#00aa00' }).returning();
    await db.insert(schema.workflowTransitions).values({ workflowId: seeded.workflow.id, name: 'Finish', fromStatusId: seeded.status2.id, toStatusId: done.id, conditions: JSON.stringify([{ type: 'always_true' }]), validators: JSON.stringify([]), postFunctions: JSON.stringify([]) });
    const made = await (await call('POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary: 'Fix the login page', priority: { id: seeded.priority.id } } })).json();
    issueKey = made.key; issueId = Number(made.id);
  }, 60000);
  afterAll(async () => { setScmFetch(null); await resetTestDb(testSql); await testSql.end(); }, 60000);

  describe('Forgejo', () => {
    let repo: { id: number; webhookSecret: string; provider: string };
    test('"forgejo" is stored as gitea and needs the server address', async () => {
      expect((await call('POST', '/rest/api/2/project/TEST/repositories', { provider: 'forgejo', name: 'acme/web' })).status).toBe(400);
      const r = await call('POST', '/rest/api/2/project/TEST/repositories', { provider: 'forgejo', name: 'acme/web', baseUrl: 'https://203.0.113.20' });
      expect(r.status).toBe(201);
      repo = await r.json();
      expect(repo.provider).toBe('gitea');
    });
    test('Forgejo-named signature and event headers are accepted', async () => {
      const raw = JSON.stringify({ ref: `refs/heads/${issueKey}-forgejo`, repository: { html_url: 'https://203.0.113.20/acme/web' }, commits: [] });
      const post = (sig: string) => app.request(`/rest/webhooks/scm/${repo.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forgejo-event': 'push', 'x-forgejo-signature': sig }, body: raw });
      expect((await post('bad')).status).toBe(401);
      const ok = await post(hmacHex(repo.webhookSecret, raw));
      expect(ok.status).toBe(200);
      expect((await ok.json()).linked).toBe(1);
    });
  });

  describe('Azure DevOps', () => {
    let repo: { id: number; webhookSecret: string; webhookUrl: string };
    const path = () => new URL(repo.webhookUrl).pathname + new URL(repo.webhookUrl).search;
    const post = (payload: unknown, extra: Record<string, string> = {}, url = path()) => app.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(payload) });

    test('the name is Organization/Project/Repository (Project/Repository with a server address); spaces only here', async () => {
      const base = '/rest/api/2/project/TEST/repositories';
      expect((await call('POST', base, { provider: 'azure_devops', name: 'Proj/repo' })).status).toBe(400);
      expect((await call('POST', base, { provider: 'azure_devops', name: 'Org/Proj/repo', baseUrl: 'https://203.0.113.30/tfs/Col' })).status).toBe(400);
      expect((await call('POST', base, { provider: 'github', name: 'acme/my app' })).status).toBe(400);
      const r = await call('POST', base, { provider: 'azure_devops', name: 'Acme/My Project/web', accessToken: 'pat-token' });
      expect(r.status).toBe(201);
      repo = await r.json();
      expect(repo.webhookUrl).toContain('?token='); // service hooks cannot sign: the URL carries the secret
    });

    test('only the secret opens the webhook (URL token, header or Basic password)', async () => {
      const body = { eventType: 'git.push', resource: { refUpdates: [] } };
      expect((await post(body, {}, `/rest/webhooks/scm/${repo.id}`)).status).toBe(401);
      expect((await post(body, {}, `/rest/webhooks/scm/${repo.id}?token=wrong`)).status).toBe(401);
      expect((await post(body)).status).toBe(200);
      expect((await post(body, { 'x-veqsio-secret': repo.webhookSecret }, `/rest/webhooks/scm/${repo.id}`)).status).toBe(200);
      expect((await post(body, { authorization: `Basic ${Buffer.from(`veqsio:${repo.webhookSecret}`).toString('base64')}` }, `/rest/webhooks/scm/${repo.id}`)).status).toBe(200);
    });

    test('a push links the branch and the commits; a pull request and a build add status', async () => {
      const push = await post({ eventType: 'git.push', resource: {
        repository: { webUrl: 'https://dev.azure.com/Acme/My%20Project/_git/web' },
        refUpdates: [{ name: `refs/heads/${issueKey}-azure`, oldObjectId: '0'.repeat(40), newObjectId: 'abc' }],
        commits: [{ commitId: 'c0ffee1', comment: `${issueKey} fix the form`, author: { name: 'Dev', email: 'dev@example.com' }, remoteUrl: 'https://dev.azure.com/c/1' }],
      } });
      expect((await push.json()).linked).toBe(2);
      await post({ eventType: 'git.pullrequest.created', resource: { pullRequestId: 7, title: `${issueKey} form`, status: 'active', sourceRefName: `refs/heads/${issueKey}-azure`, createdBy: { displayName: 'Dev' }, repository: { webUrl: 'https://dev.azure.com/Acme/My%20Project/_git/web' } } });
      await post({ eventType: 'build.complete', resource: { result: 'succeeded', sourceBranch: `refs/heads/${issueKey}-azure`, _links: { web: { href: 'https://dev.azure.com/b/1' } } } });
      const dev = await (await call('GET', `/rest/api/2/issue/${issueKey}/development`)).json();
      const pr = dev.pullRequests.find((p: any) => p.ref === '7');
      expect(pr).toMatchObject({ status: 'open', url: 'https://dev.azure.com/Acme/My%20Project/_git/web/pullrequest/7' });
      expect(dev.branches.find((b: any) => b.branch === `${issueKey}-azure`)?.buildStatus).toBe('success');
      await post({ eventType: 'git.pullrequest.merged', resource: { pullRequestId: 7, title: `${issueKey} form`, status: 'completed', sourceRefName: `refs/heads/${issueKey}-azure`, repository: { webUrl: 'https://dev.azure.com/Acme/My%20Project/_git/web' } } });
      expect((await (await call('GET', `/rest/api/2/issue/${issueKey}/development`)).json()).pullRequests[0].status).toBe('merged');
    });

    test('creating a branch uses the Azure DevOps REST API with the token as Basic auth', async () => {
      const seen: Array<{ url: string; method?: string; auth?: string; body?: string }> = [];
      setScmFetch((async (url: string, init?: RequestInit) => {
        seen.push({ url, method: init?.method, auth: (init?.headers as any)?.Authorization, body: init?.body as string });
        return new Response(JSON.stringify(url.includes('filter=') ? { value: [{ name: 'refs/heads/main', objectId: 'deadbeef' }] } : { value: [{ success: true }] }), { status: 200 });
      }) as any);
      const r = await call('POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: repo.id, name: `${issueKey}-new` });
      expect(r.status).toBe(201);
      expect(seen[0].url).toBe('https://dev.azure.com/Acme/My%20Project/_apis/git/repositories/web/refs?filter=heads%2Fmain&api-version=7.1');
      expect(seen[0].auth).toBe(`Basic ${Buffer.from(':pat-token').toString('base64')}`);
      expect(JSON.parse(seen[1].body!)[0]).toMatchObject({ name: `refs/heads/${issueKey}-new`, newObjectId: 'deadbeef' });
      expect((await r.json()).url).toBe(`https://dev.azure.com/Acme/My%20Project/_git/web?version=GB${issueKey}-new`);
      setScmFetch(null);
    });

    test('a personal token (also for Bitbucket Server) is used for a repository without a project token', async () => {
      const r = await (await call('POST', '/rest/api/2/project/TEST/repositories', { provider: 'bitbucket_server', name: 'PRJ/web', baseUrl: 'https://203.0.113.40' })).json();
      let auth = '';
      setScmFetch((async (_u: string, init?: RequestInit) => { auth = (init?.headers as any)?.Authorization; return new Response('{}', { status: 200 }); }) as any);
      expect((await call('POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: r.id, name: 'x1' })).status).toBe(400); // nothing to act with
      expect((await call('POST', '/rest/api/2/user/scm-accounts/token', { provider: 'bitbucket_server', baseUrl: 'https://203.0.113.40', token: 'my-http-token' })).status).toBe(201);
      expect((await call('POST', `/rest/api/2/issue/${issueKey}/development/branch`, { repositoryId: r.id, name: 'x1' })).status).toBe(201);
      expect(auth).toBe('Bearer my-http-token');
      setScmFetch(null);
    });
  });

  describe('status changes from pull requests (opt-in per repository)', () => {
    let repo: { id: number; webhookSecret: string };
    const pr = (status: 'open' | 'closed', merged: boolean, number = 21) => {
      const raw = JSON.stringify({ sender: { login: 'dev' }, action: 'x', pull_request: { number, title: `${issueKey} change`, state: status, merged, html_url: 'https://github.com/acme/pr/pull/21', head: { ref: `${issueKey}-pr` }, user: { login: 'dev' } } });
      return app.request(`/rest/webhooks/scm/${repo.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-github-event': 'pull_request', 'x-hub-signature-256': `sha256=${hmacHex(repo.webhookSecret, raw)}` }, body: raw });
    };
    test('off by default: a pull request does not move the issue', async () => {
      repo = await (await call('POST', '/rest/api/2/project/TEST/repositories', { provider: 'github', name: 'acme/pr' })).json();
      expect(await statusOf()).toBe('To Do');
      await pr('open', false);
      expect(await statusOf()).toBe('To Do');
    });
    test('opened moves it to the configured status, merged to the next; repeated deliveries change nothing more', async () => {
      expect((await call('PUT', `/rest/api/2/project/TEST/repositories/${repo.id}`, { prOpenedTransition: 'In Progress', prMergedTransition: 'done' })).status).toBe(200);
      const list = await (await call('GET', '/rest/api/2/project/TEST/repositories')).json();
      expect(list.find((r: any) => r.id === repo.id)).toMatchObject({ prOpenedTransition: 'In Progress', prMergedTransition: 'done' });
      await db.update(schema.scmLinks).set({ status: null }).where(eq(schema.scmLinks.repositoryId, repo.id)); // forget the earlier delivery
      await pr('open', false);
      expect(await statusOf()).toBe('In Progress');
      await pr('open', false); // retry: no second move (there is none to make anyway)
      expect(await statusOf()).toBe('In Progress');
      await pr('closed', true);
      expect(await statusOf()).toBe('Done');
    });
    test('a move the workflow does not allow leaves the issue where it is', async () => {
      await db.update(schema.issues).set({ statusId: seeded.status.id }).where(eq(schema.issues.id, issueId));
      await db.update(schema.scmLinks).set({ status: 'open' }).where(eq(schema.scmLinks.repositoryId, repo.id));
      await pr('closed', true); // To Do has no way to Done
      expect(await statusOf()).toBe('To Do');
    });
    test('changing another setting leaves the status rules alone', async () => {
      await call('PUT', `/rest/api/2/project/TEST/repositories/${repo.id}`, { prMergedTransition: 'done' });
      const r = await (await call('PUT', `/rest/api/2/project/TEST/repositories/${repo.id}`, { createIssues: true })).json();
      expect(r).toMatchObject({ prOpenedTransition: 'In Progress', prMergedTransition: 'done', createIssues: true });
      expect((await call('PUT', `/rest/api/2/project/TEST/repositories/${repo.id}`, {})).status).toBe(400);
    });
    test('clearing a setting turns it off', async () => {
      expect((await (await call('PUT', `/rest/api/2/project/TEST/repositories/${repo.id}`, { prMergedTransition: '' })).json()).prMergedTransition).toBeNull();
    });
  });
});
