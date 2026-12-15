/**
 * Per-person Git tokens. An administrator registers an OAuth app at the provider (GitHub, GitLab, Gitea, Bitbucket Cloud);
 * people connect their own account from the profile, or paste a personal access token. "Create branch" then acts as the person
 * (the branch is theirs in the provider's audit log) and falls back to the project token when they have none.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { and, eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { decryptSecret, encryptSecret, getEncryptionKey } from '../auth/secrets';
import { call, webBase, type RepoRef } from './providers';
import type { Provider } from './parse';

export const OAUTH_PROVIDERS = ['github', 'gitlab', 'gitea', 'bitbucket'] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];
export const isOAuthProvider = (p: string): p is OAuthProvider => (OAUTH_PROVIDERS as readonly string[]).includes(p);

interface Endpoints { authorize: string; token: string; scope: string; basicAuth: boolean }

export function endpoints(provider: OAuthProvider, baseUrl: string): Endpoints {
  const base = webBase({ provider, baseUrl: baseUrl || null } as RepoRef);
  switch (provider) {
    case 'github': return { authorize: `${base}/login/oauth/authorize`, token: `${base}/login/oauth/access_token`, scope: 'repo', basicAuth: false };
    case 'gitlab': return { authorize: `${base}/oauth/authorize`, token: `${base}/oauth/token`, scope: 'api', basicAuth: false };
    case 'gitea': return { authorize: `${base}/login/oauth/authorize`, token: `${base}/login/oauth/access_token`, scope: '', basicAuth: false };
    case 'bitbucket': return { authorize: 'https://bitbucket.org/site/oauth2/authorize', token: 'https://bitbucket.org/site/oauth2/access_token', scope: '', basicAuth: true };
  }
}

/* ------------------------------- state ------------------------------- */

const STATE_TTL_MS = 10 * 60_000;
const mac = (body: string) => createHmac('sha256', getEncryptionKey()).update(`scm-oauth.${body}`).digest('base64url');

/** Signed, short-lived and bound to the person who started the flow. */
export function signState(userId: number, provider: OAuthProvider, baseUrl: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: userId, p: provider, b: baseUrl, e: now + STATE_TTL_MS, n: randomBytes(8).toString('hex') })).toString('base64url');
  return `${body}.${mac(body)}`;
}

export function verifyState(state: string, userId: number, now = Date.now()): { provider: OAuthProvider; baseUrl: string } | null {
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  const want = Buffer.from(mac(body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const d = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (d.u !== userId || d.e < now || !isOAuthProvider(d.p)) return null;
    return { provider: d.p, baseUrl: String(d.b ?? '') };
  } catch { return null; }
}

/* ------------------------------ apps & tokens ------------------------------ */

export const normBase = (b: string | null | undefined) => (b ?? '').trim().replace(/\/+$/, '');

export async function findApp(provider: OAuthProvider, baseUrl: string) {
  const [app] = await db.select().from(schema.scmOauthApps).where(and(eq(schema.scmOauthApps.provider, provider), eq(schema.scmOauthApps.baseUrl, baseUrl))).limit(1);
  return app ?? null;
}

export async function authorizeUrl(userId: number, provider: OAuthProvider, baseUrl: string, redirectUri: string): Promise<string | null> {
  const app = await findApp(provider, baseUrl);
  if (!app) return null;
  const ep = endpoints(provider, baseUrl);
  const q = new URLSearchParams({ client_id: app.clientId, redirect_uri: redirectUri, response_type: 'code', state: signState(userId, provider, baseUrl) });
  if (ep.scope) q.set('scope', ep.scope);
  return `${ep.authorize}?${q}`;
}

async function tokenRequest(provider: OAuthProvider, baseUrl: string, app: { clientId: string; clientSecretEnc: string }, params: Record<string, string>) {
  const ep = endpoints(provider, baseUrl);
  const secret = decryptSecret(app.clientSecretEnc);
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  const body = new URLSearchParams(params);
  if (ep.basicAuth) headers.Authorization = `Basic ${Buffer.from(`${app.clientId}:${secret}`).toString('base64')}`;
  else { body.set('client_id', app.clientId); body.set('client_secret', secret); }
  const j = await call(ep.token, { method: 'POST', headers, body: body.toString() });
  if (!j?.access_token) throw new Error(j?.error_description || j?.error || 'The provider did not return a token');
  return { token: String(j.access_token), refresh: j.refresh_token ? String(j.refresh_token) : null, expiresAt: typeof j.expires_in === 'number' ? new Date(Date.now() + j.expires_in * 1000) : null };
}

export async function accountName(provider: OAuthProvider, baseUrl: string, token: string): Promise<string | null> {
  try {
    const b = webBase({ provider, baseUrl: baseUrl || null } as RepoRef);
    const h = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    if (provider === 'github') return (await call(`${baseUrl ? `${b}/api/v3` : 'https://api.github.com'}/user`, { headers: h }))?.login ?? null;
    if (provider === 'gitlab') return (await call(`${b}/api/v4/user`, { headers: h }))?.username ?? null;
    if (provider === 'gitea') return (await call(`${b}/api/v1/user`, { headers: h }))?.login ?? null;
    return (await call('https://api.bitbucket.org/2.0/user', { headers: h }))?.username ?? null;
  } catch { return null; }
}

export async function saveToken(userId: number, provider: OAuthProvider, baseUrl: string, v: { token: string; refresh?: string | null; expiresAt?: Date | null; kind: 'oauth' | 'pat'; account?: string | null }) {
  const row = { userId, provider, baseUrl, kind: v.kind, tokenEnc: encryptSecret(v.token), refreshEnc: v.refresh ? encryptSecret(v.refresh) : null, expiresAt: v.expiresAt ?? null, accountName: v.account ?? null };
  await db.insert(schema.userScmTokens).values(row).onConflictDoUpdate({ target: [schema.userScmTokens.userId, schema.userScmTokens.provider, schema.userScmTokens.baseUrl], set: { ...row, createdAt: new Date() } });
}

/** Finishes the flow after the provider redirected back with `code`. */
export async function completeOAuth(userId: number, provider: OAuthProvider, baseUrl: string, code: string, redirectUri: string): Promise<void> {
  const app = await findApp(provider, baseUrl);
  if (!app) throw new Error('This provider is not set up for sign-in');
  const t = await tokenRequest(provider, baseUrl, app, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  await saveToken(userId, provider, baseUrl, { ...t, kind: 'oauth', account: await accountName(provider, baseUrl, t.token) });
}

/** The token to act with: the person's own (refreshed when it expired), else null so the caller falls back to the project token. */
export async function userTokenFor(userId: number, repo: { provider: string; baseUrl: string | null }): Promise<{ token: string; bearer: boolean } | null> {
  const baseUrl = normBase(repo.baseUrl);
  const [row] = await db.select().from(schema.userScmTokens).where(and(eq(schema.userScmTokens.userId, userId), eq(schema.userScmTokens.provider, repo.provider), eq(schema.userScmTokens.baseUrl, baseUrl))).limit(1);
  if (!row) return null;
  try {
    if (row.kind === 'oauth' && isOAuthProvider(repo.provider) && row.expiresAt && row.expiresAt.getTime() < Date.now() + 30_000) {
      const app = await findApp(repo.provider, baseUrl);
      if (!app || !row.refreshEnc) return null;
      const t = await tokenRequest(repo.provider, baseUrl, app, { grant_type: 'refresh_token', refresh_token: decryptSecret(row.refreshEnc) });
      await saveToken(userId, repo.provider, baseUrl, { token: t.token, refresh: t.refresh ?? decryptSecret(row.refreshEnc), expiresAt: t.expiresAt, kind: 'oauth', account: row.accountName });
      return { token: t.token, bearer: true };
    }
    return { token: decryptSecret(row.tokenEnc), bearer: row.kind === 'oauth' };
  } catch { return null; }
}

export type { Provider };
