/**
 * Pictures pasted into a canned response. They are reused in many requests, so they belong to the service desk, not to
 * one issue. Not public: every read goes through the desk (agents, and customers of the portal) and redirects to a
 * short-lived signed link. Pure helpers, no database or storage access.
 */
export const CANNED_IMAGE_MAX_BYTES = 10 * 1024 * 1024
export const cannedImageScope = (deskId: number) => `desk-${deskId}`

const FILE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|gif|webp)$/

export function parseCannedImageName(name: string): string | null {
  return FILE_RE.test(name) ? name : null
}

export const cannedImageKey = (deskId: number, name: string) => `attachments/${cannedImageScope(deskId)}/canned/${name}`

/** Site-relative address that goes into the response text. */
export const cannedImageUrl = (deskId: number, name: string) => `/rest/servicedeskapi/servicedesk/${deskId}/canned-images/${name}`

/** The uploaded key looks like `.../canned/<uuid>.<ext>`: returns the trailing file name. */
export function cannedNameFromKey(key: string): string | null {
  return parseCannedImageName(key.slice(key.lastIndexOf('/') + 1))
}
