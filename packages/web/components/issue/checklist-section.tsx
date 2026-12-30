'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Asterisk, Pencil, Trash2 } from 'lucide-react'
import { ProgressBar } from '@/components/progress-bar'
import { Skeleton } from '@/components/skeleton'
import { toast } from '@/components/toast'
import { useFeatures } from '@/hooks/use-features'
import { useI18n } from '@/hooks/use-i18n'
import { useChecklist, useChecklistChange, useChecklistTemplates, type ChecklistChange, type ChecklistItem, type Person } from '@/hooks/use-checklist'
import { ChecklistTemplatesDialog } from './checklist-templates-dialog'

const iconButton = 'p-1 rounded text-[var(--text-tertiary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-500)]'

function useAssignees(enabled: boolean) {
  return useQuery({
    queryKey: ['checklist-assignees'],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch('/rest/api/2/user/search?query=', { credentials: 'include' })
      if (!res.ok) return [] as Person[]
      const data = await res.json()
      const users = (Array.isArray(data) ? data : data?.users ?? []) as Array<{ id: number; name?: string; displayName?: string; active?: boolean }>
      return users.filter((u) => u.active !== false).map((u) => ({ id: u.id, displayName: u.displayName || u.name || String(u.id) }))
    },
  }).data ?? []
}

export function ChecklistSection({ issueKey, projectKey }: { issueKey: string; projectKey: string }) {
  const { tr } = useI18n()
  const features = useFeatures()
  const on = features.loaded && features.isEnabled('checklists')
  // the request fails when checklists are off for the project (or hidden from this person): then there is no section
  const list = useChecklist(issueKey, on)
  const change = useChecklistChange(issueKey)
  const templates = useChecklistTemplates(projectKey, on && !!list.data && !!projectKey)
  const assignees = useAssignees(!!list.data?.canEdit)
  const [adding, setAdding] = useState('')
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null)
  const [managing, setManaging] = useState(false)

  if (!on || list.isError) return null
  if (!list.data) return <Skeleton className="h-16" />
  const { items, canEdit, progress } = list.data
  const tpl = templates.data
  if (!canEdit && items.length === 0) return null

  const run = (c: ChecklistChange, after?: () => void) => change.mutate(c, { onSuccess: after, onError: (e) => toast(tr(e.message), 'error') })
  const move = (index: number, by: number) => {
    const ids = items.map((i) => i.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + by, 0, id)
    run({ type: 'order', ids })
  }
  const add = () => { if (adding.trim()) run({ type: 'add', text: adding.trim() }, () => setAdding('')) }
  const saveText = (item: ChecklistItem) => {
    const text = editing?.text.trim()
    if (text && text !== item.text) run({ type: 'update', id: item.id, patch: { text } })
    setEditing(null)
  }

  return (
    <section aria-labelledby="issue-checklist-heading" id="issue-checklist" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="issue-checklist-heading" className="text-heading-3 text-[var(--text-primary)]">
          {tr('Checklist')} {progress.total > 0 && <span className="text-[var(--text-tertiary)] font-normal tabular-nums">({progress.done}/{progress.total})</span>}
        </h2>
        <div className="ml-auto flex items-center gap-2">
          {canEdit && !!tpl?.templates.length && (
            <select aria-label={tr('Apply template')} className="veqsio-input text-sm w-auto" value="" disabled={change.isPending} onChange={(e) => { if (e.target.value) run({ type: 'apply', templateId: Number(e.target.value) }) }}>
              <option value="">{tr('Apply template')}</option>
              {tpl.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          {(tpl?.canManageProject || tpl?.canManageGlobal) && (
            <button type="button" className="veqsio-btn-ghost text-sm" onClick={() => setManaging(true)}>{tr('Templates')}</button>
          )}
        </div>
      </div>

      {progress.total > 0 && <ProgressBar percent={(progress.done / progress.total) * 100} label={tr('Checklist progress')} />}
      {progress.requiredOpen > 0 && <p className="text-caption text-[var(--text-tertiary)]">{tr('Required items left before Done: {n}', { n: progress.requiredOpen })}</p>}

      {items.length > 0 && (
        <ul className="divide-y divide-[var(--surface-3)]">
          {items.map((item, index) => (
            <li key={item.id} className="group flex items-start sm:items-center gap-2 py-1.5">
              <input
                type="checkbox"
                className="shrink-0 mt-1 sm:mt-0"
                checked={item.done}
                disabled={!item.canToggle}
                aria-label={item.text}
                title={item.done && item.doneBy ? tr('Done by {name}', { name: item.doneBy.displayName }) : undefined}
                onChange={(e) => run({ type: 'update', id: item.id, patch: { done: e.target.checked } })}
              />
              {/* narrow screens: the text takes the full width and the controls go under it */}
              <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
              {editing?.id === item.id ? (
                <input
                  autoFocus
                  aria-label={tr('Item text')}
                  className="veqsio-input w-full sm:flex-1 text-sm"
                  maxLength={500}
                  value={editing.text}
                  onChange={(e) => setEditing({ id: item.id, text: e.target.value })}
                  onBlur={() => saveText(item)}
                  onKeyDown={(e) => { if (e.key === 'Enter') saveText(item); if (e.key === 'Escape') { e.stopPropagation(); setEditing(null) } }}
                />
              ) : (
                <span className={`sm:flex-1 min-w-0 break-words text-body-sm ${item.done ? 'line-through text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'}`}>
                  {item.text}
                  {item.required && <span className="ml-2 text-caption text-[var(--warning)] no-underline inline-block">{tr('Required')}</span>}
                </span>
              )}
              {canEdit ? (
                <div className="flex items-center justify-between sm:justify-end gap-2">
                  <select
                    aria-label={tr('Assignee of {item}', { item: item.text })}
                    className="bg-transparent text-caption text-[var(--text-secondary)] max-w-[10rem] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-500)]"
                    value={item.assignee?.id ?? ''}
                    onChange={(e) => run({ type: 'update', id: item.id, patch: { assigneeId: e.target.value ? Number(e.target.value) : null } })}
                  >
                    <option value="">{tr('Unassigned')}</option>
                    {item.assignee && !assignees.some((u) => u.id === item.assignee!.id) && <option value={item.assignee.id}>{item.assignee.displayName}</option>}
                    {assignees.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}
                  </select>
                  <span className="flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                    <button type="button" className={`${iconButton} ${item.required ? 'text-[var(--warning)]' : ''}`} aria-pressed={item.required} aria-label={tr('Required for Done')} title={tr('Required for Done')} onClick={() => run({ type: 'update', id: item.id, patch: { required: !item.required } })}><Asterisk className="w-3.5 h-3.5" aria-hidden="true" /></button>
                    <button type="button" className={iconButton} aria-label={tr('Edit item')} title={tr('Edit item')} onClick={() => setEditing({ id: item.id, text: item.text })}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /></button>
                    <button type="button" className={iconButton} aria-label={tr('Move up')} title={tr('Move up')} disabled={index === 0 || change.isPending} onClick={() => move(index, -1)}><ArrowUp className="w-3.5 h-3.5" aria-hidden="true" /></button>
                    <button type="button" className={iconButton} aria-label={tr('Move down')} title={tr('Move down')} disabled={index === items.length - 1 || change.isPending} onClick={() => move(index, 1)}><ArrowDown className="w-3.5 h-3.5" aria-hidden="true" /></button>
                    <button type="button" className={iconButton} aria-label={tr('Delete item')} title={tr('Delete item')} onClick={() => run({ type: 'remove', id: item.id })}><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /></button>
                  </span>
                </div>
              ) : item.assignee && <span className="text-caption text-[var(--text-tertiary)]">{item.assignee.displayName}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <div className="flex items-center gap-2">
          <input
            aria-label={tr('New checklist item')}
            placeholder={tr('Add an item...')}
            className="veqsio-input flex-1 text-sm"
            maxLength={500}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) add() }}
          />
          <button type="button" className="veqsio-btn-secondary text-sm" disabled={!adding.trim() || change.isPending} onClick={add}>{tr('Add')}</button>
        </div>
      )}

      {managing && tpl && <ChecklistTemplatesDialog projectKey={projectKey} data={tpl} current={items} onClose={() => setManaging(false)} />}
    </section>
  )
}
