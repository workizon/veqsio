'use client'

import { useI18n } from '@/hooks/use-i18n'
import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { BookOpen, ClipboardList, ExternalLink, File, FileText, Folder, Link2, PenTool, Plus, Presentation, Sheet, X } from 'lucide-react'
import { Spinner } from '@/components/spinner'
import { toast } from '@/components/toast'
import { useAddWebLink, useRemoveWebLink, useWebLinks, type WebLink } from '@/hooks/use-web-links'

export interface WebLinksHandle {
  openAdd: () => void
}

const ICONS: Record<string, typeof Link2> = {
  'confluence-page': BookOpen, 'confluence-space': BookOpen, 'confluence-blog': BookOpen,
  'google-doc': FileText, 'google-sheet': Sheet, 'google-slides': Presentation, 'google-form': ClipboardList,
  'google-drive-file': File, 'google-drive-folder': Folder,
  'figma-design': PenTool, 'figma-board': PenTool, 'figma-prototype': PenTool, 'figma-slides': PenTool, 'figma-make': PenTool,
}

function LinkCard({ link, canEdit, onRemove, removing }: { link: WebLink; canEdit: boolean; onRemove: () => void; removing: boolean }) {
  const { tr } = useI18n()
  const Icon = ICONS[link.kind] ?? Link2
  const title = link.title || tr(link.label)
  return (
    <li className="group flex items-center gap-3 px-3 py-2 hover:bg-[var(--surface-2)] transition-colors">
      <span className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-md bg-[var(--surface-2)] text-[var(--text-secondary)]" aria-hidden="true"><Icon className="w-4 h-4" /></span>
      <a href={link.url} target="_blank" rel="noopener noreferrer nofollow" className="flex-1 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-500)] rounded">
        <span className="block truncate text-body-sm text-[var(--brand-500)] group-hover:underline">{title}</span>
        <span className="block truncate text-caption text-[var(--text-tertiary)]">{link.provider === 'generic' ? link.host : `${link.product} · ${tr(link.label)} · ${link.host}`}</span>
      </a>
      <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" aria-hidden="true" />
      {canEdit && (
        <button
          type="button" onClick={onRemove} disabled={removing}
          aria-label={tr('Remove link {title}', { title })}
          className="p-1 rounded text-[var(--text-tertiary)] opacity-60 group-hover:opacity-100 focus-visible:opacity-100 hover:text-[var(--error)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-500)]"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

/** Web links: Confluence pages, Google documents, Figma files or any address, shown as cards. Hidden while empty (the header button opens the form). */
export const WebLinksSection = forwardRef<WebLinksHandle, { issueKey: string }>(function WebLinksSection({ issueKey }, ref) {
  const { tr } = useI18n()
  const { data: links } = useWebLinks(issueKey)
  const add = useAddWebLink(issueKey)
  const remove = useRemoveWebLink(issueKey)
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const urlRef = useRef<HTMLInputElement>(null)
  const sectionRef = useRef<HTMLElement>(null)

  useImperativeHandle(ref, () => ({
    openAdd: () => {
      setAdding(true)
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setTimeout(() => urlRef.current?.focus(), 0)
    },
  }))

  const submit = async () => {
    const u = url.trim()
    if (!u) return
    try {
      await add.mutateAsync({ url: u, title: title.trim() || undefined })
      toast(tr('Web link added'), 'success')
      setUrl(''); setTitle(''); setAdding(false)
    } catch (e: any) {
      toast(e?.message || tr('Failed to add the link'), 'error')
    }
  }

  const list = links ?? []
  if (list.length === 0 && !adding) return <section ref={sectionRef} aria-hidden="true" />
  // adding and removing need the Link issues permission; the server decides, a refusal is shown as a message
  return (
    <section ref={sectionRef} aria-labelledby="web-links-heading" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 id="web-links-heading" className="text-heading-3 text-[var(--text-primary)]">{tr('Web links')}</h2>
        <button
          type="button" onClick={() => { setAdding(true); setTimeout(() => urlRef.current?.focus(), 0) }}
          aria-label={tr('Add a web link')} title={tr('Add a web link')}
          className="p-1.5 rounded text-[var(--text-tertiary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-500)]"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {list.length > 0 && (
        <ul className="divide-y divide-[var(--surface-3)] border border-[var(--surface-3)] rounded-lg">
          {list.map((l) => (
            <LinkCard
              key={l.id} link={l} canEdit removing={remove.isPending}
              onRemove={() => remove.mutate(l.id, { onSuccess: () => toast(tr('Link removed'), 'success'), onError: (e: any) => toast(e?.message || tr('Failed to remove link'), 'error') })}
            />
          ))}
        </ul>
      )}

      {adding && (
        <form onSubmit={(e) => { e.preventDefault(); void submit() }} className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[14rem]">
            <label htmlFor="web-link-url" className="text-caption text-[var(--text-secondary)] block mb-1">{tr('Web address')}</label>
            <input
              id="web-link-url" ref={urlRef} type="url" inputMode="url" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(false) } }}
              placeholder="https://" className="veqsio-input w-full text-sm"
            />
          </div>
          <div className="flex-1 min-w-[10rem]">
            <label htmlFor="web-link-title" className="text-caption text-[var(--text-secondary)] block mb-1">{tr('Title (optional)')}</label>
            <input
              id="web-link-title" value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(false) } }}
              placeholder={tr('Taken from the address when empty')} className="veqsio-input w-full text-sm"
            />
          </div>
          <button type="submit" disabled={add.isPending || !url.trim()} className="veqsio-btn-primary text-sm flex items-center gap-2 disabled:opacity-50">
            {add.isPending && <Spinner size="sm" />} {tr('Add')} </button>
          <button type="button" onClick={() => setAdding(false)} className="veqsio-btn-secondary text-sm">{tr('Cancel')}</button>
        </form>
      )}
    </section>
  )
})
