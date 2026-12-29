/** Live co-editing (/ws/collab): the real server with the real client of the web app (packages/web/lib/editor/live.ts). */
import { describe, test, expect, beforeAll, afterAll, afterEach } from 'bun:test';
import { eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import app from '../../src/app';
import { createServer, allowedOrigins } from '../../src/realtime/server';
import { redis } from '../../src/services/cache';
import { invalidateFeatures } from '../../src/features';
import { LiveSession, documentMarkdown, type LiveEvents } from '../../../web/lib/editor/live';

// read when connecting: other files of the suite change WEB_URL
const origin = () => allowedOrigins()[0]!;
const BODY = '# Plan\n\n* one\n* two\n\n:::info\nRead **this** @alice\n:::\n\n[![b](/a.png)](https://example.com)\n';

interface Peer {
  s: LiveSession;
  log: string[];
  saved: number[];
  wait(entry: string, ms?: number): Promise<void>;
}

describe('Live co-editing of pages', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let seeded: any;
  let handle: ReturnType<typeof createServer>;
  let base: string;
  let projectKey: string;
  const cookie: Record<string, string> = {};
  const ids: Record<string, number> = {};
  const open: LiveSession[] = [];

  const call = (who: string, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie[who]!, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const login = async (username: string) => {
    const res = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }) });
    cookie[username] = (res.headers.get('set-cookie') || '').split(';')[0]!;
  };
  const newPage = async (body = BODY) => {
    const res = await call('alice', 'POST', '/rest/api/2/pages', { title: 'Live', body, projectKey });
    expect(res.status).toBe(201);
    return (await res.json()).id as number;
  };
  const until = async (check: () => boolean | Promise<boolean>, ms = 3000) => {
    const end = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > end) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const row = async (pageId: number) => (await db.select().from(schema.pageCollabStates).where(eq(schema.pageCollabStates.pageId, pageId)))[0];

  function join(who: string, pageId: number, local = BODY, savedBody = local): Peer {
    const log: string[] = [];
    const saved: number[] = [];
    class Socket extends WebSocket {
      constructor(url: string) { super(url, { headers: { Cookie: cookie[who]!, Origin: origin() } } as any); }
    }
    const events: LiveEvents = {
      onReady: () => log.push('ready'),
      onUnavailable: (r) => log.push(`unavailable:${r}`),
      onPeers: () => {},
      onStatus: () => {},
      onSaved: (v) => { saved.push(v); log.push('saved'); },
      onReset: () => log.push('reset'),
      onForbidden: () => log.push('forbidden'),
    };
    const s = new LiveSession({ url: `${base}/ws/collab?page=${pageId}`, localBody: local, savedBody, events, WebSocketImpl: Socket as any, connectTimeoutMs: 2000 });
    open.push(s);
    return { s, log, saved, wait: (entry, ms) => until(() => log.includes(entry), ms).catch(() => { throw new Error(`no ${entry}: ${log.join(',')}`); }) };
  }

  /** types at the end of the first heading, as the editor binding would */
  const type = (p: Peer, text: string) => {
    const heading = p.s.doc.getXmlFragment('default').get(0) as any;
    const node = heading.get(0);
    node.insert(node.length, text);
  };
  const text = (p: Peer) => documentMarkdown(p.s.doc);

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    projectKey = 'TEST';
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    for (const name of ['alice', 'dave', 'carol']) {
      const [u] = await db.insert(schema.users).values({ username: name, email: `${name}@example.com`, displayName: name, passwordHash: hash }).returning();
      ids[name] = u!.id;
      const perms = name === 'carol' ? ['BROWSE_PROJECTS'] : ['BROWSE_PROJECTS', 'EDIT_ISSUES'];
      await db.insert(schema.permissionEntries).values(perms.map((p) => ({ schemeId: seeded.permScheme.id, permissionKey: p, userId: u!.id })));
    }
    for (let id = 1; id <= 10; id++) await redis.del(`veqsio:ratelimit:user:${id}`);
    invalidateFeatures();
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    for (const n of ['admin', 'alice', 'dave', 'carol']) await login(n);
    handle = createServer({ port: 0, fetch: app.fetch });
    base = `ws://localhost:${handle.server.port}`;
  });
  afterEach(async () => {
    open.splice(0).forEach((s) => s.destroy());
    await new Promise((r) => setTimeout(r, 100));
  });
  afterAll(async () => {
    handle.realtime.stop();
    handle.server.stop(true);
    await resetTestDb(testSql);
    await testSql.end();
  });

  test('a draft cannot grow past the size limit', async () => {
    const id = await newPage();
    const a = join('alice', id);
    await a.wait('ready');
    const b = join('dave', id);
    await b.wait('ready');
    type(a, 'x'.repeat(2_200_000));
    await new Promise((r) => setTimeout(r, 800));
    // the oversized change reached nobody and is not stored
    expect(text(b)).not.toContain('xxxxxxxxxx');
    expect((await row(id))!.state.length).toBeLessThan(100_000);
  });

  test('two editors share one text; unchanged text stays byte for byte; names come from the server', async () => {
    const id = await newPage();
    const a = join('alice', id);
    await a.wait('ready');
    const b = join('dave', id);
    await b.wait('ready');
    expect(text(a)).toBe(BODY);
    expect(text(b)).toBe(BODY);
    type(a, ' A');
    await until(() => text(b).startsWith('# Plan A'));
    type(b, ' B');
    await until(() => text(a).startsWith('# Plan A B'));
    expect(text(a)).toBe(text(b));
    expect(text(a)).toBe(BODY.replace('# Plan', '# Plan A B'));

    a.s.awareness.setLocalStateField('user', { id: ids.dave, name: 'mallory', color: '#000' });
    await until(() => b.s.peers.length === 1);
    expect(b.s.peers[0]).toMatchObject({ id: ids.alice, name: 'alice' });
    a.s.destroy();
    await until(() => b.s.peers.length === 0);
  });

  test('saving from the session keeps it going; versions and 409 work as before', async () => {
    const id = await newPage();
    const a = join('alice', id);
    await a.wait('ready');
    const b = join('dave', id);
    await b.wait('ready');
    type(a, ' saved');
    await until(() => text(b).includes('saved'));
    const put = await call('alice', 'PUT', `/rest/api/2/pages/${id}`, { body: text(a), expectedVersion: a.s.version }, { 'X-Collab-Epoch': a.s.epoch! });
    expect(put.status).toBe(200);
    await a.wait('saved');
    await b.wait('saved');
    expect(b.s.version).toBe(2);
    expect((await row(id))!.baseVersion).toBe(2);
    const stale = await call('dave', 'PUT', `/rest/api/2/pages/${id}`, { body: 'late', expectedVersion: 1 }, { 'X-Collab-Epoch': b.s.epoch! });
    expect(stale.status).toBe(409);
    expect((await stale.json()).currentVersion).toBe(2);
    const versions = await (await call('alice', 'GET', `/rest/api/2/pages/${id}/versions`)).json();
    expect(versions.versions.map((v: any) => v.version)).toEqual([2, 1]);
    expect(b.log).not.toContain('reset');
  });

  test('a write from outside the session ends it; the new text is what the next session starts from', async () => {
    const id = await newPage();
    const a = join('alice', id);
    await a.wait('ready');
    type(a, ' unsaved');
    const put = await call('dave', 'PUT', `/rest/api/2/pages/${id}`, { body: 'from the API\n', expectedVersion: 1 });
    expect(put.status).toBe(200);
    await a.wait('reset');
    expect(text(a)).toContain('unsaved'); // the writer keeps the text
    expect(await row(id)).toBeUndefined();
    const b = join('alice', id, 'from the API\n');
    await b.wait('ready');
    expect(text(b)).toBe('from the API\n');

    const restore = await call('alice', 'POST', `/rest/api/2/pages/${id}/versions/1/restore`);
    expect(restore.status).toBe(200);
    await b.wait('reset');
  });

  test('unsaved changes stay in the shared draft until the page changes; the last editor can discard it', async () => {
    const id = await newPage();
    const a = join('alice', id);
    await a.wait('ready');
    type(a, ' draft');
    await new Promise((r) => setTimeout(r, 200));
    a.s.destroy();
    await new Promise((r) => setTimeout(r, 200));
    const b = join('dave', id);
    await b.wait('ready');
    expect(text(b)).toContain('# Plan draft');

    // somebody with unsaved text of their own is not merged into it
    const c = join('alice', id, BODY + 'mine', BODY);
    await c.wait('unavailable:busy');

    b.s.discard();
    await until(async () => !(await row(id)));
  });

  test('only people who may edit are connected', async () => {
    const id = await newPage();
    const viewer = join('carol', id);
    await viewer.wait('forbidden');
    expect(viewer.log).not.toContain('ready');
    const missing = join('alice', 999999);
    await missing.wait('forbidden');
    const anon = await fetch(`${base.replace('ws:', 'http:')}/ws/collab?page=${id}`, { headers: { upgrade: 'websocket', connection: 'upgrade' } });
    expect(anon.status).toBe(401);
  });

  /** joins as dave, applies the change and expects dave to be cut off and ignored from then on */
  const revoked = async (change: (id: number) => Promise<unknown>) => {
    const id = await newPage();
    const a = join('alice', id);
    await a.wait('ready');
    const b = join('dave', id);
    await b.wait('ready');
    await change(id);
    await b.wait('forbidden');
    type(b, ' intruder');
    type(a, ' owner');
    await new Promise((r) => setTimeout(r, 300));
    expect(text(a)).not.toContain('intruder');
    expect(text(b)).not.toContain('owner');
    expect(a.log).not.toContain('forbidden');
    return id;
  };

  test('a new restriction cuts the live channel', async () => {
    const id = await revoked(async (id) => {
      const res = await call('alice', 'PUT', `/rest/api/2/pages/${id}/restrictions`, { edit: [{ type: 'user', id: ids.alice }] });
      expect(res.status).toBe(200);
    });
    const again = join('dave', id);
    await again.wait('forbidden');
  });

  test('locking cuts the live channel', async () => {
    await revoked(async (id) => expect((await call('alice', 'PUT', `/rest/api/2/pages/${id}`, { locked: true })).status).toBe(200));
  });

  test('archiving cuts everybody', async () => {
    const id = await newPage();
    const a = join('alice', id);
    await a.wait('ready');
    expect((await call('alice', 'POST', `/rest/api/2/pages/${id}/archive`)).status).toBe(200);
    await a.wait('forbidden');
  });

  test('losing the project permission or signing out is noticed by the sweep', async () => {
    await revoked(async () => {
      await db.delete(schema.permissionEntries).where(eq(schema.permissionEntries.userId, ids.dave!));
      await handle.realtime.collab.recheck();
    });
    await db.insert(schema.permissionEntries).values(['BROWSE_PROJECTS', 'EDIT_ISSUES'].map((p) => ({ schemeId: seeded.permScheme.id, permissionKey: p, userId: ids.dave! })));
    await revoked(async () => {
      await app.request('/rest/auth/1/session', { method: 'DELETE', headers: { Cookie: cookie.dave! } });
      await handle.realtime.collab.recheck();
    });
    await login('dave');
  });

  test('with Pages switched off the live channel is closed: open sessions, new ones, changes and the stored draft', async () => {
    const id = await newPage();
    const a = join('alice', id);
    await a.wait('ready');
    type(a, ' before');
    await until(async () => !!(await row(id)));
    await new Promise((r) => setTimeout(r, 1300));
    const stored = (await row(id))!.state;
    const toggle = async (enabled: boolean) => expect((await call('admin', 'PUT', '/rest/api/2/admin/features/pages', { enabled })).status).toBe(200);
    await toggle(false);
    // the administrator's switch itself cuts the session
    await a.wait('forbidden');
    type(a, ' after');
    const upgrade = await fetch(`${base.replace('ws:', 'http:')}/ws/collab?page=${id}`, { headers: { upgrade: 'websocket', connection: 'upgrade', cookie: cookie.alice!, origin: origin() } });
    expect(upgrade.status).toBe(404);
    const b = join('alice', id);
    await b.wait('unavailable:offline', 4000);
    expect(b.log).not.toContain('ready');
    expect(b.s.doc.getXmlFragment('default').length).toBe(0);
    expect((await row(id))!.state).toBe(stored);
    await toggle(true);
    const c = join('alice', id);
    await c.wait('ready');
    expect(text(c)).toContain('before');
    expect(text(c)).not.toContain('after');
  });
});
