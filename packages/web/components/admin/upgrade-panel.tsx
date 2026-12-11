'use client'

import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useI18n } from '@/hooks/use-i18n'
import { toast } from '@/components/toast'
import { confirmDialog } from '@/components/dialogs'
import { Spinner } from '@/components/spinner'

interface UpgradeState {
  id: string | null
  version: string | null
  status: 'idle' | 'running' | 'succeeded' | 'failed' | 'rolled_back' | 'rollback_failed'
  step: string | null
  startedAt: string | null
  finishedAt: string | null
  error: string | null
  backup: string | null
  log: string[]
}
interface UpgradeView { configured: boolean; reachable?: boolean; state: UpgradeState | null }

const STEPS = ['preflight', 'backup', 'pull', 'migrate', 'restart', 'health'] as const

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.errorMessages?.[0] || String(r.status))
  return data as T
}

/**
 * "Back up and upgrade" for an administrator. The work is done by the separate updater service; this panel starts it and
 * shows its progress. While it runs the site is in maintenance mode and the API restarts, so a failed poll just means "reconnecting".
 */
export function UpgradePanel({ target, canUpgradeDirectly, hasImages }: { target: string; canUpgradeDirectly: boolean; hasImages: boolean }) {
  const { tr } = useI18n()
  const qc = useQueryClient()
  const view = useQuery({
    queryKey: ['admin', 'upgrade'],
    queryFn: () => call<UpgradeView>('/rest/api/2/admin/updates/upgrade'),
    refetchInterval: (q) => (q.state.data?.state?.status === 'running' || q.state.status === 'error' ? 3000 : false),
    retry: false,
  })
  const start = useMutation({
    mutationFn: () => call<{ id: string }>('/rest/api/2/admin/updates/upgrade', { method: 'POST', body: JSON.stringify({ version: target }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'upgrade'] }),
    onError: (e) => toast(tr((e as Error).message), 'error'),
  })
  const logRef = useRef<HTMLPreElement>(null)
  const s = view.data?.state ?? null
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }) }, [s?.log.length])

  const stepLabel: Record<string, string> = {
    preflight: tr('Checking the installation'), backup: tr('Backing up the database'), pull: tr('Downloading the new images'),
    migrate: tr('Migrating the database'), restart: tr('Starting the new version'), health: tr('Waiting for the new version to answer'),
    rollback: tr('Going back to the previous version'), done: tr('Done'),
  }

  const confirm = async () => {
    const ok = await confirmDialog({
      title: tr('Upgrade to {version}?', { version: target }),
      message: tr('Veqsio goes into maintenance mode, the database is backed up, then the new version is installed and started. If it does not start, the previous version is restored. Expect a few minutes without access for everybody except administrators.'),
      confirmLabel: tr('Back up and upgrade'),
    })
    if (ok) start.mutate()
  }

  if (view.isLoading) return <Spinner />
  const running = s?.status === 'running'
  const reconnecting = view.isError && !!s

  return (
    <div className="space-y-3 rounded-lg border border-[var(--surface-3)] p-4" aria-label={tr('Upgrade')}>
      {!view.data?.configured && (
        <p className="text-sm text-[var(--text-secondary)]">{tr('Upgrading from this page needs the updater service. Until it is set up, update with git pull and deploy.sh on the server (see docs/updates.md).')}</p>
      )}
      {view.data?.configured && view.data.reachable === false && <p role="alert" className="text-sm text-[var(--error)]">{tr('The updater service is not answering.')}</p>}

      {view.data?.configured && !running && (!s || s.status === 'idle' || s.version !== target || s.status === 'failed' || s.status === 'rolled_back' || s.status === 'rollback_failed') && (
        hasImages && canUpgradeDirectly ? (
          <button type="button" className="veqsio-btn-primary" disabled={start.isPending || view.data.reachable === false} onClick={confirm}>{tr('Back up and upgrade to {version}', { version: target })}</button>
        ) : (
          <p className="text-sm text-[var(--text-secondary)]">{!canUpgradeDirectly ? tr('This release needs an intermediate version first.') : tr('This release has to be installed by hand (git pull and deploy.sh).')}</p>
        )
      )}

      {running && s && (
        <div className="space-y-2" role="status" aria-live="polite">
          <p className="flex items-center gap-2 text-sm font-medium"><Spinner /> {tr('Upgrading to {version}', { version: s.version ?? target })}: {stepLabel[s.step ?? 'preflight'] ?? s.step}</p>
          <ol className="flex flex-wrap gap-1.5 text-xs">
            {STEPS.map((st) => (<li key={st} className={`rounded px-2 py-0.5 border ${st === s.step ? 'border-[var(--brand-500)] text-[var(--brand-500)]' : STEPS.indexOf(st) < STEPS.indexOf((s.step ?? 'preflight') as (typeof STEPS)[number]) ? 'border-green-300 text-green-700' : 'border-[var(--surface-4)] text-[var(--text-tertiary)]'}`}>{stepLabel[st]}</li>))}
          </ol>
          <p className="text-xs text-[var(--text-tertiary)]">{reconnecting ? tr('Reconnecting: the application restarts during an upgrade. This page continues by itself.') : tr('The site is in maintenance mode until this finishes.')}</p>
        </div>
      )}

      {s && s.status === 'succeeded' && s.version === target && (
        <p className="text-sm text-green-700">{tr('Upgraded to {version}.', { version: s.version })} <button type="button" className="underline" onClick={() => window.location.reload()}>{tr('Reload')}</button></p>
      )}
      {s && (s.status === 'failed' || s.status === 'rolled_back' || s.status === 'rollback_failed') && (
        <div role="alert" className="text-sm text-[var(--error)] space-y-1">
          <p>
            {s.status === 'failed' && tr('The upgrade failed before anything was changed. The running version is untouched.')}
            {s.status === 'rolled_back' && tr('The new version did not start, so the previous version was restored.')}
            {s.status === 'rollback_failed' && tr('The upgrade failed and the previous version could not be restored. Check the server now.')}
          </p>
          {s.error && <p className="text-xs break-words">{s.error}</p>}
          {s.backup && <p className="text-xs">{tr('Database backup kept at')} <code>{s.backup}</code></p>}
        </div>
      )}

      {s && s.log.length > 0 && (running || s.status !== 'idle') && (
        <details>
          <summary className="cursor-pointer text-xs text-[var(--text-secondary)]">{tr('Log')}</summary>
          <pre ref={logRef} className="mt-1 max-h-56 overflow-auto rounded bg-[var(--surface-2)] p-2 text-xs whitespace-pre-wrap">{s.log.slice(-60).join('\n')}</pre>
        </details>
      )}
    </div>
  )
}
