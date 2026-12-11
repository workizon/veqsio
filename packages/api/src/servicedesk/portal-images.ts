/**
 * Pictures of a service desk portal (logo and banner), uploaded in the portal settings. They are stored like avatars:
 * the storage key `attachments/<scope>/avatars/<file>` is the one pattern that is served with a plain, long-lived link
 * (see storage/signing.ts), which is what a logo needs. Pure helpers, no database or storage access.
 */
export const PORTAL_IMAGE_SLOTS = ['logo', 'banner'] as const
export type PortalImageSlot = (typeof PORTAL_IMAGE_SLOTS)[number]
export const isPortalImageSlot = (v: string): v is PortalImageSlot => (PORTAL_IMAGE_SLOTS as readonly string[]).includes(v)

export const PORTAL_IMAGE_MAX_BYTES = 2 * 1024 * 1024
export const EXT_BY_MIME: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** Storage scope of one desk's pictures: the "project key" part of the key. */
export const portalImageScope = (deskId: number) => `portal-${deskId}`

/**
 * Storage key of a picture that this desk uploaded itself, or null for a link to somewhere else (an address typed in
 * by an administrator). Only own keys are ever deleted from storage.
 */
export function ownPortalImageKey(url: string | null | undefined, deskId: number): string | null {
  if (!url) return null;
  const marker = `attachments/${portalImageScope(deskId)}/avatars/`;
  const i = url.indexOf(marker);
  if (i < 0) return null;
  const key = url.slice(i).split(/[?#]/)[0];
  return /^attachments\/portal-\d+\/avatars\/[A-Za-z0-9._-]+$/.test(key) && !key.includes('..') ? key : null;
}

/**
 * The link to keep in the settings. A picture on this server is kept as a path (the portal only accepts https links or
 * paths, and a plain-http address of the server itself would be refused there); anything else is kept as it is.
 */
export function storedPictureLink(publicUrl: string): string {
  try {
    const u = new URL(publicUrl);
    if (u.pathname.startsWith('/mock-storage/')) return u.pathname;
  } catch { /* relative or odd: keep */ }
  return publicUrl;
}
