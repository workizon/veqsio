/**
 * Two-step sign-in (TOTP) for local accounts: enrolment, the second step of login, recovery codes, reset.
 * Core feature, available to everyone. Secrets are encrypted at rest with SECRETS_ENCRYPTION_KEY.
 */
import { randomBytes } from 'crypto';
import { and, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { getRedisClient } from '../services/redis-client';
import { decryptSecret, encryptSecret } from './secrets';
import { generateRecoveryCodes, generateSecret, hashRecoveryCode, otpauthUri, verifyTotp } from './totp';
import { verifyPassword } from './password';
import { deleteAllUserSessions } from './session';
import { publicBranding } from '../branding/store';

const redis = getRedisClient();
const PENDING_PREFIX = 'veqsio:mfa-pending:';
const PENDING_TTL = 5 * 60;
const MAX_TRIES = 5;
const FAIL_PREFIX = 'veqsio:mfa-fail:';
const TRIES_PREFIX = 'veqsio:mfa-tries:';
const MAX_USER_FAILS = 15, FAIL_WINDOW = 900;

/** Counts one second-factor attempt for the user BEFORE it is checked (atomic, so parallel guesses cannot slip past); cleared on success. */
async function takeAttempt(userId: number): Promise<boolean> {
  const k = `${FAIL_PREFIX}${userId}`;
  const n = await redis.incr(k);
  if (n === 1) await redis.expire(k, FAIL_WINDOW);
  return n <= MAX_USER_FAILS;
}

export interface MfaStatus { enabled: boolean; recoveryCodesLeft: number; enabledAt: string | null }

export async function mfaStatus(userId: number): Promise<MfaStatus> {
  const [row] = await db.select().from(schema.userMfa).where(eq(schema.userMfa.userId, userId)).limit(1);
  if (!row?.enabledAt) return { enabled: false, recoveryCodesLeft: 0, enabledAt: null };
  return { enabled: true, recoveryCodesLeft: row.recoveryHashes.length, enabledAt: row.enabledAt.toISOString() };
}

export async function isMfaEnabled(userId: number): Promise<boolean> {
  const [row] = await db.select({ e: schema.userMfa.enabledAt }).from(schema.userMfa).where(eq(schema.userMfa.userId, userId)).limit(1);
  return !!row?.e;
}

/** Starts enrolment: a fresh secret (replacing an unconfirmed one). Refused while two-step sign-in is already on. */
export async function beginSetup(user: { id: number; email: string; username: string }): Promise<{ secret: string; otpauthUri: string } | null> {
  if (await isMfaEnabled(user.id)) return null;
  const secret = generateSecret();
  const secretEnc = encryptSecret(secret);
  await db.insert(schema.userMfa).values({ userId: user.id, secretEnc, recoveryHashes: [] })
    .onConflictDoUpdate({ target: schema.userMfa.userId, set: { secretEnc, enabledAt: null, lastStep: null, recoveryHashes: [] } });
  const { siteName } = await publicBranding();
  return { secret, otpauthUri: otpauthUri(secret, user.email || user.username, siteName || 'Veqsio') };
}

/** Accepts a code from the authenticator app, turns two-step sign-in on and returns the recovery codes (shown once). */
export async function confirmSetup(userId: number, code: string): Promise<string[] | null> {
  const [row] = await db.select().from(schema.userMfa).where(eq(schema.userMfa.userId, userId)).limit(1);
  if (!row || row.enabledAt) return null;
  if (!(await takeAttempt(userId))) return null;
  const step = verifyTotp(decryptSecret(row.secretEnc), code);
  if (step === null) return null;
  await redis.del(`${FAIL_PREFIX}${userId}`);
  const codes = generateRecoveryCodes();
  await db.update(schema.userMfa)
    .set({ enabledAt: new Date(), lastStep: step, recoveryHashes: codes.map(hashRecoveryCode) })
    .where(and(eq(schema.userMfa.userId, userId), isNull(schema.userMfa.enabledAt)));
  return codes;
}

/** A TOTP code (each time step works once) or an unused recovery code (consumed). */
export async function verifySecondFactor(userId: number, input: string): Promise<'totp' | 'recovery' | null> {
  const [row] = await db.select().from(schema.userMfa).where(and(eq(schema.userMfa.userId, userId), isNotNull(schema.userMfa.enabledAt))).limit(1);
  if (!row) return null;
  if (!(await takeAttempt(userId))) return null;
  const step = verifyTotp(decryptSecret(row.secretEnc), input);
  if (step !== null) {
    const upd = await db.update(schema.userMfa).set({ lastStep: step })
      .where(and(eq(schema.userMfa.userId, userId), or(isNull(schema.userMfa.lastStep), lt(schema.userMfa.lastStep, step))))
      .returning({ u: schema.userMfa.userId });
    if (upd.length) await redis.del(`${FAIL_PREFIX}${userId}`);
    return upd.length ? 'totp' : null; // replayed code
  }
  if (/^[a-z0-9]{4}[\s-]?[a-z0-9]{4}$/i.test(input.trim())) {
    const h = hashRecoveryCode(input);
    const upd = await db.update(schema.userMfa)
      .set({ recoveryHashes: sql`${schema.userMfa.recoveryHashes} - ${h}::text` })
      .where(and(eq(schema.userMfa.userId, userId), sql`${schema.userMfa.recoveryHashes} @> to_jsonb(${h}::text)`))
      .returning({ u: schema.userMfa.userId });
    if (upd.length) await redis.del(`${FAIL_PREFIX}${userId}`);
    return upd.length ? 'recovery' : null;
  }
  return null;
}

/** New set of recovery codes (the old ones stop working). Needs a valid second factor. */
export async function regenerateRecoveryCodes(userId: number, code: string): Promise<string[] | null> {
  if (!(await verifySecondFactor(userId, code))) return null;
  const codes = generateRecoveryCodes();
  await db.update(schema.userMfa).set({ recoveryHashes: codes.map(hashRecoveryCode) }).where(eq(schema.userMfa.userId, userId));
  return codes;
}

/** Turns it off for oneself: the password and a valid code are both required. */
export async function disableOwn(user: { id: number; passwordHash: string | null }, password: string, code: string): Promise<boolean> {
  if (user.passwordHash && !(await verifyPassword(password, user.passwordHash))) return false;
  if (!(await verifySecondFactor(user.id, code))) return false;
  await db.delete(schema.userMfa).where(eq(schema.userMfa.userId, user.id));
  return true;
}

/** Administrator reset for someone who lost both the device and the codes. Also ends that person's sessions. */
export async function adminReset(userId: number): Promise<boolean> {
  const gone = await db.delete(schema.userMfa).where(eq(schema.userMfa.userId, userId)).returning({ u: schema.userMfa.userId });
  if (gone.length) await deleteAllUserSessions(userId);
  return gone.length > 0;
}

/* ---- the pending step between "password accepted" and "session created" ---- */

export async function createChallenge(userId: number): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await redis.setex(`${PENDING_PREFIX}${token}`, PENDING_TTL, JSON.stringify({ userId, tries: 0, exp: Date.now() + PENDING_TTL * 1000 }));
  return token;
}

/** Checks the code for a pending sign-in. Five wrong tries (or a used token) end the challenge. */
export async function completeChallenge(token: string, code: string): Promise<{ userId: number; method: 'totp' | 'recovery' } | null> {
  const key = `${PENDING_PREFIX}${token}`;
  const raw = await redis.get(key);
  if (!raw) return null;
  const data = JSON.parse(raw) as { userId: number; tries: number; exp: number };
  // atomic counter: concurrent guesses against one token all get counted
  const tk = `${TRIES_PREFIX}${token}`;
  const n = await redis.incr(tk);
  if (n === 1) await redis.expire(tk, PENDING_TTL);
  if (n > MAX_TRIES) { await redis.del(key); return null; }
  const method = await verifySecondFactor(data.userId, code);
  if (!method) return null;
  await redis.del(tk);
  await redis.del(key);
  return { userId: data.userId, method };
}

export async function challengeUserId(token: string): Promise<number | null> {
  const raw = await redis.get(`${PENDING_PREFIX}${token}`);
  return raw ? (JSON.parse(raw) as { userId: number }).userId : null;
}
