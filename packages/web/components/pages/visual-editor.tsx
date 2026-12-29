'use client'

/**
 * The visual (WYSIWYG) page editor with live co-editing. Loaded lazily by page-editor.tsx: TipTap, Yjs and the
 * converter are only fetched when somebody edits a page visually.
 */
import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import type { JSONContent } from '@tiptap/core'
import { Bold, Code, FileCode, Heading2, Italic, Link2, List, ListChecks, ListOrdered, Quote, Strikethrough, Table2 } from 'lucide-react'
import { promptDialog } from '@/components/dialogs'
import { toast } from '@/components/toast'
import { BlockSkeleton } from '@/components/skeleton'
import { useI18n } from '@/hooks/use-i18n'
import { useMyself } from '@/hooks/use-issues'
import { getWsUrl } from '@/lib/realtime'
import { isSafeLinkUrl } from '@/lib/rich-text'
import { editorExtensions } from '@/lib/editor/schema'
import { parseMarkdown, serializeMarkdown, type FallbackReason } from '@/lib/editor/markdown'
import { FRAGMENT, LiveSession, type LiveFailure, type Peer } from '@/lib/editor/live'
import { menuExtension, slashItems, type MenuState } from './editor-menus'

export interface VisualEditorApi {
  /** the text currently in the editor */
  getBody(): string
  /** the live session this editor is part of, with the page version its text is based on */
  live(): { epoch: string; version: number } | null
  /** sends changes that are still on their way to the others */
  flush(): void
  insertImage(alt: string, url: string): void
  /** throws the shared draft away (only honoured when nobody else is editing) */
  discard(): void
}

export interface VisualEditorProps {
  pageId: number
  /** text to start from (may hold unsaved changes) and the saved text of the page */
  body: string
  savedBody: string
  label: string
  onBody: (body: string) => void
  onSubmit: () => void
  uploadImage: (file: File) => Promise<{ url: string; name: string }>
  onDiagram: () => void
  apiRef: React.MutableRefObject<VisualEditorApi | null>
  /** this text cannot be edited visually: continue in Markdown */
  onFallback: (reason: FallbackReason | LiveFailure) => void
  onLive: (live: { active: boolean; peers: Peer[]; connected: boolean }) => void
  onSaved: (version: number, title: string | null, by: string | null) => void
  /** the live session ended: the page was changed elsewhere, or this user may not edit any more */
  onEnded: (why: 'reset' | 'forbidden', body: string, version: number) => void
}

interface Ready { session: LiveSession | null; content: JSONContent | undefined; eol: '\n' | '\r\n' }

export default function VisualEditor(props: VisualEditorProps) {
  const [ready, setReady] = useState<Ready | null>(null)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    const { body, savedBody, pageId, onFallback, onLive } = latest.current
    setReady(null)
    const parsed = parseMarkdown(body)
    if (!parsed.ok) { onFallback(parsed.reason); return }
    const offline = () => setReady({ session: null, content: parsed.doc, eol: parsed.eol })
    const ws = getWsUrl()
    if (!ws || typeof WebSocket === 'undefined') { offline(); return }
    let session: LiveSession | null = null
    let connected = true
    const report = () => latest.current.onLive({ active: !!session?.ready, peers: session?.peers ?? [], connected })
    const s: LiveSession = new LiveSession({
      url: `${ws.replace(/\/ws$/, '/ws/collab')}?page=${pageId}`,
      localBody: body,
      savedBody,
      ticket: async () => {
        const res = await fetch('/rest/api/2/realtime/ticket', { method: 'POST', credentials: 'include' })
        return res.ok ? ((await res.json()).ticket as string) : null
      },
      events: {
        // the eol of the page is kept; a draft is always written with it
        onReady: () => { session = s; setReady({ session: s, content: undefined, eol: parsed.eol }); report() },
        onUnavailable: (reason) => { if (reason === 'offline') offline(); else latest.current.onFallback(reason) },
        onPeers: () => { if (session) report() },
        onStatus: (on) => { connected = on; report() },
        onSaved: (v, title, by) => latest.current.onSaved(v, title, by),
        onReset: () => latest.current.onEnded('reset', latest.current.apiRef.current?.getBody() ?? latest.current.body, s.version),
        onForbidden: () => latest.current.onEnded('forbidden', '', s.version),
      },
    })
    return () => { s.destroy(); onLive({ active: false, peers: [], connected: true }) }
    // one session per mounted editor; the text is only read when it starts
  }, [props.pageId])

  if (!ready) return <BlockSkeleton />
  return <Surface key={ready.session ? 'live' : 'local'} {...props} {...ready} />
}

function Surface(props: VisualEditorProps & Ready) {
  const { tr } = useI18n()
  const { data: me } = useMyself()
  const { session, content, eol, apiRef } = props
  const latest = useRef(props)
  latest.current = props
  const [menu, setMenuState] = useState<MenuState | null>(null)
  const menuRef = useRef<MenuState | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [extensions] = useState(() => {
    const host = { get: () => menuRef.current, set: (m: MenuState | null) => { menuRef.current = m; setMenuState(m) } }
    return [
      ...editorExtensions({ collaboration: !!session }),
      menuExtension(host, slashItems(tr, () => latest.current.onDiagram())),
      ...(session ? [
        Collaboration.configure({ document: session.doc, field: FRAGMENT }),
        CollaborationCaret.configure({ provider: session, user: { name: me?.displayName ?? '', color: '#0052CC' } }),
      ] : []),
    ]
  })

  const editor = useEditor({
    extensions,
    content,
    immediatelyRender: false,
    onUpdate: ({ editor: e }) => latest.current.onBody(serializeMarkdown(e.state.doc, latest.current.eol)),
    editorProps: {
      attributes: { class: 'rich-text pe-content', role: 'textbox', 'aria-multiline': 'true', 'aria-label': props.label },
      handleKeyDown: (_view, e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); latest.current.onSubmit(); return true }
        return false
      },
      handlePaste: (view, e) => {
        const image = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'))
        if (!image || /<table[\s>]/i.test(e.clipboardData?.getData('text/html') ?? '')) return false
        setError(null)
        latest.current.uploadImage(image).then(
          (up) => latest.current.apiRef.current?.insertImage(up.name.replace(/[\[\]\n]/g, ' '), up.url),
          (err) => setError(err instanceof Error ? err.message : tr('Upload failed')),
        )
        return true
      },
    },
  })

  useEffect(() => {
    if (!editor) return
    const api: VisualEditorApi = {
      getBody: () => serializeMarkdown(editor.state.doc, latest.current.eol),
      live: () => (session?.ready && session.epoch ? { epoch: session.epoch, version: session.version } : null),
      flush: () => session?.flush(),
      insertImage: (alt, url) => { editor.chain().focus().insertContent({ type: 'image', attrs: { src: url, alt } }).run() },
      discard: () => session?.discard(),
    }
    apiRef.current = api
    // a shared draft may already differ from the saved page
    if (session) {
      const text = api.getBody()
      latest.current.onBody(text)
      if (text !== latest.current.savedBody) toast(tr('You are continuing a shared draft with unsaved changes'), 'info')
    } else editor.commands.focus()
    return () => { if (apiRef.current === api) apiRef.current = null }
  }, [editor, session, apiRef])

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => e && ({
      bold: e.isActive('bold'), italic: e.isActive('italic'), strike: e.isActive('strike'), code: e.isActive('code'), link: e.isActive('link'),
      heading: e.isActive('heading'), bullet: e.isActive('bulletList'), number: e.isActive('orderedList'), quote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'), table: e.isActive('table'),
    }),
  })

  if (!editor) return <BlockSkeleton />
  const chain = () => editor.chain().focus()
  const link = async () => {
    const current = (editor.getAttributes('link').href as string | undefined) ?? ''
    const url = await promptDialog(tr('Link'), { defaultValue: current, placeholder: 'https://' })
    if (url === null) return
    if (!url.trim()) { chain().extendMarkRange('link').unsetLink().run(); return }
    if (!isSafeLinkUrl(url.trim())) { setError(tr('This address cannot be used as a link')); return }
    if (editor.state.selection.empty && !editor.isActive('link')) chain().insertContent({ type: 'text', text: url.trim(), marks: [{ type: 'link', attrs: { href: url.trim() } }] }).run()
    else chain().extendMarkRange('link').setLink({ href: url.trim() }).run()
  }
  const tools: Array<[string, React.ReactNode, boolean | undefined, () => void]> = [
    [tr('Bold'), <Bold key="i" className="w-4 h-4" />, active?.bold, () => chain().toggleBold().run()],
    [tr('Italic'), <Italic key="i" className="w-4 h-4" />, active?.italic, () => chain().toggleItalic().run()],
    [tr('Strikethrough'), <Strikethrough key="i" className="w-4 h-4" />, active?.strike, () => chain().toggleStrike().run()],
    [tr('Inline code'), <Code key="i" className="w-4 h-4" />, active?.code, () => chain().toggleCode().run()],
    [tr('Link'), <Link2 key="i" className="w-4 h-4" />, active?.link, () => void link()],
    [tr('Heading'), <Heading2 key="i" className="w-4 h-4" />, active?.heading, () => chain().toggleHeading({ level: 2 }).run()],
    [tr('Bulleted list'), <List key="i" className="w-4 h-4" />, active?.bullet, () => chain().toggleBulletList().run()],
    [tr('Numbered list'), <ListOrdered key="i" className="w-4 h-4" />, active?.number, () => chain().toggleOrderedList().run()],
    [tr('Task list'), <ListChecks key="i" className="w-4 h-4" />, false, () => {
      const c = chain()
      if (!editor.isActive('bulletList')) c.toggleBulletList()
      c.updateAttributes('listItem', { checked: editor.getAttributes('listItem').checked === false ? null : false }).run()
    }],
    [tr('Quote'), <Quote key="i" className="w-4 h-4" />, active?.quote, () => chain().toggleBlockquote().run()],
    [tr('Code block'), <FileCode key="i" className="w-4 h-4" />, active?.codeBlock, () => chain().toggleCodeBlock().run()],
    [tr('Table'), <Table2 key="i" className="w-4 h-4" />, active?.table, () => { if (!editor.isActive('table')) chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() }],
  ]
  const tableTools: Array<[string, () => void]> = [
    [tr('Add row'), () => chain().addRowAfter().run()],
    [tr('Add column'), () => chain().addColumnAfter().run()],
    [tr('Delete row'), () => chain().deleteRow().run()],
    [tr('Delete column'), () => chain().deleteColumn().run()],
    [tr('Delete table'), () => chain().deleteTable().run()],
  ]
  const at = menu?.rect

  return (
    <div className="pe rounded-lg border border-[var(--surface-3)] bg-[var(--surface-1)] focus-within:ring-2 focus-within:ring-[var(--brand-500)]">
      <div role="toolbar" aria-label={tr('Formatting')} className="sticky top-14 z-10 flex flex-wrap items-center gap-0.5 rounded-t-lg border-b border-[var(--surface-3)] bg-[var(--surface-1)] px-2 py-1">
        {tools.map(([label, icon, on, run]) => (
          <button key={label} type="button" aria-label={label} title={label} aria-pressed={!!on} onMouseDown={(e) => e.preventDefault()} onClick={run}
            className={`p-1.5 rounded hover:bg-[var(--surface-2)] ${on ? 'bg-[var(--surface-2)] text-[var(--text-primary)]' : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'}`}>
            {icon}
          </button>
        ))}
        {active?.table && tableTools.map(([label, run]) => (
          <button key={label} type="button" className="rounded px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-2)]" onMouseDown={(e) => e.preventDefault()} onClick={run}>{label}</button>
        ))}
        <button type="button" className="veqsio-btn-ghost ml-auto" onClick={props.onDiagram}>{tr('Diagram')}</button>
      </div>
      <EditorContent editor={editor} />
      <div className="flex items-center justify-between gap-2 border-t border-[var(--surface-3)] px-3 py-1 text-xs text-[var(--text-tertiary)]">
        <span>{tr('Type / for commands, @ to mention')}</span>
        <span role="status" aria-live="polite" className="text-[var(--error)]">{error ?? ''}</span>
      </div>
      {menu && at && menu.items.length > 0 && (
        <ul
          role="listbox"
          aria-label={menu.kind === 'slash' ? tr('Commands') : tr('Mention suggestions')}
          className="fixed z-50 w-64 max-h-64 overflow-auto rounded-lg border border-[var(--surface-4)] bg-[var(--surface-0)] p-1 shadow-lg"
          style={{ left: Math.min(at.left, window.innerWidth - 270), ...(at.bottom + 270 > window.innerHeight ? { bottom: window.innerHeight - at.top + 4 } : { top: at.bottom + 4 }) }}
        >
          {menu.items.map((item, i) => (
            <li key={item.key} role="option" aria-selected={i === menu.active}
              ref={i === menu.active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onMouseDown={(e) => { e.preventDefault(); menu.pick(item) }}
              className={`flex cursor-pointer items-center justify-between gap-2 rounded px-3 py-1.5 text-sm ${i === menu.active ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]'}`}>
              <span>{item.label}</span>
              {item.hint && <span className="text-xs text-[var(--text-tertiary)]">{item.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
