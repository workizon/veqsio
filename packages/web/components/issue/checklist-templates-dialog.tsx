'use client'

import { useState } from 'react'
import { Modal } from '@/components/modal'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'
import { useTemplateChange, type ChecklistTemplate, type ChecklistTemplates } from '@/hooks/use-checklist'
import { formatTemplateLines, parseTemplateLines, type TemplateLine } from '@/lib/checklist'

interface Draft { id?: number; name: string; lines: string; global: boolean }

/** Create, change and delete the checklist templates the person may manage (project and, for administrators, instance-wide). */
export function ChecklistTemplatesDialog({ projectKey, data, current, onClose }: { projectKey: string; data: ChecklistTemplates; current: TemplateLine[]; onClose: () => void }) {
  const { tr } = useI18n()
  const change = useTemplateChange(projectKey)
  const fresh = (): Draft => ({ name: '', lines: '', global: !data.canManageProject })
  const [draft, setDraft] = useState<Draft>(fresh)
  const manageable = (t: ChecklistTemplate) => (t.global ? data.canManageGlobal : data.canManageProject)
  const items = parseTemplateLines(draft.lines)
  const fail = (e: Error) => toast(tr(e.message), 'error')

  const save = () => change.mutate(
    { type: 'save', id: draft.id, name: draft.name.trim(), items, global: draft.global },
    { onSuccess: () => { toast(tr('Template saved'), 'success'); setDraft(fresh()) }, onError: fail },
  )

  return (
    <Modal isOpen onClose={onClose} title={tr('Checklist templates')} size="lg">
      <div className="space-y-4">
        {data.templates.length > 0 && (
          <ul className="divide-y divide-[var(--surface-3)]">
            {data.templates.map((t) => (
              <li key={t.id} className="flex items-center gap-2 py-1.5">
                <span className="flex-1 min-w-0 truncate text-body-sm">{t.name}</span>
                <span className="text-caption text-[var(--text-tertiary)]">{t.global ? tr('All projects') : tr('This project')} · {t.items.length}</span>
                {manageable(t) && (
                  <>
                    <button type="button" className="veqsio-btn-ghost text-sm" onClick={() => setDraft({ id: t.id, name: t.name, lines: formatTemplateLines(t.items), global: t.global })}>{tr('Edit')}</button>
                    <button type="button" className="veqsio-btn-ghost text-sm" onClick={() => change.mutate({ type: 'delete', id: t.id }, { onSuccess: () => { if (draft.id === t.id) setDraft(fresh()) }, onError: fail })}>{tr('Delete')}</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-2">
          <h3 className="text-body font-medium">{draft.id ? tr('Edit template') : tr('New template')}</h3>
          <input aria-label={tr('Template name')} placeholder={tr('Template name')} className="veqsio-input w-full" maxLength={100} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <textarea aria-label={tr('Template items')} rows={7} className="veqsio-input w-full text-sm" value={draft.lines} onChange={(e) => setDraft({ ...draft, lines: e.target.value })} />
          <p className="text-caption text-[var(--text-tertiary)]">{tr('One item per line. Start a line with * to make it required.')}</p>
          {!draft.id && data.canManageGlobal && data.canManageProject && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.global} onChange={(e) => setDraft({ ...draft, global: e.target.checked })} /> {tr('Available in all projects')}
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="veqsio-btn-primary text-sm" disabled={!draft.name.trim() || items.length === 0 || items.length > 100 || change.isPending} onClick={save}>{tr('Save')}</button>
            {current.length > 0 && <button type="button" className="veqsio-btn-secondary text-sm" onClick={() => setDraft({ ...draft, lines: formatTemplateLines(current) })}>{tr('Copy items of this issue')}</button>}
            {draft.id && <button type="button" className="veqsio-btn-ghost text-sm" onClick={() => setDraft(fresh())}>{tr('Cancel')}</button>}
          </div>
        </div>
      </div>
    </Modal>
  )
}
