import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PublicShell } from '@/components/public-shell'
import { RichText } from '@/components/rich-text'
import { publicConfig, plainSummary } from '@/lib/public-api'
import { publicPage } from '@/lib/public-pages'

type Props = { params: Promise<{ key: string; id: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { key, id } = await params
  const cfg = await publicConfig()
  const data = cfg.enabled ? await publicPage(key, id) : null
  if (!data) return { title: 'Not found', robots: { index: false } }
  const title = `${data.title} · ${data.project.name}`
  const description = plainSummary(data.body) || `A page of ${data.project.name}.`
  return {
    title,
    description,
    robots: cfg.indexing === 'none' || !data.indexable ? { index: false, follow: false } : { index: true, follow: true },
    alternates: cfg.baseUrl ? { canonical: `${cfg.baseUrl}/p/${data.project.key}/pages/${data.id}` } : undefined,
    openGraph: { title, description, type: 'article', siteName: cfg.siteName, modifiedTime: data.updated },
  }
}

export default async function PublicWikiPage({ params }: Props) {
  const { key, id } = await params
  const cfg = await publicConfig()
  const data = cfg.enabled ? await publicPage(key, id) : null
  if (!data) notFound()
  const base = `/p/${data.project.key}`
  return (
    <PublicShell siteName={cfg.siteName}>
      <nav aria-label="Breadcrumb" className="text-body-sm text-[var(--text-secondary)]">
        <Link href={base} className="hover:underline">{data.project.name}</Link> / <Link href={`${base}/pages`} className="hover:underline">Pages</Link>
        {data.ancestors.map((a) => <span key={a.id}> / <Link href={`${base}/pages/${a.id}`} className="hover:underline">{a.title}</Link></span>)}
      </nav>
      <article className="mt-3">
        <h1 className="text-heading-1 break-words">{data.title}</h1>
        <p className="mt-1 text-caption text-[var(--text-tertiary)]">Updated <time dateTime={data.updated}>{data.updated.slice(0, 10)}</time></p>
        <RichText className="pages-body mt-6" value={data.body} />
      </article>
      {data.children.length > 0 && (
        <nav aria-labelledby="child-pages" className="mt-10">
          <h2 id="child-pages" className="text-heading-3 mb-2">Pages below</h2>
          <ul className="space-y-1">{data.children.map((c) => <li key={c.id}><Link href={`${base}/pages/${c.id}`} className="text-[var(--brand-600)] hover:underline">{c.title}</Link></li>)}</ul>
        </nav>
      )}
    </PublicShell>
  )
}
