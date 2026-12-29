'use client'

import { useState } from 'react'
import { Globe } from 'lucide-react'
import { Modal } from '@/components/modal'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'
import { usePublication, useSetPublication, type Publication } from '@/hooks/use-page-extras'

const WHY: Record<Exclude<Publication['block'], null>, string> = {
  workspace: 'Only pages of a project can be published',
  instance: 'Public access is switched off for this instance',
  project: 'The project is not public. A project administrator can turn on public access in the project settings.',
  servicedesk: 'Pages of a service desk project cannot be published',
  hidden: 'This page or a page above it is archived or restricted',
}

/** Project administrators publish a page on the public pages here; everybody else sees that it is public. */
export function PublishButton({ pageId, projectPage }: { pageId: number; projectPage: boolean }) {
  const { tr } = useI18n()
  const state = usePublication(pageId, projectPage).data
  const set = useSetPublication(pageId)
  const [open, setOpen] = useState(false)
  if (!state) return null
  if (!state.canPublish) {
    return state.published && state.url
      ? <a className="veqsio-btn-ghost" href={state.url} target="_blank" rel="noopener"><Globe className="w-4 h-4" aria-hidden /> {tr('Public')}</a>
      : null
  }
  const change = (on: boolean) => set.mutate(on, {
    onSuccess: () => toast(on ? tr('Page published') : tr('Page is no longer public'), 'success'),
    onError: (e) => toast(tr(e.message), 'error'),
  })
  return (
    <>
      <button type="button" className="veqsio-btn-ghost" onClick={() => setOpen(true)}>
        <Globe className="w-4 h-4" aria-hidden /> {tr('Publish')}{state.published && <span className="ml-1 rounded bg-[var(--surface-3)] px-1.5 text-xs">{tr('On')}</span>}
      </button>
      {open && (
        <Modal isOpen onClose={() => setOpen(false)} title={tr('Publish page')}>
          <div className="space-y-3 text-sm">
            <p>{state.published
              ? tr('Anyone on the internet can read this page without signing in, including changes saved from now on.')
              : tr('Publishing lets anyone on the internet read the title, text and pictures of this page without signing in. Pages below it stay private.')}</p>
            {state.url && <p><a className="text-[var(--brand-500)] hover:underline break-all" href={state.url} target="_blank" rel="noopener">{state.url}</a></p>}
            {state.block && <p role="status" className="text-[var(--text-secondary)]">{tr(WHY[state.block])}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="veqsio-btn-ghost" onClick={() => setOpen(false)}>{tr('Close')}</button>
              {state.published
                ? <button type="button" className="veqsio-btn-secondary" disabled={set.isPending} onClick={() => change(false)}>{tr('Unpublish')}</button>
                : <button type="button" className="veqsio-btn-primary" disabled={set.isPending || state.block !== null} onClick={() => change(true)}>{tr('Publish')}</button>}
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
