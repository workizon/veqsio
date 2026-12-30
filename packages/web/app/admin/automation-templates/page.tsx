'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AppLayout } from '@/components/app-layout'
import { PageHeader } from '@/components/page-header'
import { ImportProblems } from '@/components/import-problems'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'
import { useProjectsList } from '@/hooks/use-issues'

interface Preview {
  dryRun: boolean
  ids?: number[]
  template: { id: string; name: string; version: string; author: string; license: string }
  scope: string | null
  rules: { name: string; description: string | null; triggers: string[]; conditions: number; actions: number }[]
  errors: string[]
  warnings: string[]
}
interface Listing { id: string; kind: string; name: string; description?: string; tags?: string[]; version: string }

export default function AutomationTemplateImportPage() {
  const { tr } = useI18n()
  const { data: projects } = useProjectsList()
  const [bundle, setBundle] = useState<unknown>(null)
  const [catalogId, setCatalogId] = useState<string | null>(null)
  const [listings, setListings] = useState<Listing[] | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [verified, setVerified] = useState(false)
  const [fileName, setFileName] = useState('')
  const [projectKey, setProjectKey] = useState('')
  const [dropMissing, setDropMissing] = useState(false)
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
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!live) return; if (r.ok) { setListings((d.listings as Listing[]).filter((l) => l.kind === 'automation')); setVerified(d.verified === true) } else setCatalogError((d.errorMessages ?? [])[0] ?? tr('The catalog could not be loaded.')) })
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

  async function run(dryRun: boolean, id: string | null = catalogId, key: string = projectKey, drop: boolean = dropMissing) {
    if (!bundle && !id) return
    setBusy(true); setError(null)
    try {
      const r = await fetch('/rest/api/2/admin/templates/automation/import', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(id ? { catalogId: id } : { bundle }), dryRun, dropMissing: drop, ...(key ? { projectKey: key } : {}) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setPreview(null); setError((d.errorMessages ?? []).join('\n') || tr('The import failed.')) }
      else { setPreview(d as Preview); if (!dryRun) toast(tr('Rules imported'), 'success') }
    } catch { setError(tr('The import failed.')) }
    setBusy(false)
  }

  const done = preview && !preview.dryRun
  return (
    <AppLayout>
      <div className="space-y-5">
        <PageHeader title={tr('Import automation rules')} description={tr('Load a template file (.json) or pick one from the catalog. You see what will be created before anything is written. Imported rules are switched off until you enable them.')} />
        <section className="veqsio-card p-5 space-y-3">
          <h2 className="text-heading-3">{tr('Template catalog')}</h2>
          {listings && (verified
            ? <p className="text-xs text-[var(--text-tertiary)]" data-testid="catalog-signed">{tr('The catalog is signed by Veqsio. Each file is checked against the hash in the catalog and nothing is imported before you confirm the preview.')}</p>
            : <p className="text-xs text-[var(--text-tertiary)]" data-testid="catalog-unsigned">{tr('This catalog is not signed, so its origin cannot be checked. Each file is checked against the hash in the catalog and nothing is imported before you confirm the preview. Import only templates you trust.')}</p>)}
          {listings === null && !catalogError && <p className="text-sm text-[var(--text-secondary)]" role="status">{tr('Working…')}</p>}
          {catalogError && <p className="text-sm text-[var(--text-secondary)]">{catalogError}</p>}
          {listings && listings.length === 0 && <p className="text-sm text-[var(--text-secondary)]">{tr('The catalog has no automation templates yet.')}</p>}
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
          <label className="text-sm font-medium block">{tr('Project')}
            <select className={input} value={projectKey} onChange={(e) => { setProjectKey(e.target.value); setPreview(null) }}>
              <option value="">{tr('All projects (global rules)')}</option>
              {projects?.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
            </select>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={dropMissing} onChange={(e) => { setDropMissing(e.target.checked); setPreview(null) }} />
            <span>{tr('Leave out rules that refer to issue types, priorities, statuses or resolutions missing here')}</span>
          </label>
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
              <h2 className="text-heading-3">{done ? tr('Rules imported') : tr('Preview')}</h2>
              <p className="text-sm text-[var(--text-secondary)]">
                {preview.template.name} {preview.template.version} · {tr('Author')}: {preview.template.author} · {tr('License')}: {preview.template.license}
              </p>
              <p className="text-sm mt-1">{preview.scope ? <>{tr('Project')}: <strong>{preview.scope}</strong></> : tr('All projects (global rules)')} · {tr('The rules start switched off.')}</p>
            </div>
            {preview.errors.length > 0 && <ImportProblems errors={preview.errors} busy={busy} onLeaveOut={dropMissing ? undefined : () => { setDropMissing(true); void run(true, catalogId, projectKey, true) }} />}
            {preview.warnings.length > 0 && (
              <div>
                <h3 className="text-sm font-medium">{tr('Worth knowing')}</h3>
                <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5">{preview.warnings.map((m, i) => <li key={i}>{m}</li>)}</ul>
              </div>
            )}
            <div className="relative overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">{tr('Rules')}</caption>
                <thead><tr className="text-left text-[var(--text-secondary)]">
                  <th scope="col" className="py-1 pr-4">{tr('Name')}</th><th scope="col" className="py-1 pr-4">{tr('Triggers')}</th>
                  <th scope="col" className="py-1 pr-4">{tr('Conditions')}</th><th scope="col" className="py-1">{tr('Actions')}</th>
                </tr></thead>
                <tbody>
                  {preview.rules.map((r, i) => (
                    <tr key={i} className="border-t border-[var(--surface-3)] align-top">
                      <td className="py-1 pr-4"><strong>{r.name}</strong>{r.description && <span className="block text-xs text-[var(--text-secondary)]">{r.description}</span>}</td>
                      <td className="py-1 pr-4">{r.triggers.join(', ')}</td><td className="py-1 pr-4">{r.conditions}</td><td className="py-1">{r.actions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {done && <Link href="/automation" className="veqsio-btn-secondary inline-block text-sm">{tr('Open automation')}</Link>}
          </section>
        )}
      </div>
    </AppLayout>
  )
}
