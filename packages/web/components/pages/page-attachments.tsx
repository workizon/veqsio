'use client'

import { useRef, useState } from 'react'
import { Paperclip, Trash2, Upload } from 'lucide-react'
import { confirmDialog } from '@/components/dialogs'
import { ListSkeleton } from '@/components/skeleton'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'
import { usePageAttachmentActions, usePageAttachments, type PageAttachment } from '@/hooks/use-page-files'
import { getIntlLocale } from '@/lib/i18n'
import { formatBytes } from '@/lib/issue-view'

/** Files of a page, in its details panel: download for readers, upload and delete for editors. */
export function PageAttachments({ pageId, canEdit }: { pageId: number; canEdit: boolean }) {
  const { tr } = useI18n()
  const list = usePageAttachments(pageId)
  const { upload, remove } = usePageAttachmentActions(pageId)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const send = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    const max = list.data?.maxBytes
    // one request per file: a refused one does not stop the others
    for (const file of Array.from(files)) {
      if (max && file.size > max) { toast(tr('{name} is larger than {size}', { name: file.name, size: formatBytes(max) }), 'error'); continue }
      try { await upload.mutateAsync(file) } catch (e) { toast(`${file.name}: ${(e as Error).message}`, 'error') }
    }
    setBusy(false)
    if (input.current) input.current.value = ''
  }
  const drop = async (a: PageAttachment) => {
    if (!(await confirmDialog(tr('Delete the file "{name}"? This cannot be undone.', { name: a.filename })))) return
    remove.mutate(a.id, { onError: (e) => toast(e.message, 'error') })
  }

  const files = list.data?.attachments ?? []
  return (
    <section className="border-t border-[var(--surface-3)] pt-3 text-sm" aria-labelledby="files-heading"
      onDragOver={canEdit ? (e) => e.preventDefault() : undefined}
      onDrop={canEdit ? (e) => { e.preventDefault(); void send(e.dataTransfer.files) } : undefined}>
      <h2 id="files-heading" className="text-sm font-semibold flex items-center gap-1.5 mb-2"><Paperclip className="w-4 h-4" aria-hidden /> {tr('Attachments')}</h2>
      {list.isLoading ? <ListSkeleton />
        : list.isError ? <p role="alert" className="text-[var(--error)]">{tr('Could not load the attachments.')}</p>
        : files.length === 0 ? <p className="text-[var(--text-secondary)]">{tr('No files yet.')}</p>
        : (
          <ul className="space-y-2">
            {files.map((a) => (
              <li key={a.id} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <a href={a.url} download={a.filename} className="text-[var(--brand-500)] hover:underline break-words [overflow-wrap:anywhere]">{a.filename}</a>
                  <span className="block text-xs text-[var(--text-tertiary)]">
                    {formatBytes(a.size)} · {a.author?.displayName ?? tr('Unknown')} · {new Date(a.createdAt).toLocaleDateString(getIntlLocale())}
                  </span>
                </div>
                {canEdit && <button type="button" className="veqsio-btn-ghost !p-1 shrink-0" aria-label={tr('Delete {name}', { name: a.filename })} onClick={() => drop(a)}><Trash2 className="w-4 h-4" aria-hidden /></button>}
              </li>
            ))}
          </ul>
        )}
      {canEdit && (
        <>
          <input ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void send(e.target.files)} />
          <button type="button" className="veqsio-btn-ghost mt-2" disabled={busy} onClick={() => input.current?.click()}>
            <Upload className="w-4 h-4" aria-hidden /> {busy ? tr('Uploading…') : tr('Attach files')}
          </button>
        </>
      )}
    </section>
  )
}
