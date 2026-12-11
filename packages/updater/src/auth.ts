import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Requests from the API are signed with a secret both sides know: HMAC-SHA256 over "<unix seconds>.<raw body>".
 * A request outside a two minute window is refused (replays), and the comparison is constant time.
 * The same function exists on the API side (packages/api/src/updates/updater-auth.ts); a test there checks they agree.
 */
export const WINDOW_SECONDS = 120

export function sign(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
}

export function verify(secret: string, timestampHeader: string | null, signatureHeader: string | null, body: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!secret || secret.length < 32 || !timestampHeader || !signatureHeader) return false
  const ts = Number(timestampHeader)
  if (!Number.isInteger(ts) || Math.abs(nowSeconds - ts) > WINDOW_SECONDS) return false
  const expected = Buffer.from(sign(secret, ts, body), 'hex')
  let given: Buffer
  try { given = Buffer.from(signatureHeader, 'hex') } catch { return false }
  return given.length === expected.length && timingSafeEqual(given, expected)
}
