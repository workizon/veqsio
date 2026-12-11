'use client'

import { Paperclip, X } from 'lucide-react'
import { useI18n } from '@/hooks/use-i18n'

/** Pictures pasted into a form that has no item yet: they are attached after it is created. */
export function PastedFiles({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  const { tr } = useI18n()
  if (files.length === 0) return null
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label={tr('Attachments')}>
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`} className="inline-flex items-center gap-1.5 rounded-md border border-[var(--surface-3)] px-2 py-1 text-caption text-[var(--text-secondary)]">
          <Paperclip className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate max-w-[16rem]">{f.name}</span>
          <button type="button" aria-label={`${tr('Remove')} ${f.name}`} className="p-0.5 hover:text-[var(--error)]" onClick={() => onRemove(i)}><X className="w-3.5 h-3.5" /></button>
        </li>
      ))}
    </ul>
  )
}
