'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AppLayout } from '@/components/app-layout'
import { PageHeader } from '@/components/page-header'
import { useI18n } from '@/hooks/use-i18n'

type Source = 'confluence' | 'xwiki' | 'markdown' | 'mediawiki' | 'dokuwiki'
const HINTS: Record<Source, string> = {
  confluence: 'In Confluence: Space settings → Content tools → Export → XML. Only the current version of each page is imported.',
  xwiki: 'In XWiki: Administer Wiki → Content → Export → XAR. Only the current version of each page is imported.',
  markdown: 'Zip a folder of Markdown files (an export of Outline, BookStack, Wiki.js, GitBook or Notion, an Obsidian vault, a docs folder). Folders become the page tree, relative links and pictures are kept.',
  mediawiki: 'In MediaWiki: Special:Export (or dumpBackup.php), tick the pages you need. Only pages of the main namespace are imported, in their newest revision. Pictures are not part of an XML export.',
  dokuwiki: 'Zip the data/pages folder of DokuWiki, and data/media next to it if you want the pictures. Namespaces become the page tree.',
}

interface Report {
  dryRun: boolean; source: string; pages: number; pictures: number
  skippedFiles: { page: string; file: string }[]
  warnings: { page: string; message: string }[]
  brokenLinks?: number
  notes?: string[]
  titles?: string[]
}

export default function WikiImportPage() {
  const { tr } = useI18n()
  const [source, setSource] = useState<Source>('confluence')
  const [file, setFile] = useState<File | null>(null)
  const [projectKey, setProjectKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const input = 'veqsio-input mt-2 mb-1 block w-full max-w-md'

  async function run(dryRun: boolean) {
    if (!file) return
    setBusy(true); setError(null); setReport(null)
    const fd = new FormData()
    fd.set('source', source); fd.set('dryRun', String(dryRun)); fd.set('file', file)
    if (projectKey.trim()) fd.set('projectKey', projectKey.trim())
    try {
      const r = await fetch('/rest/api/2/migration/wiki/import', { method: 'POST', body: fd, credentials: 'include' })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) setError((d.errorMessages && d.errorMessages[0]) || tr('The import failed.'))
      else setReport(d as Report)
    } catch { setError(tr('The import failed.')) }
    setBusy(false)
  }

  return (
    <AppLayout>
      <div className="space-y-5">
        <PageHeader title={tr('Import a wiki into Pages')} description={tr('Bring the pages of a wiki (Confluence, XWiki, MediaWiki, DokuWiki or Markdown files) into Veqsio Pages: hierarchy, formatting, tables, code, panels and pictures. Run a preview first: nothing is written until you import.')} />
        <section className="veqsio-card p-5 space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium block">{tr('Source')}
              <select className={input} value={source} onChange={(e) => setSource(e.target.value as Source)}>
                <option value="confluence">{tr('Confluence space export (XML, .zip)')}</option>
                <option value="xwiki">{tr('XWiki export (XAR)')}</option>
                <option value="markdown">{tr('Markdown files (ZIP of a folder)')}</option>
                <option value="mediawiki">{tr('MediaWiki XML export')}</option>
                <option value="dokuwiki">{tr('DokuWiki pages (ZIP)')}</option>
              </select>
            </label>
            <label className="text-sm font-medium block">{tr('Export file')}
              <input type="file" accept=".zip,.xar,.xml" className={input} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
            <label className="text-sm font-medium block">{tr('Project key (empty: workspace pages)')}
              <input className={input} value={projectKey} onChange={(e) => setProjectKey(e.target.value.toUpperCase())} maxLength={50} />
            </label>
            <p className="text-xs text-[var(--text-tertiary)] leading-relaxed">
              {tr(HINTS[source])}
            </p>
            {source === 'confluence' && <p className="text-sm"><Link href="/admin/migration/confluence" className="underline">{tr('For large spaces or a live Confluence Cloud site, use the Confluence importer.')}</Link></p>}
          </div>
          <div className="flex gap-2">
            <button type="button" className="veqsio-btn-secondary" disabled={!file || busy} onClick={() => void run(true)}>{tr('Preview')}</button>
            <button type="button" className="veqsio-btn-primary" disabled={!file || busy} onClick={() => void run(false)}>{tr('Import')}</button>
          </div>
          {busy && <p className="text-sm text-[var(--text-secondary)]" role="status">{tr('Working…')}</p>}
          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        </section>

        {report && (
          <section className="veqsio-card p-5 space-y-3" aria-live="polite">
            <h2 className="text-heading-3">{report.dryRun ? tr('Preview') : tr('Import finished')}</h2>
            <p className="text-sm">{tr('Pages')}: <strong>{report.pages}</strong> · {tr('Pictures')}: <strong>{report.pictures}</strong>
              {!report.dryRun && <> · {tr('Links to missing pages')}: <strong>{report.brokenLinks ?? 0}</strong></>}</p>
            {report.dryRun && report.titles && <p className="text-sm text-[var(--text-secondary)]">{report.titles.join(' · ')}{report.pages > report.titles.length ? ' …' : ''}</p>}
            {report.notes && report.notes.length > 0 && (
              <div>
                <h3 className="text-sm font-medium">{tr('About the whole export')}</h3>
                <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5">{report.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              </div>
            )}
            {report.warnings.length > 0 && (
              <div>
                <h3 className="text-sm font-medium">{tr('Not converted')} ({report.warnings.length})</h3>
                <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5 max-h-56 overflow-auto">{report.warnings.map((w, i) => <li key={i}><strong>{w.page}</strong>: {w.message}</li>)}</ul>
              </div>
            )}
            {report.skippedFiles.length > 0 && (
              <div>
                <h3 className="text-sm font-medium">{tr('Files that stay in the old wiki')} ({report.skippedFiles.length})</h3>
                <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5 max-h-40 overflow-auto">{report.skippedFiles.map((f, i) => <li key={i}>{f.page}: {f.file}</li>)}</ul>
              </div>
            )}
            {!report.dryRun && <Link href="/pages" className="veqsio-btn-secondary inline-block text-sm">{tr('Open Pages')}</Link>}
          </section>
        )}
      </div>
    </AppLayout>
  )
}
