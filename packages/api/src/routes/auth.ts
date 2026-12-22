import { Hono } from 'hono';
import { sessionMiddleware, requireAuth } from '../auth/middleware';
import { login, startSession } from '../auth/service';
import { mfaStatus, beginSetup, confirmSetup, regenerateRecoveryCodes, disableOwn, adminReset, completeChallenge, challengeUserId } from '../auth/mfa';
import { requireGlobalPermission } from '../rbac/middleware';
import { hasGlobalPermission } from '../rbac/service';
import { recordAudit } from '../audit/log';
import { db } from '../db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import { requestPasswordReset, confirmPasswordReset } from '../auth/password-reset';
import { verifyPassword } from '../auth/password';
import { getClientIP } from '../middleware/rate-limit';
import { loginRetryAfter, recordLoginFailure, clearLoginFailures } from '../auth/login-throttle';
import { setCookie, deleteCookie, getCookie } from 'hono/cookie';
import { deleteSession } from '../auth/session';
import type { AppContext } from '../auth/middleware';
import { secureCookies } from '../lib/cookie-security';

const app = new Hono<AppContext>();

app.post('/rest/auth/1/session', async (c) => {
  const body = await c.req.json().catch(() => null);
  // Credentials must be non-empty strings: anything else is a client error (never a database error)
  if (!body || typeof body.username !== 'string' || typeof body.password !== 'string' || !body.username || !body.password) {
    return c.json({ errorMessages: ['username and password are required'] }, 400);
  }
  if (body.username.length > 255 || body.password.length > 1024) {
    return c.json({ errorMessages: ['Login failed'] }, 401);
  }
  const ip = getClientIP(c);
  const retryAfter = await loginRetryAfter(ip, body.username);
  if (retryAfter > 0) {
    c.header('Retry-After', String(retryAfter));
    return c.json({ errorMessages: [`Too many failed login attempts. Try again in ${retryAfter} seconds.`] }, 429);
  }
  const result = await login(body.username, body.password);
  if (!result) {
    await recordLoginFailure(ip, body.username);
    return c.json({ errorMessages: ['Login failed'] }, 401);
  }
  if ('mfaRequired' in result) {
    // password accepted; the session starts only after the second step. The failure counter stays until then.
    return c.json({ mfaRequired: true, mfaToken: result.mfaToken });
  }
  await clearLoginFailures(ip, body.username);
  return sessionResponse(c, result.sessionId);
});

function sessionResponse(c: any, sessionId: string) {
  setCookie(c, 'session', sessionId, {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: 'Lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  });
  return c.json({
    session: { name: 'session', value: sessionId },
    loginInfo: {
      failedLoginCount: 0,
      loginCount: 1,
    },
  });
}

// Second step of sign-in: the code from the authenticator app (or a recovery code) for a pending sign-in.
app.post('/rest/auth/1/session/mfa', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.mfaToken !== 'string' || typeof body.code !== 'string' || !body.code || body.code.length > 32) {
    return c.json({ errorMessages: ['mfaToken and code are required'] }, 400);
  }
  const ip = getClientIP(c);
  const userId = await challengeUserId(body.mfaToken);
  const [u] = userId ? await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1) : [];
  const retryAfter = u ? await loginRetryAfter(ip, u.username) : 0;
  if (retryAfter > 0) {
    c.header('Retry-After', String(retryAfter));
    return c.json({ errorMessages: [`Too many failed login attempts. Try again in ${retryAfter} seconds.`] }, 429);
  }
  const done = await completeChallenge(body.mfaToken, body.code);
  if (!done || !u || u.active === false) {
    if (u) await recordLoginFailure(ip, u.username);
    return c.json({ errorMessages: ['The code is not valid, or the sign-in has expired. Start again.'] }, 401);
  }
  await clearLoginFailures(ip, u.username);
  if (done.method === 'recovery') void recordAudit({ actorId: u.id, actorName: u.username, action: 'mfa.recovery_code_used', targetType: 'user', target: u.username, ip });
  const result = await startSession(u);
  return sessionResponse(c, result.sessionId);
});

// Own two-step sign-in settings (profile page).
app.get('/rest/auth/1/mfa', sessionMiddleware, requireAuth, async (c) => {
  const u = c.get('user')!;
  return c.json({ ...await mfaStatus(u.id), hasPassword: !!u.passwordHash });
});

app.post('/rest/auth/1/mfa/setup', sessionMiddleware, requireAuth, async (c) => {
  const u = c.get('user')!;
  const r = await beginSetup(u);
  if (!r) return c.json({ errorMessages: ['Two-step sign-in is already on'] }, 409);
  return c.json(r);
});

app.post('/rest/auth/1/mfa/enable', sessionMiddleware, requireAuth, async (c) => {
  const u = c.get('user')!;
  const body = await c.req.json().catch(() => ({}));
  if (u.passwordHash && (typeof body?.password !== 'string' || !(await verifyPassword(body.password, u.passwordHash)))) {
    return c.json({ errorMessages: ['The password or the code is not valid'] }, 400);
  }
  const codes = typeof body?.code === 'string' ? await confirmSetup(u.id, body.code) : null;
  if (!codes) return c.json({ errorMessages: ['The password or the code is not valid'] }, 400);
  void recordAudit({ actorId: u.id, actorName: u.username, action: 'mfa.enabled', targetType: 'user', target: u.username, ip: getClientIP(c) });
  return c.json({ recoveryCodes: codes });
});

app.post('/rest/auth/1/mfa/recovery-codes', sessionMiddleware, requireAuth, async (c) => {
  const u = c.get('user')!;
  const body = await c.req.json().catch(() => ({}));
  if (u.passwordHash && (typeof body?.password !== 'string' || !(await verifyPassword(body.password, u.passwordHash)))) {
    return c.json({ errorMessages: ['The password or the code is not valid'] }, 400);
  }
  const codes = typeof body?.code === 'string' ? await regenerateRecoveryCodes(u.id, body.code) : null;
  if (!codes) return c.json({ errorMessages: ['The password or the code is not valid'] }, 400);
  void recordAudit({ actorId: u.id, actorName: u.username, action: 'mfa.recovery_codes_regenerated', targetType: 'user', target: u.username, ip: getClientIP(c) });
  return c.json({ recoveryCodes: codes });
});

app.post('/rest/auth/1/mfa/disable', sessionMiddleware, requireAuth, async (c) => {
  const u = c.get('user')!;
  const body = await c.req.json().catch(() => ({}));
  const ok = typeof body?.code === 'string' && typeof (body?.password ?? '') === 'string' && await disableOwn(u, body.password ?? '', body.code);
  if (!ok) return c.json({ errorMessages: ['The password or the code is not valid'] }, 400);
  void recordAudit({ actorId: u.id, actorName: u.username, action: 'mfa.disabled', targetType: 'user', target: u.username, ip: getClientIP(c) });
  return c.json({});
});

// Administrator: someone lost the device and the recovery codes.
app.delete('/rest/auth/1/mfa/users/:id', sessionMiddleware, requireAuth, requireGlobalPermission('ADMINISTER'), async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ errorMessages: ['Invalid user'] }, 400);
  const [target] = await db.select({ username: schema.users.username }).from(schema.users).where(eq(schema.users.id, id)).limit(1);
  const caller = c.get('user')!;
  // Resetting a system administrator's second factor is a system administrator's job, and nobody resets their own here (use Profile).
  if (target && id === caller.id) return c.json({ errorMessages: ['Turn off two-step sign-in from your profile instead'] }, 400);
  if (target && (await hasGlobalPermission(id, 'SYSTEM_ADMIN')) && !(await hasGlobalPermission(caller.id, 'SYSTEM_ADMIN'))) return c.json({ errorMessages: ['Only a system administrator can reset this account'] }, 403);
  if (!target || !(await adminReset(id))) return c.json({ errorMessages: ['No two-step sign-in set up for this user'] }, 404);
  const a = c.get('user')!;
  void recordAudit({ actorId: a.id, actorName: a.username, action: 'mfa.reset_by_admin', targetType: 'user', target: target.username, ip: getClientIP(c) });
  return c.json({});
});

app.delete('/rest/auth/1/session', sessionMiddleware, requireAuth, async (c) => {
  // end the session on the server, not only in the browser: a copied cookie must stop working at sign-out
  const sid = getCookie(c, 'session');
  if (sid) await deleteSession(sid).catch(() => {});
  deleteCookie(c, 'session');
  return c.json({});
});

function clientIp(c: any): string {
  return getClientIP(c);
}

// Request a password reset email. Always returns the same response to avoid user enumeration.
app.post('/rest/auth/1/password-reset/request', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = typeof body?.email === 'string' ? body.email : '';
  const ip = clientIp(c);
  // Process in the background so response timing does not reveal whether the account exists.
  void requestPasswordReset(email, ip).catch((err) => console.error('[password-reset] request failed', err));
  return c.json({ message: 'If an account with that email exists, a password reset link has been sent.' });
});

// Confirm a password reset with the emailed token and a new password.
app.post('/rest/auth/1/password-reset/confirm', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const result = await confirmPasswordReset(body?.token, body?.password, clientIp(c));
  if (!result.ok) {
    return c.json({ errorMessages: [result.message] }, result.status);
  }
  deleteCookie(c, 'session');
  return c.json({ message: 'Password has been reset. Please sign in with your new password.' });
});

export default app;
