'use client'

import { getIntlLocale } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { useEffect, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { X, Sparkles, ExternalLink } from 'lucide-react'
import Link from 'next/link'
import { Spinner } from '@/components/spinner'

interface AskIssue {
  issueKey: string
  summary: string
  projectKey: string
  status: string
  statusCategory: string
  priority: string | null
  assignee: string | null
  updatedAt: string
}

interface AskResult {
  explanation: string
  issues: AskIssue[]
  total: number
}

function StatusDot({ category }: { category: string }) {
  const cls =
    category === 'done' ? 'bg-green-500' :
    category === 'in-progress' ? 'bg-blue-500' :
    'bg-[var(--surface-3)]'
  return <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${cls}`} aria-hidden />
}

export function AskVeqsioModal({ onClose }: { onClose: () => void }) {
  const { tr } = useI18n()
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const { mutate, data, isPending, error, reset } = useMutation<AskResult, Error, string>({
    mutationFn: async (q) => {
      const res = await fetch('/rest/api/2/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ query: q }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.errorMessages?.[0] ?? res.statusText)
      }
      return res.json()
    },
  })

  function submit() {
    if (!query.trim() || isPending) return
    reset()
    mutate(query.trim())
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-50 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tr('Ask Veqsio')}
        className="fixed left-1/2 top-24 -translate-x-1/2 w-full max-w-2xl z-50 veqsio-modal-panel rounded-xl shadow-2xl flex flex-col max-h-[80vh]"
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--surface-3)]">
          <Sparkles className="w-5 h-5 text-[var(--brand-500)] shrink-0" aria-hidden />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder={tr('Ask anything about your issues…')}
            className="flex-1 bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none text-base"
          />
          {isPending && <Spinner className="w-4 h-4 shrink-0" />}
          <button onClick={onClose} className="veqsio-btn-ghost p-1 shrink-0" aria-label={tr('Close')}>
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-4 pb-4">
          {!data && !error && !isPending && (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-[var(--text-secondary)]">{tr('Examples:')}</p>
              {[
                tr('High priority bugs not updated in 2 weeks'),
                tr('Open issues assigned to me'),
                tr('Unassigned tasks created this week'),
              ].map((ex) => (
                <button
                  key={ex}
                  onClick={() => { setQuery(ex); setTimeout(submit, 0) }}
                  className="block w-full text-left px-3 py-1.5 rounded hover:bg-[var(--surface-2)] text-sm text-[var(--text-secondary)] transition-colors"
                >
                  &ldquo;{ex}&rdquo;
                </button>
              ))}
            </div>
          )}

          {error && (
            <p role="alert" className="mt-4 text-sm text-[var(--error)]">{(error as Error).message}</p>
          )}

          {data && (
            <div className="mt-3 space-y-3">
              {data.explanation && (
                <p className="text-sm text-[var(--text-secondary)] flex items-start gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 mt-0.5 text-[var(--brand-500)] shrink-0" aria-hidden />
                  {data.explanation}
                </p>
              )}
              {data.issues.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)] py-4 text-center">{tr('No matching issues found.')}</p>
              ) : (
                <>
                  <ul className="divide-y divide-[var(--surface-3)]">
                    {data.issues.map((issue) => (
                      <li key={issue.issueKey} className="py-2 flex items-start gap-3">
                        <StatusDot category={issue.statusCategory} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Link
                              href={`/issues/${issue.issueKey}`}
                              onClick={onClose}
                              className="font-mono text-sm text-[var(--brand-500)] hover:underline font-medium shrink-0"
                            >
                              {issue.issueKey}
                            </Link>
                            {issue.priority && (
                              <span className="text-xs text-[var(--text-tertiary)]">{issue.priority}</span>
                            )}
                            {issue.assignee && (
                              <span className="text-xs text-[var(--text-tertiary)]">{issue.assignee}</span>
                            )}
                          </div>
                          <p className="text-sm truncate text-[var(--text-primary)]">{issue.summary}</p>
                          <p className="text-xs text-[var(--text-tertiary)]">
                            {issue.projectKey} · {issue.status} · {new Date(issue.updatedAt).toLocaleDateString(getIntlLocale())}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {data.total > data.issues.length && (
                    <p className="text-xs text-[var(--text-tertiary)] text-center">{tr('Showing top {n} results', { n: data.issues.length })}</p>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer hint */}
        <div className="px-4 py-2 border-t border-[var(--surface-3)] text-xs text-[var(--text-tertiary)] flex items-center justify-between">
          <span>{tr('Powered by AI · only shows issues you can see')}</span>
          <kbd className="veqsio-kbd">Esc</kbd>
        </div>
      </div>
    </>
  )
}
