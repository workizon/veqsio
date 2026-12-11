/**
 * Pictures pasted into a page or a page comment. Unlike avatars they are NOT public: the key is not an
 * `attachments/<x>/avatars/` one, every read goes through the page's access check (view restrictions included) and then
 * redirects to a short-lived signed link. Pure helpers, no database or storage access.
 */
export const PAGE_IMAGE_MAX_BYTES = 10 * 1024 * 1024
export const pageImageScope = (pageId: number) => `page-${pageId}`

const FILE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|gif|webp)$/

/** Name of the file inside the page's picture folder, as the URL carries it; null for anything else. */
export function parsePageImageName(name: string): string | null {
  return FILE_RE.test(name) ? name : null
}

/** Storage key of a page picture; the name must already have passed parsePageImageName. */
export const pageImageKey = (pageId: number, name: string) => `attachments/${pageImageScope(pageId)}/images/${name}`

/** Site-relative address that goes into the Markdown. */
export const pageImageUrl = (pageId: number, name: string) => `/rest/api/2/pages/${pageId}/images/${name}`

/** The uploaded key looks like `.../images/<uuid>.<ext>`: returns the trailing file name. */
export function imageNameFromKey(key: string): string | null {
  return parsePageImageName(key.slice(key.lastIndexOf('/') + 1))
}
