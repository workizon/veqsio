'use client'

import { useI18n } from '@/hooks/use-i18n'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Users, User as UserIcon, X } from 'lucide-react'
import { Modal } from '@/components/modal'
import { Spinner } from '@/components/spinner'
import { toast } from '@/components/toast'
import { useGroups } from '@/hooks/use-admin'
import { useUserSearch } from '@/hooks/use-issues'
import { usePageRestrictions, useSetPageRestrictions, type RestrictionSubject } from '@/hooks/use-pages'

type Kind = 'view' | 'edit'
const keyOf = (s: RestrictionSubject) => `${s.type}:${s.id}`

/**
 * Who can view and who can edit one page. An empty list means "the normal rules of the space apply". People named under
 * "edit" can also see the page. The author and administrators always can. See docs/pages.md.
 */
export function RestrictionsDialog({ pageId, projectPage, onClose }: { pageId: number; projectPage: boolean; onClose: () => void }) {
  const { tr } = useI18n()
  const current = usePageRestrictions(pageId)
  const save = useSetPageRestrictions(pageId)
  const [lists, setLists] = useState<Record<Kind, RestrictionSubject[]>>({ view: [], edit: [] })
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (current.data && !loaded) { setLists({ view: current.data.view, edit: current.data.edit }); setLoaded(true) }
  }, [current.data, loaded])

  const add = (kind: Kind, s: RestrictionSubject) => setLists((l) => (l[kind].some((x) => keyOf(x) === keyOf(s)) ? l : { ...l, [kind]: [...l[kind], s] }))
  const remove = (kind: Kind, s: RestrictionSubject) => setLists((l) => ({ ...l, [kind]: l[kind].filter((x) => keyOf(x) !== keyOf(s)) }))
  const strip = (list: RestrictionSubject[]) => list.map(({ type, id }) => ({ type, id }))

  const submit = () => save.mutate({ view: strip(lists.view), edit: strip(lists.edit) }, {
    onSuccess: () => { toast(tr('Page restrictions saved'), 'success'); onClose() },
    onError: (e) => toast(e.message, 'error'),
  })

  return (
    <Modal isOpen onClose={onClose} title={tr('Page restrictions')} size="lg">
      {current.isLoading || !loaded ? (
        current.isError ? <p role="alert" className="text-sm text-[var(--error)]">{tr('Could not load the restrictions.')}</p> : <div className="py-6 flex justify-center"><Spinner /></div>
      ) : (
        <div className="space-y-6">
          <p className="text-body-sm text-[var(--text-secondary)]">
            {tr('An empty list means the normal permissions apply. The author and administrators can always see and edit this page.')}
            {!projectPage && ' ' + tr('On a workspace page the edit list is what lets other people edit.')}
          </p>
          {(current.data?.inherited.length ?? 0) > 0 && (
            <div role="note" className="rounded-lg border border-[var(--brand-100)] bg-[var(--brand-50)] px-3 py-2 text-body-sm text-[var(--text-secondary)] space-y-1">
              <p>{tr('This page is also restricted by the pages above it. Their restrictions apply here and cannot be widened.')}</p>
              <ul className="list-disc pl-5">
                {current.data!.inherited.map((a) => (
                  <li key={a.id}>
                    <Link className="text-[var(--brand-700)] hover:underline" href={`/pages/${a.id}`}>{a.title}</Link>
                    {' · '}{[a.view ? tr('view') : null, a.edit ? tr('edit') : null].filter(Boolean).join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Section kind="view" title={tr('Who can view')} hint={tr('Everyone else will not see this page at all. People who can edit it can view it too.')} list={lists.view} onAdd={add} onRemove={remove} />
          <Section kind="edit" title={tr('Who can edit')} hint={projectPage ? tr('People in this list still need permission to edit issues in the project.') : tr('Only the people in this list, the author and administrators can edit.')} list={lists.edit} onAdd={add} onRemove={remove} />
          {(lists.view.length > 0 || lists.edit.length > 0) && <p role="note" className="text-caption text-[var(--text-tertiary)]">{tr('These restrictions also apply to every page below this one. A page below can narrow them further, but not widen them.')}</p>}
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--surface-3)]">
            <button type="button" className="veqsio-btn-ghost" onClick={onClose}>{tr('Cancel')}</button>
            <button type="button" className="veqsio-btn-primary" disabled={save.isPending} onClick={submit}>{tr('Save')}</button>
          </div>
        </div>
      )}
    </Modal>
  )
}

function Section({ kind, title, hint, list, onAdd, onRemove }: {
  kind: Kind; title: string; hint: string; list: RestrictionSubject[]
  onAdd: (k: Kind, s: RestrictionSubject) => void; onRemove: (k: Kind, s: RestrictionSubject) => void
}) {
  const { tr } = useI18n()
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-heading-3">{title}</h3>
      <p className="text-caption text-[var(--text-tertiary)]">{hint}</p>
      {list.length === 0 ? (
        <p className="text-body-sm text-[var(--text-secondary)]">{tr('Not restricted')}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {list.map((s) => (
            <li key={keyOf(s)} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--surface-3)] bg-[var(--surface-1)] pl-2.5 pr-1 py-1 text-body-sm">
              {s.type === 'group' ? <Users aria-hidden className="w-3.5 h-3.5" /> : <UserIcon aria-hidden className="w-3.5 h-3.5" />}
              <span>{s.name ?? `#${s.id}`}</span>
              <button type="button" className="veqsio-btn-ghost !p-1" aria-label={tr('Remove {name}', { name: s.name ?? String(s.id) })} onClick={() => onRemove(kind, s)}><X aria-hidden className="w-3.5 h-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      <SubjectPicker kind={kind} onAdd={onAdd} />
    </section>
  )
}

/** One search box for people and groups. Groups need the "browse users" permission; without it only people are offered. */
function SubjectPicker({ kind, onAdd }: { kind: Kind; onAdd: (k: Kind, s: RestrictionSubject) => void }) {
  const { tr } = useI18n()
  const [text, setText] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const t = setTimeout(() => setDebounced(text.trim()), 250); return () => clearTimeout(t) }, [text])
  const users = useUserSearch(debounced)
  const groups = useGroups({ query: debounced, maxResults: 8 })

  const options = useMemo<RestrictionSubject[]>(() => {
    if (!debounced) return []
    const u = (users.data ?? []).filter((x) => x.active && typeof (x as { id?: unknown }).id === 'number').slice(0, 8)
      .map((x) => ({ type: 'user' as const, id: (x as unknown as { id: number }).id, name: x.name || x.displayName || x.key }))
    const g = (groups.data?.values ?? []).map((x) => ({ type: 'group' as const, id: Number(x.id), name: x.name })).filter((x) => Number.isInteger(x.id))
    return [...g, ...u]
  }, [debounced, users.data, groups.data])

  const inputId = `restr-${kind}`
  return (
    <div className="relative max-w-md">
      <label htmlFor={inputId} className="sr-only">{tr('Add a person or group')}</label>
      <input id={inputId} className="veqsio-input w-full" autoComplete="off" placeholder={tr('Add a person or group')} value={text} onChange={(e) => setText(e.target.value)} />
      {debounced && (
        <ul role="listbox" aria-label={tr('Matches')} className="absolute z-20 mt-1 w-full rounded-lg border border-[var(--surface-3)] bg-[var(--surface-0)] shadow-lg max-h-56 overflow-y-auto">
          {options.length === 0 && <li className="px-3 py-2 text-body-sm text-[var(--text-secondary)]">{users.isLoading ? tr('Searching…') : tr('No matches')}</li>}
          {options.map((o) => (
            <li key={keyOf(o)} role="option" aria-selected={false}>
              <button type="button" className="w-full flex items-center gap-2 px-3 py-2 text-left text-body-sm hover:bg-[var(--surface-1)]" onClick={() => { onAdd(kind, o); setText(''); setDebounced('') }}>
                {o.type === 'group' ? <Users aria-hidden className="w-4 h-4" /> : <UserIcon aria-hidden className="w-4 h-4" />}
                <span>{o.name}</span>
                <span className="ml-auto text-caption text-[var(--text-tertiary)]">{o.type === 'group' ? tr('Group') : tr('Person')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
