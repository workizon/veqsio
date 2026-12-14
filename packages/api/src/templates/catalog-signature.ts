import { createPublicKey, verify } from 'node:crypto';
import type { PublicKeyEntry } from '../license/verify';

/**
 * The catalog signature (Ed25519). The signed bytes are rebuilt from the parsed listings, never taken from the file, so the layout of
 * index.json does not matter and nothing outside the listings can be smuggled in under the signature:
 *   "VQC1." + JSON.stringify({ formatVersion: 1, listings: [{ id, kind, name, description, tags, version, path, sha256 }, ...] })
 * Every listing carries the sha256 of its file, so one signature covers every bundle in the catalog.
 */
const FIELDS = ['id', 'kind', 'name', 'description', 'tags', 'version', 'path', 'sha256'] as const;

export interface SignedListing { id: string; kind: string; name: string; description?: string; tags?: string[]; version: string; path: string; sha256: string }

export function signedMessage(listings: readonly SignedListing[]): string {
  return 'VQC1.' + JSON.stringify({ formatVersion: 1, listings: listings.map((l) => Object.fromEntries(FIELDS.map((k) => [k, l[k]]))) });
}

export type SignatureResult =
  | { status: 'unsigned' }
  | { status: 'valid'; kid: string }
  | { status: 'invalid' | 'unknown_key' | 'malformed'; kid?: string };

/** `listings` must be the listings exactly as the index has them (before any are dropped as malformed). */
export function checkCatalogSignature(signature: unknown, listings: readonly SignedListing[], keys: readonly PublicKeyEntry[]): SignatureResult {
  if (signature === null || signature === undefined) return { status: 'unsigned' };
  const s = signature as { kid?: unknown; value?: unknown };
  if (typeof s !== 'object' || typeof s.kid !== 'string' || typeof s.value !== 'string' || s.value.length > 200) return { status: 'malformed' };
  const key = keys.find((k) => k.kid === s.kid);
  if (!key) return { status: 'unknown_key', kid: s.kid };
  let ok = false;
  try { ok = verify(null, Buffer.from(signedMessage(listings), 'utf8'), createPublicKey(key.pem), Buffer.from(s.value, 'base64url')); } catch { ok = false; }
  return ok ? { status: 'valid', kid: s.kid } : { status: 'invalid', kid: s.kid };
}
