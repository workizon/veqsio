'use client'

import { useI18n } from '@/hooks/use-i18n'

interface SkeletonProps {
  className?: string
}

export function Skeleton({ className = '' }: SkeletonProps) {
  return (
    <div
      className={`animate-pulse bg-[var(--surface-2)] rounded ${className}`}
      style={{
        backgroundImage: 'linear-gradient(90deg, var(--surface-2) 0%, var(--surface-3) 50%, var(--surface-2) 100%)',
        backgroundSize: '200% 100%',
        animation: 'shimmer 1.5s infinite',
      }}
    />
  )
}

export function IssueCardSkeleton() {
  return (
    <div className="veqsio-card space-y-3">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-5 w-14 rounded-full" />
      </div>
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-3/4" />
      <div className="flex items-center justify-between">
        <Skeleton className="h-5 w-20 rounded-full" />
        <Skeleton className="h-6 w-6 rounded-full" />
      </div>
    </div>
  )
}

export function TableRowSkeleton() {
  return (
    <div className="veqsio-table-row">
      <div className="flex items-center gap-4">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-4 flex-1" />
        <Skeleton className="h-5 w-20 rounded-full" />
        <Skeleton className="h-5 w-20 rounded-full" />
        <Skeleton className="h-5 w-24 rounded-full" />
        <Skeleton className="h-6 w-6 rounded-full" />
      </div>
    </div>
  )
}

/* Placeholders in the shape of the content that is coming, so nothing moves when it arrives. */

function Loading({ className, children }: { className?: string; children: React.ReactNode }) {
  const { tr } = useI18n()
  return <div role="status" aria-label={tr('Loading…')} className={className}>{children}</div>
}

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Loading className="veqsio-card !p-0 w-full divide-y divide-[var(--surface-3)]">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3.5">
          <Skeleton className="h-4 w-16 shrink-0" />
          <Skeleton className={`h-4 ${['w-1/2', 'w-2/5', 'w-1/3'][i % 3]}`} />
          <Skeleton className="h-5 w-20 ml-auto shrink-0 rounded-full" />
        </div>
      ))}
    </Loading>
  )
}

export function CardGridSkeleton({ cards = 6 }: { cards?: number }) {
  return (
    <Loading className="grid w-full gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="veqsio-card space-y-3">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ))}
    </Loading>
  )
}

/** Charts, calendars, timelines: one large area. */
export function BlockSkeleton() {
  return <Loading className="w-full"><Skeleton className="h-80 w-full" /></Loading>
}

/** A whole page whose title is not known yet. */
export function PageSkeleton() {
  return (
    <div className="space-y-6 w-full">
      <Skeleton className="h-8 w-64" />
      <ListSkeleton />
    </div>
  )
}
