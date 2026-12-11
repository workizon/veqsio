import { createHmac } from 'node:crypto'

/**
 * Signature of a request to the updater service: HMAC-SHA256 over "<unix seconds>.<raw body>" with the secret both sides know.
 * Must stay identical to packages/updater/src/auth.ts (updater-auth.test.ts runs both).
 */
export function signUpdaterRequest(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
}
