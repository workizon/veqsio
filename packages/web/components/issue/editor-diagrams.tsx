'use client'

import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Shapes } from 'lucide-react'
import { DrawioDialog } from '@/components/pages/drawio-dialog'
import { toast } from '@/components/toast'
import { useFeatures } from '@/hooks/use-features'
import { useI18n } from '@/hooks/use-i18n'
import { bytesToDataUri } from '@/lib/drawio'
import { diagramsIn, replaceDiagram } from '@/lib/issue-diagrams'

interface Diagram { id: number; url: string }

async function failure(res: Response) {
  const data = await res.json().catch(() => ({}))
  return new Error(data.errorMessages?.[0] || `HTTP ${res.status}`)
}

/**
 * The draw.io buttons of the issue description / comment editor: draw a new diagram, or reopen one that is in the text.
 * Renders nothing while diagrams are switched off (for the instance or for this project).
 */
export function EditorDiagrams({ issueKey, value, disabled, onInsert, onReplace }: {
  issueKey: string; value: string; disabled?: boolean; onInsert: (markdown: string) => void; onReplace: (next: string) => void
}) {
  const { tr } = useI18n()
  const features = useFeatures()
  const qc = useQueryClient()
  const base = `/rest/api/2/issue/${encodeURIComponent(issueKey)}/diagram`
  const list = useQuery({
    queryKey: ['issue', issueKey, 'diagrams'],
    enabled: features.loaded && features.isEnabled('diagrams'),
    retry: false,
    queryFn: async () => {
      const res = await fetch(base, { credentials: 'include' })
      if (!res.ok) throw await failure(res)
      return ((await res.json()) as { diagrams: Diagram[] }).diagrams
    },
  })
  const [open, setOpen] = useState<{ url?: string; png?: string } | null>(null)
  // the dialog keeps the save function it started with: this one always calls the current one
  const latestSave = useRef<(file: File) => Promise<void>>(async () => {})
  if (!features.isEnabled('diagrams') || !list.data) return null

  const edit = async (d: Diagram) => {
    try {
      const res = await fetch(`${base}/${d.id}`, { credentials: 'include' })
      if (!res.ok) throw await failure(res)
      setOpen({ url: d.url, png: bytesToDataUri(new Uint8Array(await res.arrayBuffer())) })
    } catch (e) {
      toast(e instanceof Error ? tr(e.message) : tr('Upload failed'), 'error')
    }
  }
  // a saved diagram is a new file: earlier versions of the text keep showing the earlier picture
  const save = async (file: File) => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(base, { method: 'POST', credentials: 'include', body: form })
    if (!res.ok) throw await failure(res)
    const up = (await res.json()) as Diagram
    if (open?.url) onReplace(replaceDiagram(value, open.url, up.url))
    else onInsert(`![${tr('Diagram')}](${up.url})`)
    await qc.invalidateQueries({ queryKey: ['issue', issueKey, 'diagrams'] })
    void qc.invalidateQueries({ queryKey: ['issue', issueKey, 'attachments'] })
  }

  latestSave.current = save
  const inText = diagramsIn(value, list.data)
  const button = 'flex items-center gap-1 px-2 py-1 text-sm rounded text-[var(--text-tertiary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] disabled:opacity-40'
  return (
    <>
      <button type="button" disabled={disabled} className={button} onClick={() => setOpen({})} title={tr('New diagram')}>
        <Shapes className="w-4 h-4" aria-hidden="true" /> {tr('Diagram')}
      </button>
      {inText.map((d, i) => (
        <button key={d.id} type="button" disabled={disabled} className={button} onClick={() => void edit(d)}>
          {inText.length > 1 ? `${tr('Edit diagram')} ${i + 1}` : tr('Edit diagram')}
        </button>
      ))}
      {open && <DrawioDialog initialPng={open.png} onSave={(file) => latestSave.current(file)} onClose={() => setOpen(null)} note={tr('The editor runs in your browser. The diagram is stored as an attachment of this issue and can be edited again.')} />}
    </>
  )
}
