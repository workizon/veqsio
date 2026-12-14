import type { PublicKeyEntry } from '../license/verify';

/**
 * Public keys that may sign the template catalog (veqsio-marketplace, catalog/keys/). The private key is kept offline by the vendor.
 * Rotation: add the new key here, sign with it, and remove the old one in a later release.
 * A private catalog can add its own keys at deploy time with VEQSIO_CATALOG_PUBLIC_KEYS, a JSON array of {kid, pem}.
 */
export const CATALOG_PUBLIC_KEYS: PublicKeyEntry[] = [
  {
    kid: 'catalog-2026a',
    pem: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAVZpt8YyDGHegRUzUjqOco4WuBL1upWD3t+RUNcaPOpM=\n-----END PUBLIC KEY-----\n',
  },
];

export function catalogPublicKeys(env: NodeJS.ProcessEnv = process.env): PublicKeyEntry[] {
  try {
    const extra = JSON.parse(env.VEQSIO_CATALOG_PUBLIC_KEYS ?? 'null');
    if (Array.isArray(extra) && extra.every((k) => k && typeof k.kid === 'string' && typeof k.pem === 'string')) return [...CATALOG_PUBLIC_KEYS, ...extra];
  } catch { /* ignore a malformed value: only the built-in keys apply */ }
  return CATALOG_PUBLIC_KEYS;
}
