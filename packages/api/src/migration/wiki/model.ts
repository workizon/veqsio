/** What every wiki importer produces; the orchestrator (import.ts) knows nothing about the source product. */
export interface WikiPicture {
  /** the name the page body refers to */
  name: string
  bytes?: Buffer
  /** instead of `bytes`: read or downloaded only when the page is really written */
  load?: () => Promise<Buffer>
  /** stable id of this version of the file in the source, so that a repeated import does not upload it again */
  key?: string
}
/** A file that is not a picture, to be attached to the page. */
export interface WikiFile { name: string; key: string; version: number; size: number; load: () => Promise<Buffer> }
export interface WikiPage {
  /** id inside the export (Confluence content id, XWiki full name) */
  key: string
  title: string
  /** key of the parent page, or null for a top-level page */
  parentKey: string | null
  /** Markdown, pictures as `![alt](attachment:<name>)` until the orchestrator uploads them */
  body: string
  pictures: WikiPicture[]
  /** attachments that cannot be stored on a page (documents, archives, …) — listed in the report */
  skippedFiles: string[]
  /** macros / syntax that had no equivalent, for the report */
  warnings: string[]
  files?: WikiFile[]
  /** not visible to everybody in the source: imported with a view restriction */
  restricted?: boolean
  /** order among siblings in the source */
  position?: number
}
export type WikiSource = 'confluence' | 'xwiki' | 'markdown' | 'mediawiki' | 'dokuwiki'
export interface WikiExport { source: WikiSource; space: string | null; pages: WikiPage[]; /** things about the export as a whole (skipped namespaces, redirects, …) */ notes?: string[]; /** set by sources with stable ids: a repeated import updates instead of duplicating */ refSpace?: string }

/** Placeholder paragraph a converter writes for "list the child pages here" (Confluence children/pagetree, XWiki children/documentTree). The importer replaces it with links. */
export const CHILDREN = 'veqsio-children:'
