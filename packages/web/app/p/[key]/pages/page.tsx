import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PublicShell } from '@/components/public-shell'
import { publicConfig } from '@/lib/public-api'
import { publicPageList, type PublicPageRow } from '@/lib/public-pages'

type Props = { params: Promise<{ key: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { key } = await params
  const cfg = await publicConfig()
  const data = cfg.enabled ? await publicPageList(key) : null
  if (!data) return { title: 'Not found', robots: { index: false } }
  return {
    title: `Pages · ${data.project.name} · ${cfg.siteName}`,
    robots: cfg.indexing === 'none' || !data.indexable ? { index: false, follow: false } : { index: true, follow: true },
    alternates: cfg.baseUrl ? { canonical: `${cfg.baseUrl}/p/${data.project.key}/pages` } : undefined,
  }
}

export default async function PublicPages({ params }: Props) {
  const { key } = await params
  const cfg = await publicConfig()
  const data = cfg.enabled ? await publicPageList(key) : null
  if (!data) notFound()
  const base = `/p/${data.project.key}`
  const list = (parent: number | null, depth: number): React.ReactNode => {
    const rows = data.pages.filter((p: PublicPageRow) => p.parentId === parent)
    if (!rows.length || depth > 20) return null
    return (
      <ul className={depth ? 'ml-5' : 'mt-4'}>
        {rows.map((p) => (
          <li key={p.id} className="py-1">
            <Link href={`${base}/pages/${p.id}`} className="text-[var(--brand-600)] hover:underline">{p.title}</Link>
            {list(p.id, depth + 1)}
          </li>
        ))}
      </ul>
    )
  }
  return (
    <PublicShell siteName={cfg.siteName}>
      <nav aria-label="Breadcrumb" className="text-body-sm text-[var(--text-secondary)]"><Link href="/p" className="hover:underline">Projects</Link> / <Link href={base} className="hover:underline">{data.project.key}</Link> / Pages</nav>
      <h1 className="text-heading-1 mt-2">{data.project.name}: pages</h1>
      {data.pages.length ? list(null, 0) : <p className="mt-4 text-[var(--text-secondary)]">No published pages.</p>}
    </PublicShell>
  )
}
