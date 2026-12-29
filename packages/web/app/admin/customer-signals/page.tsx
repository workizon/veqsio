'use client'


import { ListSkeleton } from '@/components/skeleton'
import { getIntlLocale } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, AlertTriangle, Building2, TrendingUp } from 'lucide-react'
import { AppLayout } from '@/components/app-layout'
import { PageHeader } from '@/components/page-header'
import Link from 'next/link'

interface TopIssue {
  issueKey: string
  summary: string
  projectKey: string
  customerCount: number
}

interface CustomerRow {
  customerId: number
  name: string
  importance: number
  openIssueCount: number
}

interface CustomerSignalsData {
  generatedAt: string
  topIssues: TopIssue[]
  atRisk: CustomerRow[]
  topCustomers: CustomerRow[]
}

const IMPORTANCE_LABEL: Record<number, { label: string; cls: string }> = {
  5: { label: 'Critical', cls: 'bg-red-100 text-red-800' },
  4: { label: 'High', cls: 'bg-amber-100 text-amber-800' },
  3: { label: 'Medium', cls: 'bg-[var(--surface-2)] text-[var(--text-secondary)]' },
  2: { label: 'Low', cls: 'bg-[var(--surface-2)] text-[var(--text-tertiary)]' },
  1: { label: 'Minimal', cls: 'bg-[var(--surface-2)] text-[var(--text-tertiary)]' },
}

function ImportanceBadge({ importance }: { importance: number }) {
  const s = IMPORTANCE_LABEL[importance] ?? IMPORTANCE_LABEL[3]
  return <span className={`rounded px-1.5 py-0.5 text-xs ${s.cls}`}>{s.label}</span>
}

export default function CustomerSignalsPage() {
  const { tr } = useI18n()

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['admin', 'customer-signals'],
    queryFn: async () => {
      const res = await fetch('/rest/api/2/admin/customer-signals', { credentials: 'include' })
      if (!res.ok) throw new Error(res.status === 403 ? tr('System administrator rights are required') : res.statusText)
      return (await res.json()) as CustomerSignalsData
    },
  })

  return (
    <AppLayout>
      <div className="space-y-5">
        <PageHeader
          title={tr('Customer Signal Intelligence')}
          description={tr('Open issues with the most customer impact, customers at risk (linked to multiple high-priority open issues), and the top customers by open issue count.')}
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
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Top issues by customer count */}
            <section className="veqsio-card min-w-0 p-4 space-y-3 lg:col-span-2" aria-labelledby="top-issues-h">
              <h2 id="top-issues-h" className="text-heading-3 flex items-center gap-2">
                <TrendingUp className="w-4 h-4" aria-hidden />
                {tr('Top issues by customer count')}
              </h2>
              {data.topIssues.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">{tr('No customer-linked open issues found. Link customers to issues using the Customers panel on an issue.')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-[var(--text-secondary)] border-b border-[var(--surface-3)]">
                        <th scope="col" className="py-2 pr-3 font-medium">{tr('Issue')}</th>
                        <th scope="col" className="py-2 pr-3 font-medium">{tr('Summary')}</th>
                        <th scope="col" className="py-2 font-medium text-right">{tr('Customers')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topIssues.map((issue) => (
                        <tr key={issue.issueKey} className="border-b border-[var(--surface-3)] hover:bg-[var(--surface-1)]">
                          <td className="py-1.5 pr-3">
                            <Link href={`/issues/${issue.issueKey}`} className="font-mono whitespace-nowrap text-[var(--brand-500)] hover:underline">{issue.issueKey}</Link>
                          </td>
                          <td className="py-1.5 pr-3 sm:max-w-xs sm:truncate" title={issue.summary}>{issue.summary}</td>
                          <td className="py-1.5 text-right">
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${issue.customerCount >= 5 ? 'bg-red-100 text-red-800' : issue.customerCount >= 3 ? 'bg-amber-100 text-amber-800' : 'bg-[var(--brand-50)] text-[var(--brand-700)]'}`}>
                              {issue.customerCount}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Customers at risk + top customers */}
            <div className="space-y-4">
              <section className="veqsio-card p-4 space-y-3" aria-labelledby="at-risk-h">
                <h2 id="at-risk-h" className="text-heading-3 flex items-center gap-2 text-amber-700">
                  <AlertTriangle className="w-4 h-4" aria-hidden />
                  {tr('Customers at risk')}
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">{tr('Linked to 2+ open high-priority issues.')}</p>
                {data.atRisk.length === 0 ? (
                  <p className="text-sm text-[var(--text-secondary)]">{tr('No customers at risk.')}</p>
                ) : (
                  <ul className="space-y-2">
                    {data.atRisk.map((c) => (
                      <li key={c.customerId} className="flex items-center justify-between gap-2 text-sm">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Building2 className="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" aria-hidden />
                          <span className="truncate font-medium">{c.name}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <ImportanceBadge importance={c.importance} />
                          <span className="text-xs text-[var(--text-secondary)]">{c.openIssueCount} {tr('issues')}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="veqsio-card p-4 space-y-3" aria-labelledby="top-customers-h">
                <h2 id="top-customers-h" className="text-heading-3 flex items-center gap-2">
                  <Building2 className="w-4 h-4" aria-hidden />
                  {tr('Top customers by open issues')}
                </h2>
                {data.topCustomers.length === 0 ? (
                  <p className="text-sm text-[var(--text-secondary)]">{tr('No data yet.')}</p>
                ) : (
                  <ul className="space-y-2">
                    {data.topCustomers.map((c) => (
                      <li key={c.customerId} className="flex items-center justify-between gap-2 text-sm">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Building2 className="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" aria-hidden />
                          <span className="truncate">{c.name}</span>
                        </div>
                        <span className="text-xs text-[var(--text-secondary)] shrink-0">{c.openIssueCount} {tr('issues')}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        )}

        {data && <p className="text-xs text-[var(--text-tertiary)]">{tr('Generated')} {new Date(data.generatedAt).toLocaleString(getIntlLocale())}</p>}
      </div>
    </AppLayout>
  )
}
