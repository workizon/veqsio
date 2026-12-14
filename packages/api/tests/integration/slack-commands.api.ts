import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createHmac } from 'crypto';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq, like } from 'drizzle-orm';
import app from '../../src/app';

describe('Two-way Slack (slash command)', () => {
  let seeded: any;
  let admin = '';
  let bob = '';
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let issueKey = '';
  const SECRET = 'slack-signing-secret-123';
  const login = async (username: string) => (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const slack = (text: string, user = 'U1', opts: { secret?: string; ts?: number } = {}) => {
    const raw = new URLSearchParams({ team_id: 'T1', user_id: user, text, command: '/veqsio' }).toString();
    const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
    const sig = `v0=${createHmac('sha256', opts.secret ?? SECRET).update(`v0:${ts}:${raw}`).digest('hex')}`;
    return app.request('/rest/api/2/integrations/slack/command', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Slack-Request-Timestamp': ts, 'X-Slack-Signature': sig }, body: raw });
  };
  const say = async (text: string, user = 'U1') => (await (await slack(text, user)).json()).text as string;

  beforeAll(async () => {
    process.env.PUBLIC_URL = 'https://veqsio.example';
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    await db.delete(schema.systemSettings).where(like(schema.systemSettings.key, 'slack.commands.%')); // settings survive resetTestDb
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    await db.insert(schema.users).values({ username: 'bob', email: 'bob@veqsio.local', displayName: 'Bob', passwordHash: hash });
    // TEST: bob may browse, but not create; OTHER: closed to bob
    await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey: 'BROWSE_PROJECTS', anyUser: true });
    const [other] = await db.insert(schema.projects).values({ projectKey: 'OTHER', name: 'Other', leadId: seeded.user.id }).returning();
    const [closed] = await db.insert(schema.permissionSchemes).values({ name: 'Closed' }).returning();
    await db.insert(schema.permissionSchemeAssociations).values({ projectId: other.id, schemeId: closed.id });
    admin = await login('admin');
    bob = await login('bob');
    issueKey = (await (await call(admin, 'POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary: 'Fix <the> login page' } })).json()).key;
  }, 60000);
  afterAll(async () => { await db.delete(schema.systemSettings).where(like(schema.systemSettings.key, 'slack.commands.%')); await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('off by default: nothing is accepted, even with a valid signature', async () => {
    expect((await slack('help')).status).toBe(401);
  });

  test('only an administrator turns it on, and it needs the signing secret first', async () => {
    expect((await call(bob, 'PUT', '/rest/api/2/admin/slack-commands', { enabled: true })).status).toBe(403);
    expect((await call(admin, 'PUT', '/rest/api/2/admin/slack-commands', { enabled: true })).status).toBe(400);
    expect((await (await call(admin, 'GET', '/rest/api/2/admin/slack-commands')).json()).enabled).toBe(false); // the refused request changed nothing
    const ok = await call(admin, 'PUT', '/rest/api/2/admin/slack-commands', { enabled: true, signingSecret: SECRET });
    expect(ok.status).toBe(200);
    const j = await ok.json();
    expect(j).toMatchObject({ enabled: true, hasSecret: true });
    expect(j.commandUrl).toBe('https://veqsio.example/rest/api/2/integrations/slack/command');
    expect(JSON.stringify(await (await call(admin, 'GET', '/rest/api/2/admin/slack-commands')).json())).not.toContain(SECRET);
  });

  test('requests must be signed by Slack and fresh', async () => {
    expect((await slack('help', 'U1', { secret: 'wrong-secret' })).status).toBe(401);
    expect((await slack('help', 'U1', { ts: Math.floor(Date.now() / 1000) - 600 })).status).toBe(401);
    expect((await app.request('/rest/api/2/integrations/slack/command', { method: 'POST', body: 'text=help' })).status).toBe(401);
    expect((await slack('help')).status).toBe(200);
  });

  test('an unlinked Slack person is asked to link; a wrong code is refused', async () => {
    expect(await say(`${issueKey}`)).toContain('not linked');
    expect(await say('link WRONGCODE1')).toContain('wrong or has expired');
  });

  test('link with a one-time code (used once, expires), then create and look up issues as that person', async () => {
    const mk = async () => (await (await call(bob, 'POST', '/rest/api/2/user/slack-link-code')).json()).code as string;
    const code = await mk();
    expect(code).toMatch(/^[A-Z2-9]{10}$/);
    expect(await say(`link ${code}`)).toContain('Linked');
    expect(await say(`link ${code}`, 'U9')).toContain('wrong or has expired'); // single use
    expect((await (await call(bob, 'GET', '/rest/api/2/user/slack-link')).json()).linked).toBe(true);
    // expired code
    const old = await mk();
    await db.update(schema.slackLinkCodes).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(await say(`link ${old}`, 'U8')).toContain('wrong or has expired');

    // bob may browse TEST but not create there: the permission check is his, not the instance's
    expect(await say('create TEST New thing')).toContain('may not create');
    const card = await say(issueKey);
    expect(card).toContain(`https://veqsio.example/issues/${issueKey}`);
    expect(card).toContain('Fix &lt;the&gt; login page'); // escaped for Slack
    expect(await say('OTHER-1')).toContain('you can see');
    expect(await say('create OTHER Secret project issue')).toContain('no project OTHER you can use');
    expect(await say('create NOPE something')).toContain('no project NOPE you can use'); // same answer: no probing of project keys
    expect(await say('create TEST')).toContain('Use:');
  });

  test('a person who may create issues gets one, created in their name', async () => {
    await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey: 'CREATE_ISSUES', anyUser: true });
    const r = await say('create TEST Crash when saving');
    expect(r).toContain('Created <https://veqsio.example/issues/TEST-');
    const key = /issues\/(TEST-\d+)\|/.exec(r)![1];
    const [row] = await db.select().from(schema.issues).where(eq(schema.issues.issueKey, key));
    const [bobRow] = await db.select().from(schema.users).where(eq(schema.users.username, 'bob'));
    expect(row.reporterId).toBe(bobRow.id);
    expect(row.summary).toBe('Crash when saving');
  });

  test('a deactivated user stops working; unlink removes the link', async () => {
    await db.update(schema.users).set({ active: false }).where(eq(schema.users.username, 'bob'));
    expect(await say(issueKey)).toContain('not active');
    await db.update(schema.users).set({ active: true }).where(eq(schema.users.username, 'bob'));
    expect(await say('unlink')).toBe('Unlinked.');
    expect(await say(issueKey)).toContain('not linked');
    expect((await call(bob, 'GET', '/rest/api/2/user/slack-link')).status).toBe(200);
  });

  test('turned off again, the endpoint closes', async () => {
    await call(admin, 'PUT', '/rest/api/2/admin/slack-commands', { enabled: false });
    expect((await slack('help')).status).toBe(401);
    expect((await call(bob, 'POST', '/rest/api/2/user/slack-link-code')).status).toBe(404);
  });
});
