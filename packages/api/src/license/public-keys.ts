import type { PublicKeyEntry } from './verify'

/**
 * Public keys that may sign licences, oldest first. Rotation: add the new key, keep the old one until
 * every licence signed with it has expired, then remove it.
 *
 * Only PUBLIC keys live here (the vendor keeps the private key offline). Instances can trust more keys through
 * VEQSIO_LICENSE_PUBLIC_KEYS, a JSON array of {kid, pem} (a private build, the demo).
 * With no keys every licence is rejected and the instance runs as the community edition.
 */
export const LICENSE_PUBLIC_KEYS: PublicKeyEntry[] = [
  {
    kid: '2026a',
    pem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEApwmjEITqVy/s4dKwr2UiwO+abeZYexVU7wsXT3GrO5U=
-----END PUBLIC KEY-----
`,
  },
]

export function configuredPublicKeys(env: Record<string, string | undefined> = process.env): PublicKeyEntry[] {
  const fromEnv = env.VEQSIO_LICENSE_PUBLIC_KEYS
  if (!fromEnv) return LICENSE_PUBLIC_KEYS
  try {
    const parsed = JSON.parse(fromEnv)
    if (Array.isArray(parsed) && parsed.every((k) => k && typeof k.kid === 'string' && typeof k.pem === 'string')) {
      return [...LICENSE_PUBLIC_KEYS, ...parsed]
    }
  } catch { /* ignore malformed env, fall through */ }
  return LICENSE_PUBLIC_KEYS
}
