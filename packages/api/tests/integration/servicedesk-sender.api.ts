import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq, desc } from 'drizzle-orm';
import app from '../../src/app';
import { processEmailQueue, setMailTransportForTests } from '../../src/services/email';

/**
 * Own sender of a desk (From address, own SMTP server), aliases that route mail to request types, and the test mail.
 * A desk without any of this keeps using the instance SMTP and its From address (the default).
 */
describe('Service desk sender and mailbox aliases', () => {
  let seeded: any;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let admin: string, alice: string;
  const desks: Record<string, { id: number; rt: number; rtVpn: number; secret: string }> = {};
  let seq = 0;
  const SD = '/rest/servicedeskapi/servicedesk';

  const call = (cookie: string, method: string, url: string, body?: unknown) =>
    app.request(url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const login = async (username: string) =>
    (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
  const inbound = (slug: string, payload: Record<string, unknown>) =>
    app.request(`/rest/servicedeskapi/inbound-email/${slug}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Veqsio-Inbound-Secret': desks[slug].secret },
      body: JSON.stringify({ messageId: `<m${++seq}@mail.test>`, subject: 'Hello', text: 'body', from: 'alice@example.com', ...payload }),
    });

  beforeAll(async () => {
    process.env.SMTP_HOST = 'smtp.instance.test';
    process.env.SMTP_PORT = '2525';
    process.env.SMTP_FROM = 'Instance <instance@example.test>';
    process.env.WEB_URL = 'https://help.example.test';
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash, email: 'admin@example.test' }).where(eq(schema.users.id, seeded.user.id));
    const [aliceRow] = await db.insert(schema.users).values({ username: 'alice', email: 'alice@example.com', displayName: 'Alice', passwordHash: hash }).returning();
    admin = await login('admin');
    alice = await login('alice');
    await db.insert(schema.projects).values({ projectKey: 'PLN', name: 'Plain', leadId: seeded.user.id });
    for (const [slug, key] of [['it-desk', 'TEST'], ['plain-desk', 'PLN']] as const) {
      let res = await call(admin, 'POST', SD, { projectKey: key, name: slug === 'it-desk' ? 'IT Help' : 'Plain', slug });
      expect(res.status).toBe(201);
      const id = (await res.json()).id;
      const rts: number[] = [];
      for (const name of ['General', 'VPN access']) {
        res = await call(admin, 'POST', `${SD}/${id}/requesttype`, { name, issueTypeId: seeded.issueType.id, fields: [] });
        expect(res.status).toBe(201);
        rts.push((await res.json()).id);
      }
      await call(admin, 'PUT', `${SD}/${id}`, { publicSignup: true });
      await call(admin, 'POST', `${SD}/${id}/customer`, { userId: aliceRow.id });
      res = await call(admin, 'PUT', `${SD}/${id}/email-channel`, { enabled: true, defaultRequestTypeId: rts[0] });
      expect(res.status).toBe(201);
      desks[slug] = { id, rt: rts[0], rtVpn: rts[1], secret: (await res.json()).secret };
    }
  }, 60000);
  afterAll(async () => {
    setMailTransportForTests(null);
    await resetTestDb(testSql);
    await testSql.end();
  }, 60000);

  test('the default is unchanged: no own sender, the view says "instance"', async () => {
    const view = await (await call(admin, 'GET', `${SD}/${desks['plain-desk'].id}/email-channel`)).json();
    expect(view.senderMode).toBe('instance');
    expect(view.smtp.passwordSet).toBe(false);
    expect(view.routes).toEqual([]);
  });

  test('own From address and own SMTP server are saved; the password is never returned', async () => {
    const res = await call(admin, 'PUT', `${SD}/${desks['it-desk'].id}/email-channel`, {
      fromAddress: 'it@corp.test', fromName: 'IT Help', smtp: { host: 'smtp.corp.test', port: 587, user: 'it@corp.test', password: 'secret-pw' },
    });
    expect(res.status).toBe(200);
    const view = await res.json();
    expect(view.senderMode).toBe('own-smtp');
    expect(view.fromAddress).toBe('it@corp.test');
    expect(view.smtp).toMatchObject({ host: 'smtp.corp.test', port: 587, user: 'it@corp.test', passwordSet: true });
    expect(JSON.stringify(view)).not.toContain('secret-pw');
    const [row] = await db.select().from(schema.sdEmailChannels).where(eq(schema.sdEmailChannels.serviceDeskId, desks['it-desk'].id));
    expect(row.smtpPasswordEncrypted).toBeTruthy();
    expect(row.smtpPasswordEncrypted).not.toContain('secret-pw');
  });

  test('validation: blocked host, an own server without any From address', async () => {
    let res = await call(admin, 'PUT', `${SD}/${desks['plain-desk'].id}/email-channel`, { smtp: { host: '169.254.169.254' }, fromAddress: 'x@corp.test' });
    expect(res.status).toBe(400);
    res = await call(admin, 'PUT', `${SD}/${desks['plain-desk'].id}/email-channel`, { smtp: { host: 'smtp.corp.test', user: 'login' } });
    expect(res.status).toBe(400);
    expect((await call(alice, 'PUT', `${SD}/${desks['it-desk'].id}/email-channel`, { fromAddress: 'a@b.test' })).status).toBe(404);
  });

  test('mail of the desk leaves through its own sender; other desks keep the instance sender', async () => {
    const sendFor = async (slug: string) => {
      const created = await (await inbound(slug, { subject: `Printer ${slug}` })).json();
      expect(created.status).toBe('created');
      await db.delete(schema.emailQueue);
      const res = await call(admin, 'POST', `/rest/api/2/issue/${created.key}/comment`, { body: 'Please restart it' });
      expect(res.status).toBe(201);
      const [q] = await db.select().from(schema.emailQueue).orderBy(desc(schema.emailQueue.id)).limit(1);
      expect(q?.toAddress).toBe('alice@example.com');
      return q;
    };
    const itMail = await sendFor('it-desk');
    expect(itMail.serviceDeskId).toBe(desks['it-desk'].id);
    const plainMail = await sendFor('plain-desk');
    expect(plainMail.serviceDeskId).toBe(desks['plain-desk'].id);
    // send the plain one first (the queue holds only the last mail of each desk here), then the IT one
    const sent: any[] = [];
    setMailTransportForTests({ sendMail: async (o: any) => { sent.push(o); return {} as any } });
    await processEmailQueue(50);
    setMailTransportForTests(null);
    expect(sent).toHaveLength(1);
    expect(sent[0].from).toBe('Instance <instance@example.test>');
    await db.insert(schema.emailQueue).values({ toAddress: itMail.toAddress, subject: itMail.subject, htmlBody: itMail.htmlBody, textBody: itMail.textBody, status: 'pending', retryCount: 0, headers: itMail.headers, serviceDeskId: desks['it-desk'].id });
    setMailTransportForTests({ sendMail: async (o: any) => { sent.push(o); return {} as any } });
    await processEmailQueue(50);
    expect(sent).toHaveLength(2);
    expect(sent[1].from).toBe('"IT Help" <it@corp.test>');
    expect((sent[1].headers['Message-ID'] as string)).toContain('@corp.test>'); // the Message-ID domain follows the desk address
  });

  test('aliases route inbound mail to a request type; unknown recipients get the default', async () => {
    const d = desks['it-desk'];
    let res = await call(admin, 'PUT', `${SD}/${d.id}/email-channel`, { routes: [{ address: 'VPN@corp.test', requestTypeId: d.rtVpn }] });
    expect(res.status).toBe(200);
    expect((await res.json()).routes).toEqual([{ address: 'vpn@corp.test', requestTypeId: d.rtVpn }]);
    const typeOf = async (key: string) => {
      const [iss] = await db.select().from(schema.issues).where(eq(schema.issues.issueKey, key));
      return (await db.select().from(schema.serviceRequests).where(eq(schema.serviceRequests.issueId, iss.id)))[0].requestTypeId;
    };
    const vpn = await (await inbound('it-desk', { subject: 'Need VPN', headers: { to: 'IT <it@corp.test>, vpn@corp.test' } })).json();
    expect(await typeOf(vpn.key)).toBe(d.rtVpn);
    const general = await (await inbound('it-desk', { subject: 'Other thing', headers: { to: 'it@corp.test' } })).json();
    expect(await typeOf(general.key)).toBe(d.rt);
    const noHeader = await (await inbound('it-desk', { subject: 'No recipient header' })).json();
    expect(await typeOf(noHeader.key)).toBe(d.rt);
  });

  test('route validation: foreign request type, duplicate address; the list is replaced as a whole', async () => {
    const d = desks['it-desk'], other = desks['plain-desk'];
    expect((await call(admin, 'PUT', `${SD}/${d.id}/email-channel`, { routes: [{ address: 'a@corp.test', requestTypeId: other.rt }] })).status).toBe(400);
    expect((await call(admin, 'PUT', `${SD}/${d.id}/email-channel`, { routes: [{ address: 'a@corp.test', requestTypeId: d.rt }, { address: 'A@corp.test', requestTypeId: d.rtVpn }] })).status).toBe(400);
    const res = await call(admin, 'PUT', `${SD}/${d.id}/email-channel`, { routes: [] });
    expect((await res.json()).routes).toEqual([]);
  });

  test('test mail goes through the desk sender to the administrator', async () => {
    const sent: any[] = [];
    setMailTransportForTests({ sendMail: async (o: any) => { sent.push(o); return {} as any } });
    let res = await call(admin, 'POST', `${SD}/${desks['it-desk'].id}/email-channel/test-send`, {});
    expect(await res.json()).toEqual({ ok: true });
    expect(sent[0]).toMatchObject({ from: '"IT Help" <it@corp.test>', to: 'admin@example.test' });
    res = await call(admin, 'POST', `${SD}/${desks['plain-desk'].id}/email-channel/test-send`, {});
    expect((await res.json()).ok).toBe(true);
    expect(sent[1].from).toBe('Instance <instance@example.test>');
    setMailTransportForTests({ sendMail: async () => { throw new Error('535 Authentication failed') } });
    res = await call(admin, 'POST', `${SD}/${desks['it-desk'].id}/email-channel/test-send`, {});
    expect(await res.json()).toEqual({ ok: false, error: '535 Authentication failed' });
    expect((await call(alice, 'POST', `${SD}/${desks['it-desk'].id}/email-channel/test-send`, {})).status).toBe(404);
  });

  test('removing the own sender returns the desk to the instance sender', async () => {
    const res = await call(admin, 'PUT', `${SD}/${desks['it-desk'].id}/email-channel`, { fromAddress: null, fromName: null, smtp: { host: null, password: null, user: null } });
    const view = await res.json();
    expect(view.senderMode).toBe('instance');
    expect(view.smtp.passwordSet).toBe(false);
  });
});
