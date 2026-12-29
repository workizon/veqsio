'use client'

import { ListSkeleton } from '@/components/skeleton'
import { getIntlLocale } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { AppLayout } from '@/components/app-layout'
import { PageHeader } from '@/components/page-header'
import { toast } from '@/components/toast'
import { confirmDialog } from '@/components/dialogs'
import { useProjects } from '@/hooks/use-project-admin'

interface Summary { total: number; pending: number; keep: number; revoke: number; complete: boolean; overdue: boolean }
interface ReviewRow { id: number; title: string; project: { key: string; name: string }; status: 'open' | 'closed'; dueDate: string | null; createdAt: string; summary: Summary }
interface Item { id: number; username: string; displayName: string; active: boolean; permissions: Array<{ name: string; via: string[] }>; decision: 'pending' | 'keep' | 'revoke'; comment: string | null; decidedBy: string | null; decidedAt: string | null }
interface Detail extends Omit<ReviewRow, 'summary'> { summary: Summary; items: Item[] }

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.errorMessages?.[0] || String(r.status))
  return data as T
}

/** Access review campaigns: a snapshot of who holds access to a project, and a keep / revoke decision for each person. */
export default function AccessReviewsPage() {
  const { tr } = useI18n()
  const qc = useQueryClient()
  const projects = useProjects()
  const [openId, setOpenId] = useState<number | null>(null)
  const [projectKey, setProjectKey] = useState('')
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const date = (s: string | null) => (s ? new Date(s).toLocaleDateString(getIntlLocale()) : '')

  const list = useQuery({ queryKey: ['access-reviews'], queryFn: () => call<{ reviews: ReviewRow[] }>('/rest/api/2/admin/access-reviews') })
  const detail = useQuery({ queryKey: ['access-reviews', openId], enabled: openId !== null, queryFn: () => call<Detail>(`/rest/api/2/admin/access-reviews/${openId}`) })
  const refresh = () => { qc.invalidateQueries({ queryKey: ['access-reviews'] }) }
  const fail = (e: unknown) => toast(tr((e as Error).message), 'error')

  const create = useMutation({
    mutationFn: () => call<{ id: number; people: number }>('/rest/api/2/admin/access-reviews', { method: 'POST', body: JSON.stringify({ projectKey, title, dueDate: due || undefined }) }),
    onSuccess: (r) => { setTitle(''); setDue(''); refresh(); setOpenId(r.id) },
    onError: fail,
  })
  const decide = useMutation({
    mutationFn: (v: { itemId: number; decision: 'keep' | 'revoke'; comment?: string }) => call(`/rest/api/2/admin/access-reviews/${openId}/items/${v.itemId}`, { method: 'PUT', body: JSON.stringify({ decision: v.decision, comment: v.comment }) }),
    onSuccess: refresh, onError: fail,
  })
  const close = useMutation({
    mutationFn: () => call(`/rest/api/2/admin/access-reviews/${openId}/close`, { method: 'POST' }),
    onSuccess: refresh, onError: fail,
  })

  const d = detail.data
  const decisionLabel = { pending: tr('Not decided'), keep: tr('Keep'), revoke: tr('Revoke') }

  return (
    <AppLayout>
      <div className="space-y-4">
        <PageHeader title={tr('Access reviews')} />
        <p className="text-sm text-[var(--text-secondary)]">{tr('Start a review of one project: Veqsio records who has access today, and a reviewer decides for each person whether to keep or revoke it. Decisions are kept as a record; nothing is removed automatically, so act on the "Revoke" list in the project permissions.')}</p>

        <section className="veqsio-card p-4 space-y-3" aria-label={tr('Start a review')}>
          <h2 className="text-heading-3">{tr('Start a review')}</h2>
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate() }}>
            <label className="text-sm">{tr('Project')}<br />
              <select className="veqsio-input" value={projectKey} onChange={(e) => setProjectKey(e.target.value)} required>
                <option value="">{tr('Choose a project')}</option>
                {(projects.data ?? []).map((p) => <option key={p.key} value={p.key}>{p.key} · {p.name}</option>)}
              </select>
            </label>
            <label className="text-sm">{tr('Title')}<br /><input className="veqsio-input w-72" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} required placeholder={tr('Quarterly access review')} /></label>
            <label className="text-sm">{tr('Due date')}<br /><input type="date" className="veqsio-input" value={due} onChange={(e) => setDue(e.target.value)} /></label>
            <button type="submit" className="veqsio-btn-primary" disabled={create.isPending || !projectKey || !title.trim()}>{tr('Start')}</button>
          </form>
        </section>

        <section className="veqsio-card p-4 space-y-2" aria-label={tr('Reviews')}>
          {list.isLoading && <ListSkeleton />}
          {list.data && list.data.reviews.length === 0 && <p className="text-sm text-[var(--text-secondary)]">{tr('No reviews yet.')}</p>}
          {list.data && list.data.reviews.length > 0 && (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[var(--text-secondary)]"><th className="py-1">{tr('Review')}</th><th>{tr('Project')}</th><th>{tr('Decided')}</th><th>{tr('Due')}</th><th>{tr('Status')}</th></tr></thead>
              <tbody>
                {list.data.reviews.map((r) => (
                  <tr key={r.id} className="border-t border-[var(--surface-3)] cursor-pointer hover:bg-[var(--surface-2)]" onClick={() => setOpenId(r.id)}>
                    <td className="py-1.5"><button type="button" className="text-[var(--brand-500)] hover:underline text-left" onClick={() => setOpenId(r.id)}>{r.title}</button></td>
                    <td>{r.project.key}</td>
                    <td>{r.summary.total - r.summary.pending}/{r.summary.total}</td>
                    <td className={r.summary.overdue ? 'text-[var(--error)]' : ''}>{date(r.dueDate)}{r.summary.overdue ? ` · ${tr('overdue')}` : ''}</td>
                    <td>{r.status === 'open' ? tr('Open') : tr('Closed')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {openId !== null && (
          <section className="veqsio-card p-4 space-y-3" aria-label={tr('Review')}>
            {detail.isLoading && <ListSkeleton />}
            {d && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-heading-3">{d.title} <span className="text-sm font-normal text-[var(--text-secondary)]">· {d.project.key}</span></h2>
                  <span className="text-sm text-[var(--text-secondary)]">{tr('{n} of {total} decided', { n: d.summary.total - d.summary.pending, total: d.summary.total })} · {tr('keep')} {d.summary.keep} · {tr('revoke')} {d.summary.revoke}</span>
                  <a className="veqsio-btn-ghost ml-auto" href={`/rest/api/2/admin/access-reviews/${d.id}?format=csv`}><Download className="w-4 h-4" aria-hidden /> {tr('Decision log (CSV)')}</a>
                  {d.status === 'open' && (
                    <button type="button" className="veqsio-btn-secondary" disabled={close.isPending} onClick={async () => {
                      if (d.summary.pending > 0 && !(await confirmDialog({ message: tr('{n} people are not decided yet. Close the review anyway?', { n: d.summary.pending }), confirmLabel: tr('Close review') }))) return
                      close.mutate()
                    }}>{tr('Close review')}</button>
                  )}
                  {d.status === 'closed' && <span className="text-sm text-[var(--text-secondary)]">{tr('Closed')}</span>}
                </div>
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-[var(--text-secondary)]"><th className="py-1">{tr('Person')}</th><th>{tr('Access')}</th><th>{tr('Decision')}</th></tr></thead>
                  <tbody>
                    {d.items.map((i) => (
                      <tr key={i.id} className="border-t border-[var(--surface-3)] align-top">
                        <td className="py-1.5"><div className="font-medium">{i.displayName}</div><div className="text-xs text-[var(--text-tertiary)]">{i.username}{!i.active ? ` · ${tr('deactivated')}` : ''}</div></td>
                        <td className="text-xs">{i.permissions.map((p) => <div key={p.name}>{p.name} <span className="text-[var(--text-tertiary)]">({p.via.join(', ')})</span></div>)}</td>
                        <td>
                          {d.status === 'open' ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button type="button" className={i.decision === 'keep' ? 'veqsio-btn-primary' : 'veqsio-btn-secondary'} onClick={() => decide.mutate({ itemId: i.id, decision: 'keep', comment: i.comment ?? undefined })}>{tr('Keep')}</button>
                              <button type="button" className={i.decision === 'revoke' ? 'veqsio-btn-danger' : 'veqsio-btn-secondary'} onClick={() => decide.mutate({ itemId: i.id, decision: 'revoke', comment: i.comment ?? undefined })}>{tr('Revoke')}</button>
                              <input className="veqsio-input w-48" aria-label={tr('Comment')} placeholder={tr('Comment')} defaultValue={i.comment ?? ''} disabled={i.decision === 'pending'} onBlur={(e) => { if (i.decision !== 'pending' && e.target.value !== (i.comment ?? '')) decide.mutate({ itemId: i.id, decision: i.decision as 'keep' | 'revoke', comment: e.target.value }) }} />
                            </div>
                          ) : <span>{decisionLabel[i.decision]}{i.comment ? ` · ${i.comment}` : ''}</span>}
                          {i.decidedBy && <div className="text-xs text-[var(--text-tertiary)]">{i.decidedBy} · {date(i.decidedAt)}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </section>
        )}

        <section className="veqsio-card p-4 space-y-2" aria-label={tr('Other reports')}>
          <h2 className="text-heading-3">{tr('Other reports')}</h2>
          <ul className="text-sm list-disc pl-5 space-y-1">
            <li><a className="text-[var(--brand-500)] hover:underline" href="/rest/api/2/admin/reports/groups?format=csv">{tr('Groups and their members (CSV)')}</a></li>
            <li><a className="text-[var(--brand-500)] hover:underline" href="/rest/api/2/admin/reports/inactive-users?days=90&format=csv">{tr('Accounts with no activity for 90 days (CSV)')}</a></li>
            <li><a className="text-[var(--brand-500)] hover:underline" href="/rest/api/2/admin/reports/restricted-pages?format=csv">{tr('Pages with view or edit restrictions (CSV)')}</a></li>
            <li>{tr('Everything one person can reach: the user-access report of the API (/rest/api/2/admin/reports/user-access/ followed by the user id).')}</li>
          </ul>
        </section>
      </div>
    </AppLayout>
  )
}
