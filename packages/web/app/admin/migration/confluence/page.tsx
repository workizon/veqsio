'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AppLayout } from '@/components/app-layout'
import { PageHeader } from '@/components/page-header'
import { useI18n } from '@/hooks/use-i18n'

const BASE = '/rest/api/2/migration/confluence'
const CHUNK = 16 * 1024 * 1024

interface Report {
  pages: number; created: number; updated: number; unchanged: number; kept: number; restricted: number
  pictures: number; attachments: number; brokenLinks: number; titles: string[]; notes: string[]
  warnings: { page: string; message: string }[]; warningCount: number
  skippedFiles: { page: string; file: string }[]
}
interface Session { id: number; status: string; dryRun: boolean; processed: number; total: number; errors: unknown[]; report: Report | null }

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(BASE + path, { credentials: 'include', ...init })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.errorMessages?.[0] ?? '')
  return d as T
}
const post = <T,>(path: string, body: unknown) => api<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export default function ConfluenceImportPage() {
  const { tr } = useI18n()
  const [mode, setMode] = useState<'file' | 'live'>('file')
  const [file, setFile] = useState<File | null>(null)
  const [uploadId, setUploadId] = useState('')
  const [site, setSite] = useState('')
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [spaces, setSpaces] = useState<{ key: string; name: string }[]>([])
  const [spaceKey, setSpaceKey] = useState('')
  const [projectKey, setProjectKey] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [sessionId, setSessionId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Session | null>(null)
  const busy = status !== null
  const ready = mode === 'file' ? !!file : !!(site && email && token && spaceKey)
  const input = 'veqsio-input mt-2 mb-1 block w-full max-w-md'

  async function guard(work: () => Promise<void>) {
    setError(null)
    try { await work() } catch (e) { setError((e as Error).message || tr('The import failed.')) }
    setStatus(null); setSessionId(null)
  }

  async function upload(f: File): Promise<string> {
    const { uploadId: id } = await post<{ uploadId: string }>('/upload', { filename: f.name, size: f.size })
    for (let offset = 0; offset < f.size; offset += CHUNK) {
      setStatus(`${tr('Uploading…')} ${Math.round((offset / f.size) * 100)}%`)
      const fd = new FormData()
      fd.set('offset', String(offset)); fd.set('chunk', f.slice(offset, offset + CHUNK))
      await api(`/upload/${id}`, { method: 'POST', body: fd })
    }
    setUploadId(id)
    return id
  }

  const run = (dryRun: boolean) => guard(async () => {
    setResult(null); setStatus(tr('Working…'))
    const source = mode === 'file'
      ? { uploadId: uploadId || (await upload(file!)) }
      : { live: { site: site.trim(), email: email.trim(), token, spaceKey } }
    const started = await post<{ sessionId: number }>('/run', { ...source, dryRun, ...(projectKey.trim() ? { projectKey: projectKey.trim() } : {}) })
    setSessionId(started.sessionId)
    for (;;) {
      const s = await api<Session>(`/sessions/${started.sessionId}`)
      if (s.status !== 'running') {
        setResult(s)
        if (s.status === 'failed') setError(String(s.errors[0] ?? '') || tr('The import failed.'))
        if (!dryRun && s.status === 'completed') { setUploadId(''); setFile(null); setToken('') }
        return
      }
      setStatus(s.total ? `${tr('Working…')} ${s.processed} / ${s.total}` : tr('Working…'))
      await new Promise((r) => setTimeout(r, 1500))
    }
  })

  const loadSpaces = () => guard(async () => {
    setStatus(tr('Working…'))
    const r = await post<{ spaces: { key: string; name: string }[] }>('/spaces', { site: site.trim(), email: email.trim(), token })
    setSpaces(r.spaces); setSpaceKey(r.spaces[0]?.key ?? '')
  })

  const report = result?.report
  const counts: [string, number][] = report ? [
    [tr('Pages'), report.pages], [result!.dryRun ? tr('New') : tr('Created'), report.created], [tr('Updated'), report.updated],
    [tr('Unchanged'), report.unchanged], [tr('Kept (edited here)'), report.kept], [tr('Restricted'), report.restricted],
    [tr('Pictures'), report.pictures], [tr('Attachments'), report.attachments], [tr('Links to missing pages'), report.brokenLinks],
  ] : []

  return (
    <AppLayout>
      <div className="space-y-6 max-w-3xl">
        <PageHeader title={tr('Import from Confluence')} description={tr('Bring a Confluence space into Pages: hierarchy, tables, code, panels, links, pictures and attachments. Running it again updates the pages instead of copying them. Run a preview first: it writes nothing.')} />
        <section className="space-y-3">
          <div className="flex gap-4" role="radiogroup" aria-label={tr('Source')}>
            {(['file', 'live'] as const).map((m) => (
              <label key={m} className="flex items-center gap-2 text-sm">
                <input type="radio" name="mode" checked={mode === m} disabled={busy} onChange={() => { setMode(m); setResult(null); setError(null) }} />
                {m === 'file' ? tr('Space export file (XML, .zip)') : tr('Confluence Cloud (API token)')}
              </label>
            ))}
          </div>
          {mode === 'file' ? (
            <label className="text-sm font-medium block">{tr('Export file')}
              <input type="file" accept=".zip" className={input} disabled={busy} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setUploadId(''); setResult(null) }} />
              <span className="block text-xs font-normal text-[var(--text-tertiary)]">{tr('In Confluence: Space settings → Content tools → Export → XML. Only the current version of each page is imported.')}</span>
            </label>
          ) : (
            <>
              <label className="text-sm font-medium block">{tr('Site address')}
                <input className={input} value={site} disabled={busy} placeholder="https://your-site.atlassian.net" onChange={(e) => { setSite(e.target.value); setSpaces([]); setSpaceKey('') }} />
              </label>
              <label className="text-sm font-medium block">{tr('Atlassian account e-mail')}
                <input type="email" className={input} value={email} disabled={busy} autoComplete="off" onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label className="text-sm font-medium block">{tr('API token')}
                <input type="password" className={input} value={token} disabled={busy} autoComplete="off" onChange={(e) => setToken(e.target.value)} />
                <span className="block text-xs font-normal text-[var(--text-tertiary)]">{tr('The token is used for this import only and is not stored.')}</span>
              </label>
              <button type="button" className="veqsio-btn-secondary" disabled={busy || !site || !email || !token} onClick={() => void loadSpaces()}>{tr('Load spaces')}</button>
              {spaces.length > 0 && (
                <label className="text-sm font-medium block">{tr('Space')}
                  <select className={input} value={spaceKey} disabled={busy} onChange={(e) => { setSpaceKey(e.target.value); setResult(null) }}>
                    {spaces.map((s) => <option key={s.key} value={s.key}>{s.name} ({s.key})</option>)}
                  </select>
                </label>
              )}
            </>
          )}
          <label className="text-sm font-medium block">{tr('Project key (empty: workspace pages)')}
            <input className={input} value={projectKey} disabled={busy} maxLength={50} onChange={(e) => { setProjectKey(e.target.value.toUpperCase()); setResult(null) }} />
          </label>
          <div className="flex gap-2 items-center">
            <button type="button" className="veqsio-btn-secondary" disabled={!ready || busy} onClick={() => void run(true)}>{tr('Preview')}</button>
            <button type="button" className="veqsio-btn-primary" disabled={!ready || busy} onClick={() => void run(false)}>{tr('Import')}</button>
            {sessionId !== null && <button type="button" className="veqsio-btn-secondary" onClick={() => void post(`/sessions/${sessionId}/cancel`, {}).catch(() => {})}>{tr('Cancel')}</button>}
          </div>
          {busy && <p className="text-sm text-[var(--text-secondary)]" role="status">{status}</p>}
          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        </section>

        {report && (
          <section className="space-y-3 border-t border-[var(--border-default)] pt-4" aria-live="polite">
            <h2 className="text-heading-3">{result!.dryRun ? tr('Preview') : result!.status === 'cancelled' ? tr('Import cancelled') : tr('Import finished')}</h2>
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              {counts.map(([label, n]) => <div key={label} className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">{label}</dt><dd className="font-semibold">{n}</dd></div>)}
            </dl>
            {result!.dryRun && report.titles.length > 0 && <p className="text-sm text-[var(--text-secondary)]">{report.titles.join(' · ')}{report.pages > report.titles.length ? ' …' : ''}</p>}
            {report.notes.length > 0 && <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5">{report.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
            {report.warnings.length > 0 && (
              <div>
                <h3 className="text-sm font-medium">{tr('Warnings')} ({report.warningCount})</h3>
                <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5 max-h-56 overflow-auto">{report.warnings.map((w, i) => <li key={i}><strong>{w.page}</strong>: {w.message}</li>)}</ul>
              </div>
            )}
            {report.skippedFiles.length > 0 && (
              <div>
                <h3 className="text-sm font-medium">{tr('Files that stay in the old wiki')} ({report.skippedFiles.length})</h3>
                <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5 max-h-40 overflow-auto">{report.skippedFiles.map((f, i) => <li key={i}>{f.page}: {f.file}</li>)}</ul>
              </div>
            )}
            {!result!.dryRun && <Link href="/pages" className="veqsio-btn-secondary inline-block text-sm">{tr('Open Pages')}</Link>}
          </section>
        )}
      </div>
    </AppLayout>
  )
}
