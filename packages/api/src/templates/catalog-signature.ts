import { createPublicKey, verify } from 'node:crypto';
import type { PublicKeyEntry } from '../license/verify';

/**
 * The catalog signature (Ed25519). The signed bytes are rebuilt from the parsed listings, never taken from the file, so the layout of
 * index.json does not matter and nothing outside the listings can be smuggled in under the signature:
 *   "VQC1." + JSON.stringify({ formatVersion: 1, [publishedAt: "ISO",] listings: [{ id, kind, name, description, tags, version, path, sha256 }, ...] })
 * Every listing carries the sha256 of its file, so one signature covers every bundle in the catalog.
 * When publishedAt is present in the index it is included in the signed payload: an old signed index is detected even if
 * its signature would otherwise verify (the verifier rebuilds the same payload, so the date cannot be altered).
 */
const FIELDS = ['id', 'kind', 'name', 'description', 'tags', 'version', 'path', 'sha256'] as const;

export interface SignedListing { id: string; kind: string; name: string; description?: string; tags?: string[]; version: string; path: string; sha256: string }

/** publishedAt is optional for backward compatibility with pre-rollback-protection catalogs. */
export function signedMessage(listings: readonly SignedListing[], publishedAt?: string | null): string {
  const payload: Record<string, unknown> = { formatVersion: 1 };
  if (publishedAt) payload.publishedAt = publishedAt;
  payload.listings = listings.map((l) => Object.fromEntries(FIELDS.map((k) => [k, l[k]])));
  return 'VQC1.' + JSON.stringify(payload);
}

export type SignatureResult =
  | { status: 'unsigned' }
  | { status: 'valid'; kid: string }
  | { status: 'invalid' | 'unknown_key' | 'malformed'; kid?: string };

/** `listings` must be the listings exactly as the index has them (before any are dropped as malformed). `publishedAt` is included in the signed payload when present, preventing rollback to an older catalog. */
export function checkCatalogSignature(signature: unknown, listings: readonly SignedListing[], keys: readonly PublicKeyEntry[], publishedAt?: string | null): SignatureResult {
  if (signature === null || signature === undefined) return { status: 'unsigned' };
  const s = signature as { kid?: unknown; value?: unknown };
  if (typeof s !== 'object' || typeof s.kid !== 'string' || typeof s.value !== 'string' || s.value.length > 200) return { status: 'malformed' };
  const key = keys.find((k) => k.kid === s.kid);
  if (!key) return { status: 'unknown_key', kid: s.kid };
  let ok = false;
  try { ok = verify(null, Buffer.from(signedMessage(listings, publishedAt), 'utf8'), createPublicKey(key.pem), Buffer.from(s.value, 'base64url')); } catch { ok = false; }
  return ok ? { status: 'valid', kid: s.kid } : { status: 'invalid', kid: s.kid };
}
