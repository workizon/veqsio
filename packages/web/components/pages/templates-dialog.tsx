'use client'

import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { confirmDialog } from '@/components/dialogs'
import { Modal } from '@/components/modal'
import { ListSkeleton } from '@/components/skeleton'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'
import { usePageTemplateActions, usePageTemplates, type PageTemplate } from '@/hooks/use-page-files'

/** The saved templates of one space (workspace ones included for a project): create, change, delete. */
export function TemplatesDialog({ scope, onClose }: { scope: string | null; onClose: () => void }) {
  const { tr } = useI18n()
  const list = usePageTemplates(scope)
  const { remove } = usePageTemplateActions()
  const [edit, setEdit] = useState<PageTemplate | 'new' | null>(null)
  const canCreate = !!list.data && (list.data.canCreate.workspace || list.data.canCreate.project)

  const drop = async (t: PageTemplate) => {
    if (!(await confirmDialog(tr('Delete the template "{name}"? Pages created from it stay.', { name: t.name })))) return
    remove.mutate(t.id, { onError: (e) => toast(e.message, 'error') })
  }

  return (
    <Modal isOpen onClose={onClose} title={tr('Page templates')} size="lg">
      {edit ? (
        <TemplateForm scope={scope} canCreate={list.data?.canCreate} template={edit === 'new' ? null : edit} initialBody="" onDone={() => setEdit(null)} />
      ) : list.isLoading ? <ListSkeleton />
        : list.isError ? <p role="alert" className="text-sm text-[var(--error)]">{tr('Could not load the templates.')}</p>
        : (
          <div className="space-y-4">
            {list.data!.templates.length === 0 ? <p className="text-sm text-[var(--text-secondary)]">{tr('No saved templates yet. Create one here, or open a page and choose Save as template.')}</p> : (
              <ul className="divide-y divide-[var(--surface-3)]">
                {list.data!.templates.map((t) => (
                  <li key={t.id} className="flex items-start gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <span className="block text-sm font-medium break-words">{t.name}</span>
                      <span className="block text-xs text-[var(--text-secondary)] break-words">{t.projectKey ?? tr('Workspace')}{t.description ? ` · ${t.description}` : ''}</span>
                    </div>
                    {t.canManage && (
                      <>
                        <button type="button" className="veqsio-btn-ghost !p-1" aria-label={tr('Edit {name}', { name: t.name })} onClick={() => setEdit(t)}><Pencil className="w-4 h-4" aria-hidden /></button>
                        <button type="button" className="veqsio-btn-ghost !p-1" aria-label={tr('Delete {name}', { name: t.name })} onClick={() => drop(t)}><Trash2 className="w-4 h-4" aria-hidden /></button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-between gap-2">
              <button type="button" className="veqsio-btn-secondary" disabled={!canCreate} onClick={() => setEdit('new')}><Plus className="w-4 h-4" aria-hidden /> {tr('New template')}</button>
              <button type="button" className="veqsio-btn-ghost" onClick={onClose}>{tr('Back')}</button>
            </div>
          </div>
        )}
    </Modal>
  )
}

/** "Save as template" on a page: name it, pick where it is offered, take the page text. */
export function SaveTemplateDialog({ scope, title, body, restricted, onClose }: { scope: string | null; title: string; body: string; restricted: boolean; onClose: () => void }) {
  const { tr } = useI18n()
  const list = usePageTemplates(scope)
  return (
    <Modal isOpen onClose={onClose} title={tr('Save as template')}>
      {list.isLoading ? <ListSkeleton />
        : list.isError ? <p role="alert" className="text-sm text-[var(--error)]">{tr('Could not load the templates.')}</p>
        : (
          <>
            {restricted && <p role="note" className="mb-3 text-sm text-[var(--error)]">{tr('This page is restricted. Everyone who can use the template will be able to read its text.')}</p>}
            <TemplateForm scope={scope} canCreate={list.data!.canCreate} template={null} initialName={title} initialBody={body} hideBody onDone={(saved) => { if (saved) toast(tr('Template saved'), 'success'); onClose() }} />
          </>
        )}
    </Modal>
  )
}

function TemplateForm({ scope, canCreate, template, initialName = '', initialBody, hideBody, onDone }: {
  scope: string | null; canCreate?: { workspace: boolean; project: boolean }; template: PageTemplate | null
  initialName?: string; initialBody: string; hideBody?: boolean; onDone: (saved: boolean) => void
}) {
  const { tr } = useI18n()
  const { create, update } = usePageTemplateActions()
  const [name, setName] = useState(template?.name ?? initialName.slice(0, 120))
  const [description, setDescription] = useState(template?.description ?? '')
  const [body, setBody] = useState(template?.body ?? initialBody)
  const projectAllowed = !!scope && !!canCreate?.project
  const [target, setTarget] = useState<string>(projectAllowed ? scope! : '')
  const pending = create.isPending || update.isPending
  const options = { onSuccess: () => onDone(true), onError: (e: Error) => toast(e.message, 'error') }

  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault()
      if (template) update.mutate({ id: template.id, name, description, body }, options)
      else create.mutate({ name, description, body, projectKey: target || null }, options)
    }}>
      <div>
        <label htmlFor="tpl-name" className="block text-sm font-medium mb-1">{tr('Name')}</label>
        <input id="tpl-name" className="veqsio-input w-full" value={name} maxLength={120} required autoFocus onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label htmlFor="tpl-desc" className="block text-sm font-medium mb-1">{tr('Description')}</label>
        <input id="tpl-desc" className="veqsio-input w-full" value={description} maxLength={255} onChange={(e) => setDescription(e.target.value)} />
      </div>
      {!template && (
        <div>
          <label htmlFor="tpl-scope" className="block text-sm font-medium mb-1">{tr('Available in')}</label>
          <select id="tpl-scope" className="veqsio-input w-full" value={target} onChange={(e) => setTarget(e.target.value)}>
            {canCreate?.workspace && <option value="">{tr('All spaces')}</option>}
            {projectAllowed && <option value={scope!}>{tr('Only project {key}', { key: scope! })}</option>}
          </select>
        </div>
      )}
      {!hideBody && (
        <div>
          <label htmlFor="tpl-body" className="block text-sm font-medium mb-1">{tr('Text (Markdown)')}</label>
          <textarea id="tpl-body" className="veqsio-input w-full font-mono text-sm" rows={12} value={body} maxLength={200000} onChange={(e) => setBody(e.target.value)} />
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="veqsio-btn-ghost" onClick={() => onDone(false)}>{tr('Cancel')}</button>
        <button type="submit" className="veqsio-btn-primary" disabled={!name.trim() || pending}>{tr('Save')}</button>
      </div>
    </form>
  )
}
