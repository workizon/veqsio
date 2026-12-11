/** What every wiki importer produces; the orchestrator (import.ts) knows nothing about the source product. */
export interface WikiPicture { /** the name the page body refers to */ name: string; bytes: Buffer }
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
}
export type WikiSource = 'confluence' | 'xwiki' | 'markdown' | 'mediawiki' | 'dokuwiki'
export interface WikiExport { source: WikiSource; space: string | null; pages: WikiPage[]; /** things about the export as a whole (skipped namespaces, redirects, …) */ notes?: string[] }

/** Placeholder paragraph a converter writes for "list the child pages here" (Confluence children/pagetree, XWiki children/documentTree). The importer replaces it with links. */
export const CHILDREN = 'veqsio-children:'
