import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { deflateRawSync } from 'zlib';
import { and, eq } from 'drizzle-orm';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import app from '../../src/app';
import { setConfluenceTransport } from '../../src/migration/wiki/confluence-live';

function zip(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let off = 0;
  for (const [name, data] of Object.entries(files)) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data); const c = deflateRawSync(raw); const n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(c.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(c.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, n, c); central.push(ch, n); off += 30 + n.length + c.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

/** Shaped like a space export: current pages, an old version, a restriction, a picture and a document. */
function spaceExport(homeText: string, pdf = 'PDF one', pdfVersion = 1) {
  const cdata = (s: string) => `<![CDATA[${s}]]>`;
  const prop = (n: string, v: string) => `<property name="${n}">${cdata(v)}</property>`;
  const ref = (n: string, cls: string, id: number) => `<property name="${n}" class="${cls}"><id name="id">${id}</id></property>`;
  const obj = (cls: string, id: number, body: string) => `<object class="${cls}" package="com.atlassian.confluence.x">\n<id name="id">${id}</id>\n${body}\n</object>`;
  const page = (id: number, title: string, parent?: number, extra = '') => obj('Page', id, `${prop('title', title)}${parent ? ref('parent', 'Page', parent) : ''}${prop('contentStatus', 'current')}${extra}`);
  const content = (id: number, pageId: number, body: string) => obj('BodyContent', id, `${prop('body', body)}${ref('content', 'Page', pageId)}<property name="bodyType">2</property>`);
  const entities = `<?xml version="1.0" encoding="UTF-8"?>\n<hibernate-generic datetime="2026-12-01 10:00:00">\n${[
    obj('Space', 900, `${prop('name', 'Docs')}${prop('key', 'DOC')}`),
    page(1, 'Home [Docs]', undefined, '<property name="position">0</property>'),
    page(2, 'Guide', 1, '<property name="position">1</property>'),
    page(3, 'Secrets', 1, '<property name="position">2</property>'),
    page(4, 'Under secrets', 3),
    obj('Page', 5, `${prop('title', 'Guide')}${ref('originalVersion', 'Page', 2)}${prop('contentStatus', 'current')}`),
    obj('ContentPermissionSet', 700, `${prop('type', 'View')}${ref('owningContent', 'Page', 3)}`),
    content(101, 1, `<p>${homeText}</p><ac:structured-macro ac:name="children"/>`),
    content(102, 2, `<p><ac:image><ri:attachment ri:filename="shot (1).png"/></ac:image> <ac:link><ri:page ri:content-title="Home [Docs]"/></ac:link> <ac:link><ri:attachment ri:filename="manual.pdf"/></ac:link> <ac:link><ri:page ri:content-title="Elsewhere" ri:space-key="OPS"/></ac:link></p>`),
    content(103, 3, '<p>launch codes</p>'),
    content(104, 4, '<p>more codes</p>'),
    obj('Attachment', 20, `${prop('title', 'shot (1).png')}${ref('containerContent', 'Page', 2)}<property name="version">1</property>${prop('contentStatus', 'current')}`),
    obj('Attachment', 21, `${prop('title', 'manual.pdf')}${ref('content', 'Page', 2)}<property name="version">${pdfVersion}</property>${prop('contentStatus', 'current')}`),
  ].join('\n')}\n</hibernate-generic>`;
  return zip({ 'entities.xml': entities, 'attachments/2/20/1': PNG, [`attachments/2/21/${pdfVersion}`]: pdf });
}

describe('Confluence import', () => {
  let seeded: any;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  const cookies: Record<string, string> = {};
  const call = (who: string, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookies[who] }, body: body === undefined ? undefined : JSON.stringify(body) });
  const BASE = '/rest/api/2/migration/confluence';

  async function upload(bytes: Buffer): Promise<string> {
    const { uploadId } = await (await call('admin', 'POST', `${BASE}/upload`, { filename: 'DOC.zip', size: bytes.length })).json();
    // two chunks
    const cut = Math.floor(bytes.length / 2);
    for (const [offset, part] of [[0, bytes.subarray(0, cut)], [cut, bytes.subarray(cut)]] as const) {
      const fd = new FormData(); fd.set('offset', String(offset)); fd.set('chunk', new File([part], 'chunk'));
      const r = await app.request(`${BASE}/upload/${uploadId}`, { method: 'POST', headers: { Cookie: cookies.admin }, body: fd });
      expect(r.status).toBe(200);
    }
    return uploadId;
  }
  async function run(body: Record<string, unknown>) {
    const res = await call('admin', 'POST', `${BASE}/run`, body);
    expect(res.status).toBe(202);
    const { sessionId } = await res.json();
    for (let i = 0; i < 200; i++) {
      const s = await (await call('admin', 'GET', `${BASE}/sessions/${sessionId}`)).json();
      if (s.status !== 'running') return s;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('import did not finish');
  }
  const allPages = () => db.select().from(schema.pages);
  const byTitle = async (t: string) => (await allPages()).find((p) => p.title === t)!;

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    await db.insert(schema.users).values({ username: 'eve', email: 'eve@example.com', displayName: 'eve', passwordHash: hash });
    for (const u of ['admin', 'eve']) {
      const res = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'pw-123456' }) });
      cookies[u] = (res.headers.get('set-cookie') || '').split(';')[0];
    }
  });
  afterAll(async () => { setConfluenceTransport({}); await resetTestDb(testSql); await testSql.end(); });

  test('only administrators', async () => {
    expect((await call('eve', 'POST', `${BASE}/run`, { uploadId: '00000000-0000-0000-0000-000000000000' })).status).toBe(403);
    expect((await call('eve', 'POST', `${BASE}/spaces`, {})).status).toBe(403);
    expect((await call('eve', 'GET', `${BASE}/sessions/1`)).status).toBe(403);
  });

  test('preview writes nothing and counts', async () => {
    const uploadId = await upload(spaceExport('Welcome'));
    const s = await run({ uploadId, dryRun: true });
    expect(s.status).toBe('completed');
    expect(s.report).toMatchObject({ pages: 4, created: 4, updated: 0, restricted: 2, pictures: 1, attachments: 1, brokenLinks: 0 });
    expect(s.report.warnings.some((w: any) => w.message.includes('OPS'))).toBe(true);
    expect((await allPages()).length).toBe(0);
  });

  test('import: tree, pictures, attachments, links, restrictions', async () => {
    const s = await run({ uploadId: await upload(spaceExport('Welcome')), dryRun: false });
    expect(s.status).toBe('completed');
    expect(s.report).toMatchObject({ pages: 4, created: 4, restricted: 2, pictures: 1, attachments: 1 });
    const home = await byTitle('Home [Docs]'), guide = await byTitle('Guide'), secrets = await byTitle('Secrets'), under = await byTitle('Under secrets');
    expect((await allPages()).length).toBe(4);
    expect(guide.parentId).toBe(home.id);
    expect(under.parentId).toBe(secrets.id);
    // the restricted child is not named in the parent's list of children
    expect(home.body).toContain(`- [Guide](/pages/${guide.id})`);
    expect(home.body).not.toContain('Secrets');
    expect(guide.body).toMatch(new RegExp(`!\\[shot \\(1\\)\\.png\\]\\(/rest/api/2/pages/${guide.id}/images/[0-9a-f-]+\\.png\\)`));
    expect(guide.body).toContain(`](/pages/${home.id})`);
    const [att] = await db.select().from(schema.pageAttachments).where(eq(schema.pageAttachments.pageId, guide.id));
    expect(att).toMatchObject({ filename: 'manual.pdf', mimeType: 'application/pdf', size: 7 });
    expect(guide.body).toContain(`[manual.pdf](/rest/api/2/pages/${guide.id}/attachments/${att.id})`);
    const dl = await call('admin', 'GET', `/rest/api/2/pages/${guide.id}/attachments/${att.id}`);
    expect(await dl.text()).toBe('PDF one');
    // restricted pages are invisible to others
    for (const p of [secrets, under]) expect((await call('eve', 'GET', `/rest/api/2/pages/${p.id}`)).status).toBe(404);
    expect((await call('eve', 'GET', `/rest/api/2/pages/${guide.id}`)).status).toBe(200);
  });

  test('running it again changes nothing; a new version updates; local edits are kept', async () => {
    const before = (await allPages()).map((p) => [p.id, p.version, p.body]);
    const again = await run({ uploadId: await upload(spaceExport('Welcome')), dryRun: false });
    expect(again.report).toMatchObject({ created: 0, updated: 0, unchanged: 4, pictures: 0, attachments: 0 });
    expect((await allPages()).map((p) => [p.id, p.version, p.body])).toEqual(before);
    expect((await db.select().from(schema.pageAttachments)).length).toBe(1);

    const guide = await byTitle('Guide');
    expect((await call('admin', 'PUT', `/rest/api/2/pages/${guide.id}`, { body: 'my own text' })).status).toBe(200);
    const next = await run({ uploadId: await upload(spaceExport('Welcome back', 'PDF number two', 2)), dryRun: false });
    expect(next.report).toMatchObject({ created: 0, updated: 1, kept: 1, attachments: 1 });
    expect((await byTitle('Guide')).body).toBe('my own text');
    const home = await byTitle('Home [Docs]');
    expect(home.body).toContain('Welcome back');
    expect(home.version).toBe(2);
    const versions = await db.select().from(schema.pageVersions).where(eq(schema.pageVersions.pageId, home.id));
    expect(versions.length).toBe(2);
    const atts = await db.select().from(schema.pageAttachments).where(eq(schema.pageAttachments.pageId, guide.id));
    expect(atts.length).toBe(1);
    expect(atts[0].size).toBe(14);
  });

  test('a broken file fails the job with a readable message', async () => {
    const s = await run({ uploadId: await upload(zip({ 'index.html': '<html/>' })), dryRun: true });
    expect(s.status).toBe('failed');
    expect(s.errors[0]).toContain('HTML export');
  });

  test('live import from Confluence Cloud: token only to the site, media redirect without it', async () => {
    const [project] = await db.select().from(schema.projects).limit(1);
    const seen: { url: string; auth: string | null }[] = [];
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
    setConfluenceTransport({
      sleep: async () => {},
      fetchImpl: (async (url: string, init?: RequestInit) => {
        const u = new URL(url);
        seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
        if (u.hostname === '93.184.215.14') return new Response(PNG);
        const p = u.pathname + u.search;
        if (p.startsWith('/wiki/api/v2/spaces?keys=LIV')) return json({ results: [{ id: '55', key: 'LIV' }] });
        if (p.startsWith('/wiki/api/v2/spaces/55/pages?status')) return json({ results: [{ id: '1001', title: 'Live home', body: { storage: { value: '<h1>Hi</h1><p><ac:image><ri:attachment ri:filename="l.png"/></ac:image></p>' } } }], _links: { next: '/wiki/api/v2/spaces/55/pages?cursor=2' } });
        if (p === '/wiki/api/v2/spaces/55/pages?cursor=2') return json({ results: [
          { id: '1002', title: 'In a folder', parentId: '2000', parentType: 'folder', body: { storage: { value: '<p>x</p>' } } },
          { id: '1003', title: 'Under a whiteboard', parentId: '3000', parentType: 'whiteboard', body: { storage: { value: '<p>y</p>' } } },
        ] });
        if (p === '/wiki/api/v2/folders/2000') return json({ id: '2000', title: 'A folder', parentId: '1001', parentType: 'page' });
        if (p.includes('/restriction/byOperation/read')) return json({ restrictions: { user: { results: [] }, group: { results: [] } } });
        if (p.startsWith('/wiki/api/v2/pages/1001/attachments')) return json({ results: [{ id: 'att77', title: 'l.png', version: { number: 1 }, fileSize: PNG.length, downloadLink: '/download/attachments/1001/l.png' }] });
        if (p.includes('/attachments?')) return json({ results: [] });
        if (p === '/wiki/download/attachments/1001/l.png') return new Response(null, { status: 302, headers: { location: 'https://93.184.215.14/file' } });
        return new Response('no', { status: 404 });
      }) as any,
    });
    const live = { site: 'https://acme.atlassian.net/wiki', email: 'a@b.co', token: 'secret-token-123', spaceKey: 'LIV' };
    const s = await run({ live, projectKey: project.projectKey, dryRun: false });
    expect(s.errors ?? []).toEqual([]);
    expect(s.report).toMatchObject({ pages: 4, created: 4, restricted: 1, pictures: 1 });
    const home = await byTitle('Live home'), folder = await byTitle('A folder'), inside = await byTitle('In a folder');
    expect(home.projectId).toBe(project.id);
    expect(folder.parentId).toBe(home.id);
    expect(inside.parentId).toBe(folder.id);
    expect(home.body).toContain(`/rest/api/2/pages/${home.id}/images/`);
    expect((await byTitle('Under a whiteboard')).parentId).toBeNull();
    for (const x of seen) expect(x.auth !== null).toBe(new URL(x.url).hostname === 'acme.atlassian.net');
    // nothing about the token is stored
    const sessions = await db.select().from(schema.migrationSessions);
    expect(JSON.stringify(sessions)).not.toContain('secret-token-123');

    const again = await run({ live, projectKey: project.projectKey, dryRun: false });
    expect(again.report).toMatchObject({ created: 0, unchanged: 4, pictures: 0 });
  });

  test('only Confluence Cloud addresses are contacted', async () => {
    for (const site of ['http://acme.atlassian.net', 'https://169.254.169.254', 'https://atlassian.net.evil.io', 'https://localhost:5432']) {
      const r = await call('admin', 'POST', `${BASE}/run`, { live: { site, email: 'a@b.co', token: 'secret-token-123', spaceKey: 'X' }, dryRun: true });
      expect(r.status, site).toBe(400);
    }
  });
});
