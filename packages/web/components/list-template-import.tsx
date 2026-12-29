'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AppLayout } from '@/components/app-layout'
import { PageHeader } from '@/components/page-header'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'
import { useProjectsList } from '@/hooks/use-issues'

type Kind = 'canned-responses' | 'filters'
interface Preview {
  dryRun: boolean
  ids?: number[]
  template: { id: string; name: string; version: string; author: string; license: string }
  scope: string | null
  items: { name: string; text: string }[]
  errors: string[]
  warnings: string[]
}
interface Listing { id: string; kind: string; name: string; description?: string; tags?: string[]; version: string }

/** Import page shared by the "canned-responses" and "filters" template kinds (preview first, nothing is overwritten). */
export function ListTemplateImport({ kind }: { kind: Kind }) {
  const { tr } = useI18n()
  const { data: projects } = useProjectsList()
  const isCanned = kind === 'canned-responses'
  const [bundle, setBundle] = useState<unknown>(null)
  const [catalogId, setCatalogId] = useState<string | null>(null)
  const [listings, setListings] = useState<Listing[] | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [verified, setVerified] = useState(false)
  const [fileName, setFileName] = useState('')
  const [projectKey, setProjectKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const input = 'veqsio-input mt-2 mb-1 block w-full max-w-md'
  // the result stands below the whole catalog: bring it into view, or "Preview" looks as if it did nothing
  const result = useRef<HTMLElement>(null)
  const problem = useRef<HTMLParagraphElement>(null)
  useEffect(() => { (preview ? result.current : problem.current)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [preview, error])

  useEffect(() => {
    let live = true
    fetch('/rest/api/2/admin/templates/catalog', { credentials: 'include' })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!live) return; if (r.ok) { setListings((d.listings as Listing[]).filter((l) => l.kind === kind)); setVerified(d.verified === true) } else setCatalogError((d.errorMessages ?? [])[0] ?? tr('The catalog could not be loaded.')) })
      .catch(() => { if (live) setCatalogError(tr('The catalog could not be loaded.')) })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function onFile(f: File | null) {
    setPreview(null); setError(null); setBundle(null); setCatalogId(null)
    if (!f) return
    setFileName(f.name)
    try { setBundle(JSON.parse(await f.text())) } catch { setError(tr('The file is not a valid JSON file.')) }
  }

  function pick(id: string) { setBundle(null); setFileName(''); setError(null); setPreview(null); setCatalogId(id); void run(true, id) }

  async function run(dryRun: boolean, id: string | null = catalogId, key: string = projectKey) {
    if (!bundle && !id) return
    if (isCanned && !key) { setError(tr('Choose the project whose service desk gets the responses.')); return }
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/rest/api/2/admin/templates/${kind}/import`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(id ? { catalogId: id } : { bundle }), dryRun, ...(isCanned ? { projectKey: key } : {}) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setPreview(null); setError((d.errorMessages ?? []).join('\n') || tr('The import failed.')) }
      else { setPreview(d as Preview); if (!dryRun) toast(isCanned ? tr('Canned responses imported') : tr('Filters imported'), 'success') }
    } catch { setError(tr('The import failed.')) }
    setBusy(false)
  }

  const done = preview && !preview.dryRun
  return (
    <AppLayout>
      <div className="space-y-5">
        <PageHeader
          title={isCanned ? tr('Import canned responses') : tr('Import filters')}
          description={isCanned
            ? tr('Load a template file (.json) or pick one from the catalog. You see what will be added before anything is written. Existing responses are never changed.')
            : tr('Load a template file (.json) or pick one from the catalog. You see what will be created before anything is written. Imported filters are private to you.')}
        />
        <section className="veqsio-card p-5 space-y-3">
          <h2 className="text-heading-3">{tr('Template catalog')}</h2>
          {listings && (verified
            ? <p className="text-xs text-[var(--text-tertiary)]" data-testid="catalog-signed">{tr('The catalog is signed by Veqsio. Each file is checked against the hash in the catalog and nothing is imported before you confirm the preview.')}</p>
            : <p className="text-xs text-[var(--text-tertiary)]" data-testid="catalog-unsigned">{tr('This catalog is not signed, so its origin cannot be checked. Each file is checked against the hash in the catalog and nothing is imported before you confirm the preview. Import only templates you trust.')}</p>)}
          {listings === null && !catalogError && <p className="text-sm text-[var(--text-secondary)]" role="status">{tr('Working…')}</p>}
          {catalogError && <p className="text-sm text-[var(--text-secondary)]">{catalogError}</p>}
          {listings && listings.length === 0 && <p className="text-sm text-[var(--text-secondary)]">{tr('The catalog has no templates of this kind yet.')}</p>}
          {listings && listings.length > 0 && (
            <ul className="divide-y divide-[var(--surface-3)]">
              {listings.map((l) => (
                <li key={l.id} className="py-3 flex items-start justify-between gap-3">
                  <span className="text-sm min-w-0">
                    <strong>{l.name}</strong> <span className="text-[var(--text-tertiary)]">{l.version}</span>
                    {l.description && <span className="block text-[var(--text-secondary)] mt-0.5">{l.description}</span>}
                    {l.tags && l.tags.length > 0 && <span className="flex flex-wrap gap-1 mt-1">{l.tags.map((t) => <span key={t} className="veqsio-badge">{t}</span>)}</span>}
                  </span>
                  <button type="button" className="veqsio-btn-secondary text-sm" disabled={busy} aria-pressed={catalogId === l.id} onClick={() => pick(l.id)}>{tr('Preview')}</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="veqsio-card p-5 space-y-4">
          <label className="text-sm font-medium block">{tr('Template file')}
            <input type="file" accept=".json,application/json" className={input} onChange={(e) => void onFile(e.target.files?.[0] ?? null)} />
          </label>
          {isCanned && (
            <label className="text-sm font-medium block">{tr('Project')}
              <select className={input} value={projectKey} onChange={(e) => { setProjectKey(e.target.value); setPreview(null) }}>
                <option value="">{tr('Choose a project')}</option>
                {projects?.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
              </select>
            </label>
          )}
          <div className="flex gap-2">
            <button type="button" className="veqsio-btn-secondary" disabled={(!bundle && !catalogId) || busy} onClick={() => void run(true)}>{tr('Preview')}</button>
            <button type="button" className="veqsio-btn-primary" disabled={(!bundle && !catalogId) || busy || !preview || !!done || preview.errors.length > 0} onClick={() => void run(false)}>{tr('Import')}</button>
          </div>
          {busy && <p className="text-sm text-[var(--text-secondary)]" role="status">{tr('Working…')}</p>}
          {error && <p ref={problem} className="text-sm text-red-700 whitespace-pre-line" role="alert">{error}</p>}
          {fileName && !bundle && !error && <p className="text-sm text-[var(--text-secondary)]">{fileName}</p>}
        </section>

        {preview && (
          <section ref={result} className="veqsio-card p-5 space-y-4 scroll-mt-20" aria-live="polite">
            <div>
              <h2 className="text-heading-3">{done ? (isCanned ? tr('Canned responses imported') : tr('Filters imported')) : tr('Preview')}</h2>
              <p className="text-sm text-[var(--text-secondary)]">
                {preview.template.name} {preview.template.version} · {tr('Author')}: {preview.template.author} · {tr('License')}: {preview.template.license}
              </p>
            </div>
            {preview.errors.length > 0 && (
              <div>
                <h3 className="text-sm font-medium text-red-700">{tr('Problems that stop the import')}</h3>
                <ul className="text-sm list-disc pl-5">{preview.errors.map((m, i) => <li key={i}>{m}</li>)}</ul>
              </div>
            )}
            {preview.warnings.length > 0 && (
              <div>
                <h3 className="text-sm font-medium">{tr('Worth knowing')}</h3>
                <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5">{preview.warnings.map((m, i) => <li key={i}>{m}</li>)}</ul>
              </div>
            )}
            <ul className="space-y-2">
              {preview.items.map((it, i) => (
                <li key={i} className="border-t border-[var(--surface-3)] pt-2 text-sm">
                  <strong>{it.name}</strong>
                  <pre className="whitespace-pre-wrap font-sans text-xs text-[var(--text-secondary)] mt-1">{it.text}</pre>
                </li>
              ))}
            </ul>
            {done && <Link href={isCanned ? '/servicedesk' : '/filters'} className="veqsio-btn-secondary inline-block text-sm">{isCanned ? tr('Open service desks') : tr('Open filters')}</Link>}
          </section>
        )}
      </div>
    </AppLayout>
  )
}
