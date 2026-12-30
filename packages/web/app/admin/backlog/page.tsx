'use client'


import { ListSkeleton } from '@/components/skeleton'
import { getIntlLocale } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, AlertTriangle, Clock, UserX, Flag, Copy, Sparkles, CalendarCheck } from 'lucide-react'
import { AppLayout } from '@/components/app-layout'
import { PageHeader } from '@/components/page-header'
import Link from 'next/link'

interface BacklogIssue {
  id: number
  issueKey: string
  summary: string
  projectKey: string
  updatedAt: string
  daysIdle: number
}

interface DuplicateCluster {
  issues: Array<{ id: number; issueKey: string; summary: string; projectKey: string }>
}

interface BacklogReport {
  generatedAt: string
  totalOpen: number
  stale: BacklogIssue[]
  noAssignee: BacklogIssue[]
  noPriority: BacklogIssue[]
  potentialDuplicates: DuplicateCluster[]
  aiInsights: string | null
  settings: { staleDays: number }
}

interface SprintSuggestion {
  issueKey: string
  reason: string
}

function IssueTable({ issues, label }: { issues: BacklogIssue[]; label: string }) {
  const { tr } = useI18n()
  if (issues.length === 0) return <p className="text-sm text-[var(--text-secondary)] py-2">{tr('None found.')}</p>
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr className="text-left text-[var(--text-secondary)] border-b border-[var(--surface-3)]">
            <th scope="col" className="py-2 pr-3 font-medium">{tr('Key')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{tr('Summary')}</th>
            <th scope="col" className="hidden sm:table-cell py-2 pr-3 font-medium">{tr('Project')}</th>
            <th scope="col" className="py-2 font-medium">{tr('Idle days')}</th>
          </tr>
        </thead>
        <tbody>
          {issues.slice(0, 50).map((issue) => (
            <tr key={issue.id} className="border-b border-[var(--surface-3)] hover:bg-[var(--surface-1)]">
              <td className="py-1.5 pr-3">
                <Link href={`/issues/${issue.issueKey}`} className="font-mono whitespace-nowrap text-[var(--brand-500)] hover:underline">{issue.issueKey}</Link>
              </td>
              <td className="py-1.5 pr-3 sm:max-w-sm sm:truncate" title={issue.summary}>{issue.summary}</td>
              <td className="hidden sm:table-cell py-1.5 pr-3 text-[var(--text-secondary)]">{issue.projectKey}</td>
              <td className="py-1.5">
                <span className={`rounded px-1.5 py-0.5 text-xs ${issue.daysIdle > 180 ? 'bg-red-100 text-red-800' : issue.daysIdle > 90 ? 'bg-amber-100 text-amber-800' : 'bg-[var(--surface-2)] text-[var(--text-secondary)]'}`}>
                  {issue.daysIdle}d
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {issues.length > 50 && <p className="text-xs text-[var(--text-tertiary)] mt-1">{tr('Showing first 50 of')} {issues.length}</p>}
    </div>
  )
}

function DuplicateList({ clusters }: { clusters: DuplicateCluster[] }) {
  const { tr } = useI18n()
  if (clusters.length === 0) return <p className="text-sm text-[var(--text-secondary)] py-2">{tr('No potential duplicates found.')}</p>
  return (
    <ul className="space-y-3">
      {clusters.map((cluster, i) => (
        <li key={i} className="rounded border border-[var(--surface-3)] p-3 space-y-1.5">
          {cluster.issues.map((issue) => (
            <div key={issue.id} className="flex items-start gap-2">
              <Link href={`/issues/${issue.issueKey}`} className="font-mono text-xs text-[var(--brand-500)] hover:underline shrink-0">{issue.issueKey}</Link>
              <span className="text-sm">{issue.summary}</span>
              <span className="text-xs text-[var(--text-tertiary)] shrink-0">{issue.projectKey}</span>
            </div>
          ))}
        </li>
      ))}
    </ul>
  )
}

function SprintSuggestionsPanel() {
  const { tr } = useI18n()
  const [projectKey, setProjectKey] = useState('')
  const [submitted, setSubmitted] = useState('')

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ['admin', 'sprint-suggestions', submitted],
    enabled: !!submitted,
    queryFn: async () => {
      const res = await fetch(`/rest/api/2/admin/backlog/sprint-suggestions?projectKey=${encodeURIComponent(submitted)}`, { credentials: 'include' })
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.errorMessages?.[0] ?? res.statusText) }
      return (await res.json()) as { suggestions: SprintSuggestion[]; candidateCount: number; generatedAt: string }
    },
  })

  return (
    <section className="veqsio-card p-4 space-y-3" aria-labelledby="sprint-h">
      <h2 id="sprint-h" className="text-heading-3 flex items-center gap-2">
        <CalendarCheck className="w-4 h-4" aria-hidden />
        {tr('AI sprint suggestions')}
        <span className="rounded-full bg-[var(--brand-50)] text-[var(--brand-700)] text-xs px-2 py-0.5 font-medium">AI</span>
      </h2>
      <p className="text-sm text-[var(--text-secondary)]">{tr('Enter a project key to get AI-powered suggestions for the next sprint based on priority, customer impact and time in backlog.')}</p>
      <div className="flex gap-2">
        <input
          className="veqsio-input w-40 font-mono uppercase"
          placeholder="PROJ"
          value={projectKey}
          onChange={(e) => setProjectKey(e.target.value.toUpperCase())}
          onKeyDown={(e) => e.key === 'Enter' && projectKey && setSubmitted(projectKey)}
          aria-label={tr('Project key')}
        />
        <button
          className="veqsio-btn-primary flex items-center gap-2"
          onClick={() => projectKey && setSubmitted(projectKey)}
          disabled={!projectKey || isFetching}
        >
          <Sparkles className="w-4 h-4" aria-hidden />
          {tr('Suggest')}
        </button>
      </div>
      {isLoading && <ListSkeleton />}
      {error && <p role="alert" className="text-sm text-[var(--error)]">{(error as Error).message}</p>}
      {data && (
        <div className="space-y-2">
          <p className="text-xs text-[var(--text-tertiary)]">{tr('From')} {data.candidateCount} {tr('open issues')} · {tr('Generated')} {new Date(data.generatedAt).toLocaleString(getIntlLocale())}</p>
          {data.suggestions.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)]">{tr('No suggestions (backlog may be empty or AI not configured).')}</p>
          ) : (
            <ol className="space-y-2">
              {data.suggestions.map((s, i) => (
                <li key={s.issueKey} className="flex items-start gap-3 text-sm">
                  <span className="w-5 h-5 rounded-full bg-[var(--brand-500)] text-white text-xs flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
                  <div>
                    <Link href={`/issues/${s.issueKey}`} className="font-mono text-[var(--brand-500)] hover:underline font-medium">{s.issueKey}</Link>
                    <span className="text-[var(--text-secondary)] ml-2">{s.reason}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  )
}

export default function BacklogHealthPage() {
  const { tr } = useI18n()
  const [tab, setTab] = useState<'stale' | 'unassigned' | 'nopriority' | 'duplicates'>('stale')

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['admin', 'backlog-report'],
    queryFn: async () => {
      const res = await fetch('/rest/api/2/admin/backlog/report', { credentials: 'include' })
      if (!res.ok) throw new Error(res.status === 403 ? tr('System administrator rights are required') : res.statusText)
      return (await res.json()) as BacklogReport
    },
  })

  const TABS: Array<{ id: typeof tab; label: string; icon: typeof Clock; count: number }> = [
    { id: 'stale', label: tr('Stale'), icon: Clock, count: data?.stale.length ?? 0 },
    { id: 'unassigned', label: tr('Unassigned'), icon: UserX, count: data?.noAssignee.length ?? 0 },
    { id: 'nopriority', label: tr('No priority'), icon: Flag, count: data?.noPriority.length ?? 0 },
    { id: 'duplicates', label: tr('Potential duplicates'), icon: Copy, count: data?.potentialDuplicates.length ?? 0 },
  ]

  return (
    <AppLayout>
      <div className="space-y-5">
        <PageHeader
          title={tr('Backlog Health')}
          description={tr('Open issues that may need attention: stale items, missing assignments, missing priorities and potential duplicates. The report runs automatically every week.')}
          actions={
            <button className="veqsio-btn-secondary flex items-center gap-2" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} aria-hidden />
              {tr('Refresh')}
            </button>
          }
        />

        {isLoading && <ListSkeleton />}
        {error && <p role="alert" className="text-[var(--error)]">{(error as Error).message}</p>}

        {data && (
          <>
            <div className="veqsio-card p-4 flex flex-wrap gap-6 text-sm">
              <div><span className="text-2xl font-bold">{data.totalOpen}</span> <span className="text-[var(--text-secondary)]">{tr('open issues')}</span></div>
              <div className="flex items-center gap-1 text-amber-700"><AlertTriangle className="w-4 h-4" aria-hidden /><strong>{data.stale.length}</strong> {tr('stale >{staleDays}d', { staleDays: data.settings.staleDays })}</div>
              <div className="flex items-center gap-1 text-[var(--text-secondary)]"><UserX className="w-4 h-4" aria-hidden /><strong>{data.noAssignee.length}</strong> {tr('unassigned')}</div>
              <div className="flex items-center gap-1 text-[var(--text-secondary)]"><Flag className="w-4 h-4" aria-hidden /><strong>{data.noPriority.length}</strong> {tr('without priority')}</div>
              <div className="flex items-center gap-1 text-[var(--text-secondary)]"><Copy className="w-4 h-4" aria-hidden /><strong>{data.potentialDuplicates.length}</strong> {tr('duplicate group(s)')}</div>
            </div>

            <div className="flex gap-1 overflow-x-auto border-b border-[var(--surface-3)]">
              {TABS.map(({ id, label, icon: Icon, count }) => (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap px-4 py-2 text-sm -mb-px border-b-2 transition-colors ${tab === id ? 'border-[var(--brand-500)] text-[var(--brand-600)] font-medium' : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
                >
                  <Icon className="w-4 h-4" aria-hidden />
                  {label}
                  {count > 0 && <span className="rounded-full bg-[var(--surface-2)] px-1.5 py-0.5 text-xs">{count}</span>}
                </button>
              ))}
            </div>

            <div className="pt-1">
              {tab === 'stale' && <IssueTable issues={data.stale} label={tr('Stale issues')} />}
              {tab === 'unassigned' && <IssueTable issues={data.noAssignee} label={tr('Unassigned issues')} />}
              {tab === 'nopriority' && <IssueTable issues={data.noPriority} label={tr('Issues without priority')} />}
              {tab === 'duplicates' && <DuplicateList clusters={data.potentialDuplicates} />}
            </div>

            {data.aiInsights && (
              <section className="rounded border border-[var(--brand-200)] bg-[var(--brand-50)] p-4 space-y-1" aria-labelledby="ai-insights-h">
                <h2 id="ai-insights-h" className="text-sm font-medium text-[var(--brand-700)] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" aria-hidden />
                  {tr('AI insights')}
                </h2>
                <p className="text-sm text-[var(--brand-900)] whitespace-pre-wrap">{data.aiInsights}</p>
              </section>
            )}

            <p className="text-xs text-[var(--text-tertiary)]">{tr('Generated')} {new Date(data.generatedAt).toLocaleString(getIntlLocale())}</p>
          </>
        )}

        <SprintSuggestionsPanel />
      </div>
    </AppLayout>
  )
}
