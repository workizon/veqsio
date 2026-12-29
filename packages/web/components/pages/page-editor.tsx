'use client'

/**
 * The text editor of a page: visual (default, lazy-loaded, live co-editing) or the Markdown editor. Pages whose text
 * would not survive the visual editor unchanged stay in Markdown.
 */
import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { PresenceAvatars } from '@/components/presence-avatars'
import { RichTextEditor } from '@/components/rich-text-editor'
import { BlockSkeleton } from '@/components/skeleton'
import { confirmDialog } from '@/components/dialogs'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'
import { uploadPageImage } from '@/hooks/use-pages'
import type { Peer } from '@/lib/editor/live'
import type { VisualEditorApi, VisualEditorProps } from './visual-editor'

const VisualEditor = dynamic(() => import('./visual-editor'), { ssr: false, loading: () => <BlockSkeleton /> })

const MODE_KEY = 'veqsio:page-editor'
const storedMode = (): 'visual' | 'markdown' => {
  try { return localStorage.getItem(MODE_KEY) === 'markdown' ? 'markdown' : 'visual' } catch { return 'visual' }
}

export interface PageEditorProps {
  pageId: number
  body: string
  savedBody: string
  onBody: (body: string) => void
  onSubmit: () => void
  onDiagram: () => void
  apiRef: React.MutableRefObject<VisualEditorApi | null>
  /** true while this editor shares its text with others */
  onLiveChange: (live: { active: boolean; others: number }) => void
  onSaved: VisualEditorProps['onSaved']
  /** the page was changed elsewhere: the text stays, saving it must be checked against `version` */
  onDetached: (version: number) => void
  onForbidden: () => void
}

export function PageEditor(props: PageEditorProps) {
  const { tr } = useI18n()
  const qc = useQueryClient()
  const { pageId, body, apiRef } = props
  // unsaved text restored from this browser is edited on its own, not mixed into a shared draft
  const [mode, setMode] = useState<'visual' | 'markdown'>(() => (body !== props.savedBody ? 'markdown' : storedMode()))
  const [notice, setNotice] = useState<string | null>(null)
  const [live, setLive] = useState<{ active: boolean; peers: Peer[]; connected: boolean }>({ active: false, peers: [], connected: true })

  const people = [...new Map(live.peers.map((p) => [p.id, { id: p.id, displayName: p.name, avatarUrl: null, color: p.color }])).values()]
  const { onLiveChange } = props
  useEffect(() => { onLiveChange({ active: mode === 'visual' && live.active, others: live.peers.length }) }, [mode, live, onLiveChange])
  useEffect(() => () => onLiveChange({ active: false, others: 0 }), [onLiveChange])

  const choose = async (next: 'visual' | 'markdown') => {
    if (next === mode) return
    if (next === 'markdown') {
      if (live.peers.length && !(await confirmDialog(tr('Others are editing this page. In Markdown mode you leave the live session, and saving there ends it for them.')))) return
      const text = apiRef.current?.getBody()
      if (text !== undefined) props.onBody(text)
      setLive({ active: false, peers: [], connected: true })
    }
    setNotice(null)
    setMode(next)
    try { localStorage.setItem(MODE_KEY, next) } catch { /* storage blocked */ }
  }

  const fallback: VisualEditorProps['onFallback'] = (reason) => {
    setMode('markdown')
    setNotice(reason === 'wiki' ? tr('This page uses Jira wiki markup, so it is edited as text.')
      : reason === 'busy' ? tr('Others are editing this page live and you have unsaved changes of your own, so you stay in Markdown mode.')
      : tr('This page has formatting the visual editor would not keep, so it is edited as Markdown.'))
  }

  const ended: VisualEditorProps['onEnded'] = (why, text, version) => {
    qc.invalidateQueries({ queryKey: ['page', pageId] })
    qc.invalidateQueries({ queryKey: ['pages'] })
    if (why === 'forbidden') {
      toast(tr('You can no longer edit this page'), 'error')
      props.onForbidden()
      return
    }
    props.onBody(text)
    props.onDetached(version)
    setMode('markdown')
    setLive({ active: false, peers: [], connected: true })
    setNotice(tr('The page was changed outside this live session. Your text is kept here: copy what you need, then cancel and edit again.'))
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div role="group" aria-label={tr('Editor mode')} className="flex gap-1">
          {(['visual', 'markdown'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => void choose(m)}
              className={`rounded px-2 py-1 text-sm ${mode === m ? 'bg-[var(--surface-2)] font-medium' : 'text-[var(--text-tertiary)] hover:bg-[var(--surface-2)]'}`}>
              {m === 'visual' ? tr('Visual') : 'Markdown'}
            </button>
          ))}
        </div>
        {mode === 'visual' && live.active && (
          <div className="ml-auto flex items-center gap-2 text-xs text-[var(--text-secondary)]" data-testid="page-live">
            <span role="status">{live.connected ? tr('Live editing') : tr('Reconnecting...')}</span>
            <PresenceAvatars users={people} />
          </div>
        )}
      </div>
      {notice && <p role="status" className="mb-2 text-sm text-[var(--text-secondary)]">{notice}</p>}
      {mode === 'visual' ? (
        <VisualEditor
          pageId={pageId} body={body} savedBody={props.savedBody} label={tr('Page content')} onBody={props.onBody} onSubmit={props.onSubmit}
          uploadImage={(f) => uploadPageImage(pageId, f)} onDiagram={props.onDiagram} apiRef={apiRef}
          onFallback={fallback} onLive={setLive} onSaved={props.onSaved} onEnded={ended}
        />
      ) : (
        <RichTextEditor value={body} onChange={props.onBody} label={tr('Page content')} rows={22} maxLength={200000} onSubmit={props.onSubmit} uploadImage={(f) => uploadPageImage(pageId, f)}
          toolbarExtra={<button type="button" className="veqsio-btn-ghost" onClick={props.onDiagram}>{tr('Diagram')}</button>} />
      )}
    </div>
  )
}
