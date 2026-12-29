import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createHmac, createSign, generateKeyPairSync } from 'crypto';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq, like, or } from 'drizzle-orm';
import app from '../../src/app';
import { chatHttp } from '../../src/integrations/chat-store';
import { resetTeamsCaches } from '../../src/integrations/teams';
import { slackManifest } from '../../src/integrations/slack-app';
import { refreshSecurityLevelsFlag } from '../../src/security/issue-security';
import { pendingUnfurls } from '../../src/routes/chat-apps';
import { invalidateFeatures, invalidateProjectFeatures, setFeatureEnabled } from '../../src/features';

describe('Chat apps: Slack actions and unfurling, Microsoft Teams bot', () => {
  let seeded: any;
  let admin = '';
  let bob = '';
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let key = '';
  let restricted = '';
  const SECRET = 'slack-signing-secret-123';
  const APP_ID = '11111111-2222-3333-4444-555555555555';
  const TENANT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const SERVICE = 'https://smba.trafficmanager.net/emea/';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const outgoing: Array<{ url: string; body: any; headers: Record<string, string> }> = [];
  const realFetch = chatHttp.fetch;

  const login = async (username: string) => (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });

  const signed = (path: string, raw: string, type: string, secret = SECRET) => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = `v0=${createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}`;
    return app.request(path, { method: 'POST', headers: { 'Content-Type': type, 'X-Slack-Request-Timestamp': ts, 'X-Slack-Signature': sig }, body: raw });
  };
  const command = (text: string, user = 'U1', extra: Record<string, string> = {}) =>
    signed('/rest/api/2/integrations/slack/command', new URLSearchParams({ team_id: 'T1', user_id: user, text, ...extra }).toString(), 'application/x-www-form-urlencoded');
  const say = async (text: string, user = 'U1') => (await (await command(text, user)).json()).text as string;
  // deliberately not canonical JSON: the signature is over the bytes as sent
  const event = (body: unknown, secret = SECRET) => signed('/rest/api/2/integrations/slack/events', JSON.stringify(body, null, 2), 'application/json', secret);
  const shared = async (urls: string[], user = 'U1', eventId = `Ev${Math.random()}`) => {
    const r = await event({ type: 'event_callback', team_id: 'T1', event_id: eventId, event: { type: 'link_shared', user, channel: 'C1', message_ts: '1.2', links: urls.map((url) => ({ url })) } });
    await Promise.all([...pendingUnfurls]);
    return r;
  };

  const jwt = (claims: Record<string, unknown> = {}, priv = privateKey, kid = 'k1') => {
    const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const data = `${b({ alg: 'RS256', typ: 'JWT', kid })}.${b({ iss: 'https://api.botframework.com', aud: APP_ID, serviceurl: SERVICE, nbf: now - 10, exp: now + 3000, ...claims })}`;
    return `${data}.${createSign('RSA-SHA256').update(data).sign(priv).toString('base64url')}`;
  };
  const activity = (over: Record<string, unknown> = {}, who = 'aad-bob') => ({
    type: 'message', id: 'a1', channelId: 'msteams', serviceUrl: SERVICE, from: { id: `29:${who}`, aadObjectId: who }, recipient: { id: '28:bot' },
    conversation: { id: 'conv1', conversationType: 'personal', tenantId: TENANT }, ...over,
  });
  const teams = (a: unknown, token = jwt()) => app.request('/rest/api/2/integrations/teams/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(a) });
  const tell = async (text: string, who = 'aad-bob', over: Record<string, unknown> = {}) => {
    outgoing.length = 0;
    expect((await teams(activity({ text, ...over }, who))).status).toBe(200);
    return String(outgoing.find((o) => o.url.startsWith(SERVICE))?.body?.text ?? '');
  };

  beforeAll(async () => {
    process.env.PUBLIC_URL = 'https://veqsio.example';
    process.env.CHAT_RATE_PER_MINUTE = '1000'; // the whole story runs within a minute
    chatHttp.fetch = async (url, init) => {
      const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('openidconfiguration')) return json({ jwks_uri: 'https://login.botframework.com/v1/.well-known/keys' });
      if (url.endsWith('/keys')) return json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', endorsements: ['msteams'] }] });
      const raw = String(init?.body ?? '');
      outgoing.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, body: raw.startsWith('{') ? JSON.parse(raw) : raw });
      if (url.includes('login.microsoftonline.com')) return json({ access_token: 'bot-access', expires_in: 3600 });
      return json({ ok: true });
    };
    resetTeamsCaches();
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    await db.delete(schema.systemSettings).where(or(like(schema.systemSettings.key, 'slack.%'), like(schema.systemSettings.key, 'teams.%'), eq(schema.systemSettings.key, 'features.disabled')));
    invalidateFeatures(); invalidateProjectFeatures();
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    await db.insert(schema.users).values({ username: 'bob', email: 'bob@veqsio.local', displayName: 'Bob', passwordHash: hash });
    await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey: 'BROWSE_PROJECTS', anyUser: true });
    admin = await login('admin');
    bob = await login('bob');
    const mk = async (summary: string) => (await (await call(admin, 'POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary } })).json()).key as string;
    key = await mk('Fix [the] <login> page');
    restricted = await mk('Salary spreadsheet leaks');
    expect((await call(admin, 'PUT', '/rest/api/2/admin/slack-commands', { enabled: true, signingSecret: SECRET })).status).toBe(200);
  }, 60000);
  afterAll(async () => {
    chatHttp.fetch = realFetch;
    await db.delete(schema.systemSettings).where(or(like(schema.systemSettings.key, 'slack.%'), like(schema.systemSettings.key, 'teams.%'), eq(schema.systemSettings.key, 'features.disabled')));
    invalidateFeatures(); invalidateProjectFeatures();
    await resetTestDb(testSql); await testSql.end();
  }, 60000);

  test('administration: secrets are write-only, ids are checked, only system administrators', async () => {
    expect((await call(bob, 'GET', '/rest/api/2/admin/chat-apps')).status).toBe(403);
    expect((await call(admin, 'PUT', '/rest/api/2/admin/chat-apps', { teams: { enabled: true } })).status).toBe(400);
    expect((await call(admin, 'PUT', '/rest/api/2/admin/chat-apps', { teams: { appId: 'nope' } })).status).toBe(400);
    const r = await call(admin, 'PUT', '/rest/api/2/admin/chat-apps', { slackBotToken: 'xoxb-1234567890-abc', teams: { enabled: true, appId: APP_ID, tenantId: TENANT, clientSecret: 'teams-client-secret' } });
    expect(r.status).toBe(200);
    const text = JSON.stringify(await r.json());
    expect(text).not.toContain('teams-client-secret');
    expect(text).not.toContain('xoxb-1234567890');
    const m = slackManifest('https://veqsio.example/');
    expect(m.features.slash_commands[0].url).toBe('https://veqsio.example/rest/api/2/integrations/slack/command');
    expect(m.settings.event_subscriptions.request_url).toBe('https://veqsio.example/rest/api/2/integrations/slack/events');
  });

  test('Slack: comment, assign, transition, search, all with the linked person\'s permissions', async () => {
    const code = (await (await call(bob, 'POST', '/rest/api/2/user/slack-link-code')).json()).code;
    expect(await say(`link ${code}`)).toContain('Linked');
    expect(await say('help')).toContain('/veqsio transition');

    // bob may browse only
    expect(await say(`comment ${key} hello`)).toMatch(/permission|Forbidden/i);
    expect(await say(`assign ${key} me`)).toMatch(/permission|Forbidden/i);
    expect(await say(`transition ${key} In Progress`)).toMatch(/permission|Forbidden/i);
    expect((await db.select().from(schema.comments)).length).toBe(0);

    for (const permissionKey of ['ADD_COMMENTS', 'EDIT_ISSUES', 'TRANSITION_ISSUES', 'CREATE_ISSUES']) await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey, anyUser: true });
    const [bobRow] = await db.select().from(schema.users).where(eq(schema.users.username, 'bob'));

    expect(await say(`comment ${key} first line\nsecond line`)).toContain('Comment added');
    const [c] = await db.select().from(schema.comments);
    expect([c.authorId, c.body]).toEqual([bobRow.id, 'first line\nsecond line']);

    expect(await say(`assign ${key} <@U1|bob>`)).toContain('assigned to Bob');
    expect(await say(`assign ${key} none`)).toContain('unassigned');
    expect(await say(`assign ${key} <@U77|ghost>`)).toContain('has not linked');
    expect(await say(`assign ${key} admin@veqsio.local`)).toContain('assigned to Administrator');
    expect(await say(`assign ${key} nobody-here`)).toContain('No single active user');

    expect(await say(`transition ${key} Nowhere`)).toContain('Choose one of: Start Progress');
    expect(await say(`move ${key} in progress`)).toContain('moved to In Progress');
    const [row] = await db.select().from(schema.issues).where(eq(schema.issues.issueKey, key));
    expect(row.statusId).toBe(seeded.status2.id);

    expect(await say('search login')).toContain(key);
    expect(await say(`search project = TEST AND assignee = admin`)).toContain(key);
    expect(await say('search zzzznothing')).toBe('Nothing found.');
    expect(await say('create TEST Made from chat')).toContain('Created <https://veqsio.example/issues/TEST-');
    // no session is left behind, and the reply escapes issue text
    expect(await say(key)).toContain('&lt;login&gt;');
  }, 60000);

  test('Slack: an issue hidden by its security level does not exist for the others; a captured command is not accepted twice', async () => {
    const [scheme] = await db.insert(schema.issueSecuritySchemes).values({ name: `S${Date.now()}` }).returning();
    const [level] = await db.insert(schema.issueSecurityLevels).values({ schemeId: scheme.id, name: 'Secret' }).returning();
    await db.insert(schema.issueSecuritySchemeAssociations).values({ projectId: seeded.project.id, schemeId: scheme.id });
    await db.update(schema.issues).set({ securityLevelId: level.id }).where(eq(schema.issues.issueKey, restricted));
    await refreshSecurityLevelsFlag();
    for (const t of [restricted, `comment ${restricted} x`, `assign ${restricted} me`, `transition ${restricted} In Progress`]) expect(await say(t)).toContain('you can see');
    expect(await say('search salary')).not.toContain('Salary');

    const raw = new URLSearchParams({ team_id: 'T1', user_id: 'U1', text: 'help', trigger_id: `t${Date.now()}` }).toString();
    const ts = String(Math.floor(Date.now() / 1000));
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Slack-Request-Timestamp': ts, 'X-Slack-Signature': `v0=${createHmac('sha256', SECRET).update(`v0:${ts}:${raw}`).digest('hex')}` };
    const post = () => app.request('/rest/api/2/integrations/slack/command', { method: 'POST', headers, body: raw });
    expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(401);
  });

  test('Slack: link unfurling is signed, uses the poster\'s permissions and never shows restricted issues', async () => {
    expect((await event({ type: 'url_verification', challenge: 'abc' }, 'wrong')).status).toBe(401);
    expect(await (await event({ type: 'url_verification', challenge: 'abc' })).json()).toEqual({ challenge: 'abc' });

    outgoing.length = 0;
    const url = `https://veqsio.example/issues/${key}`;
    expect((await shared([url, `https://veqsio.example/issues/${restricted}`, `https://evil.example/issues/${key}`], 'U1', 'Ev-once')).status).toBe(200);
    expect(outgoing.length).toBe(1);
    expect(outgoing[0].url).toBe('https://slack.com/api/chat.unfurl');
    expect(outgoing[0].headers.Authorization).toBe('Bearer xoxb-1234567890-abc');
    expect(Object.keys(outgoing[0].body.unfurls)).toEqual([url]);
    expect(JSON.stringify(outgoing[0].body)).not.toContain('Salary');
    await shared([url], 'U1', 'Ev-once'); // Slack's retry of the same event
    expect(outgoing.length).toBe(1);

    outgoing.length = 0;
    await shared([url], 'U404');
    expect(outgoing[0].body.user_auth_required).toBe(true);
    expect(outgoing[0].body.unfurls).toEqual({});
  });

  test('Teams: the Microsoft token is required and fully checked', async () => {
    const a = activity({ text: 'help' });
    const now = Math.floor(Date.now() / 1000);
    for (const [name, token] of [
      ['garbage', 'nope'], ['other key', jwt({}, other.privateKey)], ['unknown kid', jwt({}, privateKey, 'k9')], ['audience', jwt({ aud: TENANT })],
      ['issuer', jwt({ iss: 'https://evil.example' })], ['expired', jwt({ exp: now - 4000 })], ['service url', jwt({ serviceurl: 'https://smba.trafficmanager.net/other/' })],
    ]) expect((await teams(a, token)).status, name).toBe(401);
    const evil = 'https://evil.example/';
    expect((await teams(activity({ text: 'help', serviceUrl: evil }), jwt({ serviceurl: evil }))).status).toBe(401);
    expect((await teams(activity({ text: 'help', channelId: 'webchat' }))).status).toBe(401);
    // another organisation: accepted by Microsoft's signature, ignored by us
    outgoing.length = 0;
    expect((await teams(activity({ text: 'help', conversation: { id: 'c', conversationType: 'personal', tenantId: APP_ID } }))).status).toBe(200);
    expect(outgoing.length).toBe(0);
  });

  test('Teams: link in a 1:1 chat, then act as that person', async () => {
    expect(await tell(key)).toContain('not linked');
    const code = (await (await call(bob, 'POST', '/rest/api/2/user/teams-link-code')).json()).code;
    expect(await tell(`link ${code}`, 'aad-bob', { conversation: { id: 'g', conversationType: 'channel', tenantId: TENANT } })).toContain('1:1');
    expect(await tell(`link ${code}`)).toContain('Linked');
    expect((await (await call(bob, 'GET', '/rest/api/2/user/teams-link')).json()).linked).toBe(true);
    const reply = outgoing.find((o) => o.url.startsWith(SERVICE))!;
    expect(reply.url).toBe(`${SERVICE}v3/conversations/conv1/activities/a1`);
    expect(reply.headers.Authorization).toBe('Bearer bot-access');

    const channel = { conversation: { id: 'g', conversationType: 'channel', tenantId: TENANT }, entities: [{ type: 'mention', text: '<at>Veqsio</at>', mentioned: { id: '28:bot' } }] };
    expect(await tell(`<at>Veqsio</at> comment ${key} from teams`, 'aad-bob', channel)).toContain('Comment added');
    expect((await db.select().from(schema.comments)).some((x) => x.body === 'from teams')).toBe(true);
    const card = await tell(key);
    expect(card).toContain(`[${key}](https://veqsio.example/issues/${key})`);
    expect(card).toContain('Fix \\[the\\] &lt;login&gt; page'); // no markdown or markup from issue text
    expect(await tell(restricted)).toContain('you can see');
  }, 60000);

  test('Teams: link preview card for a pasted address', async () => {
    const invoke = (url: string, who = 'aad-bob') => teams(activity({ type: 'invoke', name: 'composeExtension/queryLink', value: { url } }, who)).then((r) => r.json());
    const ok = await invoke(`https://veqsio.example/issues/${key}`);
    expect(ok.composeExtension.attachments[0].content.type).toBe('AdaptiveCard');
    expect(JSON.stringify(ok)).toContain('Fix [the] <login> page'); // TextRun is plain text
    expect(await invoke(`https://veqsio.example/issues/${restricted}`)).toEqual({});
    expect(await invoke(`https://evil.example/issues/${key}`)).toEqual({});
    expect((await invoke(`https://veqsio.example/issues/${key}`, 'aad-stranger')).composeExtension.text).toContain('not linked');
  });

  test('commands are rate limited per person', async () => {
    const code = (await (await call(admin, 'POST', '/rest/api/2/user/slack-link-code')).json()).code;
    expect(await say(`link ${code}`, 'U2')).toContain('Linked');
    const was = process.env.CHAT_RATE_PER_MINUTE;
    process.env.CHAT_RATE_PER_MINUTE = '2';
    const answers: string[] = [];
    for (let n = 0; n < 4; n++) answers.push(await say(key, 'U2'));
    process.env.CHAT_RATE_PER_MINUTE = was ?? '1000';
    expect(answers[3]).toContain('Too many commands');
  });

  test('switched off per project: no chat actions or previews for that project', async () => {
    const off = async (ids: string[]) => { await db.update(schema.projects).set({ disabledFeatures: ids }).where(eq(schema.projects.id, seeded.project.id)); invalidateProjectFeatures(); };
    await off(['chat-apps']);
    expect(await say(`comment ${key} no`)).toContain('switched off');
    expect(await say(key)).toContain(key); // the old show command stays
    expect(await say('search login')).toBe('Nothing found.');
    outgoing.length = 0;
    await shared([`https://veqsio.example/issues/${key}`]);
    expect(outgoing.length).toBe(0);
    await off(['integrations']);
    expect(await say(key)).toContain('switched off');
    expect(await say('create TEST Another one')).toContain('switched off');
    await off([]);
  });

  test('switched off for the instance: 404, the old command keeps create and show, links are kept', async () => {
    await setFeatureEnabled('chat-apps', false);
    expect((await event({ type: 'url_verification', challenge: 'a' })).status).toBe(404);
    expect((await teams(activity({ text: 'help' }))).status).toBe(404);
    for (const p of ['/rest/api/2/admin/chat-apps', '/rest/api/2/user/teams-link']) expect((await call(admin, 'GET', p)).status).toBe(404);
    expect(await say(`assign ${key} me`)).toContain('switched off');
    expect(await say(key)).toContain(key);
    expect(await say('help')).not.toContain('transition');
    await setFeatureEnabled('chat-apps', true);

    await setFeatureEnabled('integrations', false);
    expect((await command('help')).status).toBe(404);
    expect((await teams(activity({ text: 'help' }))).status).toBe(404);
    await setFeatureEnabled('integrations', true);
    expect((await (await call(bob, 'GET', '/rest/api/2/user/teams-link')).json()).linked).toBe(true);
    expect(await tell('unlink')).toBe('Unlinked.');
  });
});
