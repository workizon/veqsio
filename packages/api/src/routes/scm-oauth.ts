import { Hono } from 'hono';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { requireAuth, type AppContext } from '../auth/middleware';
import { requireGlobalPermission } from '../rbac/middleware';
import { encryptSecret } from '../auth/secrets';
import { assertPublicUrl } from '../plugins/ssrf';
import { PROVIDERS } from '../scm/parse';
import { authorizeUrl, completeOAuth, findApp, isOAuthProvider, normBase, OAUTH_PROVIDERS, saveToken, verifyState, accountName } from '../scm/oauth';

/**
 * Per-person Git accounts. Admin: register OAuth apps. Person: connect (OAuth) or paste a token, list, disconnect.
 * Covered by the `git` feature switch (see features/index.ts).
 */
const app = new Hono<AppContext>();

const redirectUri = (c: any) => `${(process.env.PUBLIC_URL || process.env.BASE_URL || new URL(c.req.url).origin).replace(/\/+$/, '')}/rest/api/2/scm-oauth/callback`;

const baseField = z.string().trim().max(300).optional().transform((v) => normBase(v));
const appBody = z.object({ provider: z.enum(OAUTH_PROVIDERS), baseUrl: baseField, clientId: z.string().trim().min(1).max(300), clientSecret: z.string().min(1).max(500) }).strict();
const tokenBody = z.object({ provider: z.enum(PROVIDERS as unknown as [string, ...string[]]), baseUrl: baseField, token: z.string().trim().min(8).max(2000) }).strict();

async function checkBase(provider: string, baseUrl: string): Promise<string | null> {
  const selfHosted = provider === 'gitea' || provider === 'bitbucket_server';
  if (!baseUrl) return selfHosted ? 'The server URL is required for this provider' : null;
  if (provider === 'bitbucket') return 'Bitbucket Cloud has no server URL';
  if (!/^https:\/\//i.test(baseUrl) && !/^http:\/\//i.test(baseUrl)) return 'The server URL must start with https://';
  try { await assertPublicUrl(baseUrl); } catch (e) { return (e as Error).message || 'The server URL is not allowed'; }
  return null;
}

/* ------------------------------- admin ------------------------------- */

const admin = [requireAuth, requireGlobalPermission('SYSTEM_ADMIN')] as const;

app.get('/rest/api/2/admin/scm-oauth-apps', ...admin, async (c) => {
  const rows = await db.select().from(schema.scmOauthApps);
  return c.json({ redirectUri: redirectUri(c), apps: rows.map((r) => ({ id: r.id, provider: r.provider, baseUrl: r.baseUrl, clientId: r.clientId, hasSecret: true })) });
});

app.put('/rest/api/2/admin/scm-oauth-apps', ...admin, async (c) => {
  const p = appBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ errorMessages: p.error.issues.map((i) => i.message) }, 400);
  const bad = await checkBase(p.data.provider, p.data.baseUrl);
  if (bad) return c.json({ errorMessages: [bad] }, 400);
  const row = { provider: p.data.provider, baseUrl: p.data.baseUrl, clientId: p.data.clientId, clientSecretEnc: encryptSecret(p.data.clientSecret), createdBy: c.get('user')!.id };
  await db.insert(schema.scmOauthApps).values(row).onConflictDoUpdate({ target: [schema.scmOauthApps.provider, schema.scmOauthApps.baseUrl], set: { clientId: row.clientId, clientSecretEnc: row.clientSecretEnc } });
  return c.json({ redirectUri: redirectUri(c) });
});

app.delete('/rest/api/2/admin/scm-oauth-apps/:id', ...admin, async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ errorMessages: ['Not found'] }, 404);
  await db.delete(schema.scmOauthApps).where(eq(schema.scmOauthApps.id, id));
  return c.json({});
});

/* ------------------------------- people ------------------------------- */

app.get('/rest/api/2/user/scm-accounts', requireAuth, async (c) => {
  const me = c.get('user')!.id;
  const [tokens, apps] = await Promise.all([
    db.select().from(schema.userScmTokens).where(eq(schema.userScmTokens.userId, me)),
    db.select({ provider: schema.scmOauthApps.provider, baseUrl: schema.scmOauthApps.baseUrl }).from(schema.scmOauthApps),
  ]);
  return c.json({
    accounts: tokens.map((t) => ({ id: t.id, provider: t.provider, baseUrl: t.baseUrl, kind: t.kind, account: t.accountName, createdAt: t.createdAt })),
    oauthApps: apps, // which providers can be connected with one click
  });
});

app.post('/rest/api/2/user/scm-accounts/token', requireAuth, async (c) => {
  const p = tokenBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ errorMessages: p.error.issues.map((i) => i.message) }, 400);
  const bad = await checkBase(p.data.provider, p.data.baseUrl);
  if (bad) return c.json({ errorMessages: [bad] }, 400);
  // bitbucket_server tokens are kept under the same table; the provider column is a plain varchar
  await saveToken(c.get('user')!.id, p.data.provider as any, p.data.baseUrl, { token: p.data.token, kind: 'pat', account: await accountName(p.data.provider as any, p.data.baseUrl, p.data.token) });
  return c.json({}, 201);
});

app.delete('/rest/api/2/user/scm-accounts/:id', requireAuth, async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ errorMessages: ['Not found'] }, 404);
  await db.delete(schema.userScmTokens).where(and(eq(schema.userScmTokens.id, id), eq(schema.userScmTokens.userId, c.get('user')!.id)));
  return c.json({});
});

/** Returns the provider's sign-in address; the web app navigates there. */
app.post('/rest/api/2/user/scm-accounts/oauth/start', requireAuth, async (c) => {
  const body = z.object({ provider: z.enum(OAUTH_PROVIDERS), baseUrl: baseField }).strict().safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ errorMessages: body.error.issues.map((i) => i.message) }, 400);
  const url = await authorizeUrl(c.get('user')!.id, body.data.provider, body.data.baseUrl, redirectUri(c));
  if (!url) return c.json({ errorMessages: ['An administrator has not set up sign-in for this provider yet'] }, 404);
  return c.json({ url });
});

/** The provider sends the browser back here. Needs the same session that started the flow. */
app.get('/rest/api/2/scm-oauth/callback', requireAuth, async (c) => {
  const me = c.get('user')!.id;
  const back = (status: string) => c.redirect(`/profile?git=${status}`);
  const code = c.req.query('code'), state = c.req.query('state');
  if (c.req.query('error') || !code || !state) return back('denied');
  const st = verifyState(state, me);
  if (!st) return back('expired');
  try { await completeOAuth(me, st.provider, st.baseUrl, code, redirectUri(c)); } catch { return back('failed'); }
  return back('connected');
});

export { isOAuthProvider, findApp };
export default app;
