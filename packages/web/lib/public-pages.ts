import { headers } from 'next/headers'

/** Server-side access to the published wiki pages. Never cached, so that unpublishing shows at once. */
const API = (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3040').replace(/\/+$/, '')

export interface PublicPageRow { id: number; parentId: number | null; title: string; updated: string }
export interface PublicPageList { project: { key: string; name: string }; indexable: boolean; pages: PublicPageRow[] }
export interface PublicPage {
  project: { key: string; name: string }; indexable: boolean; id: number; title: string; body: string; updated: string
  ancestors: Array<{ id: number; title: string }>; children: Array<{ id: number; title: string }>
}

async function get<T>(path: string): Promise<T | null> {
  try {
    // the visitor's address goes along, so that all readers of the public wiki do not share one rate limit
    const forwarded = (await headers()).get('x-forwarded-for')
    const res = await fetch(`${API}${path}`, { cache: 'no-store', headers: forwarded ? { 'x-forwarded-for': forwarded } : {} })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

export const publicPageList = (key: string) => get<PublicPageList>(`/rest/public/projects/${encodeURIComponent(key)}/pages`)
export const publicPage = (key: string, id: string) => get<PublicPage>(`/rest/public/projects/${encodeURIComponent(key)}/pages/${encodeURIComponent(id)}`)
