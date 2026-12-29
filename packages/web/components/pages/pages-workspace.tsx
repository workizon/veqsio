'use client'


import { ListSkeleton } from '@/components/skeleton'
import { PageHeader } from '@/components/page-header'
import { getIntlLocale } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Archive, ArchiveRestore, Bug, Download, FileText, FolderInput, History, LayoutTemplate, ListTree, Lock, Maximize2, Minimize2, Pencil, Plus, Search, ShieldCheck, Unlock } from 'lucide-react'
import { AppLayout } from '@/components/app-layout'
import { EmptyState } from '@/components/empty-state'
import { Modal } from '@/components/modal'
import { PageEditor } from './page-editor'
import type { VisualEditorApi } from './visual-editor'
import { toast } from '@/components/toast'
import { useMermaid } from '@/hooks/use-mermaid'
import { useTableTools } from '@/hooks/use-table-tools'
import { uploadPageImage } from '@/hooks/use-pages'
import { useFeatures } from '@/hooks/use-features'
import { useProjects } from '@/hooks/use-project-admin'
import { useArchivePage, useCreatePage, useMovePage, usePage, usePageSearch, usePages, useUpdatePage, type PageDetail } from '@/hooks/use-pages'
import { ancestorIds, renderPage, snippetParts, type PageSummary } from '@/lib/pages'
import { ConvertToIssueDialog } from './convert-issue-dialog'
import { HistoryDrawer } from './history-drawer'
import { RestrictionsDialog } from './restrictions-dialog'
import { PageComments } from './page-comments'
import { PublishButton } from './publish-button'
import { describeSelection, type TextAnchor } from '@/lib/page-anchor'
import { PageWatchButton } from './page-watch-button'
import { PageTree } from './page-tree'
import { PageAttachments } from './page-attachments'
import { TemplatePicker, useTemplateBody } from './template-picker'
import { SaveTemplateDialog, TemplatesDialog } from './templates-dialog'
import { Portal } from '@/components/portal'
import { confirmDialog } from '@/components/dialogs'
import { DrawioDialog } from './drawio-dialog'
import { bytesToDataUri, isDrawioPng } from '@/lib/drawio'
import { buildExportHtml, collectExportBody, downloadBlob, exportFileName, printHtml } from '@/lib/page-export'
import { DraftNotice } from '@/components/draft-notice'
import { useDraft } from '@/hooks/use-draft'
import { useMyself } from '@/hooks/use-issues'
import { pageDraftKey } from '@/lib/drafts'

/**
 * The Pages screen: scope switcher and search on top, page tree on the left, the page in the middle and its table of
 * contents, linked issues and details on the right. `scopeKey` is a project key, null for the workspace, or undefined
 * when it should follow the open page (route /pages/[id]).
 */
export function PagesWorkspace({ scopeKey, pageId }: { scopeKey?: string | null; pageId: number | null }) {
  const { tr } = useI18n();

  const router = useRouter()
  const { isEnabled, loaded } = useFeatures()
  const projects = useProjects()
  const page = usePage(pageId)
  const scope: string | null | undefined = scopeKey !== undefined ? scopeKey : pageId === null ? null : page.data ? page.data.projectKey : undefined
  const list = usePages(scope === undefined ? null : scope)
  const [focus, setFocus] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [debounced, setDebounced] = useState('')
  const [creating, setCreating] = useState<{ parentId: number | null } | null>(null)
  const search = usePageSearch(debounced, scope === undefined ? null : scope)

  useEffect(() => { const t = setTimeout(() => setDebounced(searchText), 250); return () => clearTimeout(t) }, [searchText])
  useEffect(() => {
    if (!focus) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) setFocus(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focus])

  if (loaded && !isEnabled('pages')) {
    return <AppLayout><EmptyState icon="archive" title={tr('Pages are switched off')} description={tr('An administrator turned the Wiki / Pages feature off for this instance.')} /></AppLayout>
  }

  const switchScope = (value: string) => router.push(value ? `/projects/${encodeURIComponent(value)}/pages` : '/pages')
  const canCreateHere = true // the server decides (project pages need Edit issues); a refusal is shown as a message
  const showSearch = debounced.trim().length >= 2

  return (
    <AppLayout>
      <div>
        {!focus && (
          <>
            <PageHeader
              title={tr('Pages')}
              breadcrumb={[{ label: tr('Pages'), href: '/pages' }, ...(scope ? [{ label: scope, href: `/projects/${scope}/pages` }] : [])]}
              actions={<>
              <label className="flex items-center gap-2 text-sm">
                <span className="sr-only sm:not-sr-only">{tr('Space')}</span>
                <select className="veqsio-input" aria-label={tr('Choose workspace or project pages')} value={scope ?? ''} onChange={(e) => switchScope(e.target.value)}>
                  <option value="">{tr('Workspace')}</option>
                  {(projects.data ?? []).map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
                </select>
              </label>
              <button type="button" className="veqsio-btn-primary" onClick={() => setCreating({ parentId: null })}><Plus className="w-4 h-4" aria-hidden /> {tr('New page')}</button>
              </>}
            />
          </>
        )}

        <div className={`grid gap-6 ${focus ? 'grid-cols-1' : 'lg:grid-cols-[260px_minmax(0,1fr)]'}`}>
          {!focus && (
            <nav aria-label={tr('Page navigation')} className="max-h-56 lg:max-h-[calc(100dvh-12rem)] overflow-y-auto self-start border-r border-[var(--surface-3)] pr-3">
              <div className="relative mb-3">
                <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" aria-hidden />
                <input type="search" className="veqsio-input w-full pl-8" placeholder={tr('Search pages')} aria-label={tr('Search pages')} value={searchText} onChange={(e) => setSearchText(e.target.value)} />
              </div>
              {showSearch ? (
                <div aria-live="polite">
                  {search.isLoading && <ListSkeleton />}
                  {search.isError && <p role="alert" className="text-sm text-red-600">{tr('Search failed.')}</p>}
                  {search.data && search.data.length === 0 && <p className="text-sm text-[var(--text-secondary)] px-1">{tr('No pages match “')}{debounced}{tr('”.')}</p>}
                  <ul className="space-y-2">
                    {search.data?.map((h) => (
                      <li key={h.id}>
                        <Link href={`/pages/${h.id}`} className="block rounded-md p-2 hover:bg-[var(--surface-2)]">
                          <span className="block text-sm font-medium">{h.title}</span>
                          <span className="block text-xs text-[var(--text-tertiary)]">{h.projectKey ?? tr('Workspace')}</span>
                          <span className="block text-xs text-[var(--text-secondary)] break-words">
                            {snippetParts(h.snippet).map((s, i) => s.match ? <mark key={i} className="veqsio-hl">{s.text}</mark> : <span key={i}>{s.text}</span>)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : list.isLoading || scope === undefined ? <ListSkeleton />
                : list.isError ? <p role="alert" className="text-sm text-red-600 px-1">{tr('Could not load the pages.')}</p>
                : <PageTree pages={list.data ?? []} currentId={pageId} onCreate={(parentId) => setCreating({ parentId })} canCreate={canCreateHere} />}
            </nav>
          )}

          <main className="min-w-0">
            {pageId === null ? (
              <Landing pages={list.data} loading={list.isLoading} scope={scope ?? null} onCreate={() => setCreating({ parentId: null })} />
            ) : page.isLoading ? <ListSkeleton />
              : page.isError ? (
                <EmptyState icon="inbox" title={tr('Page not found')} description={tr('It does not exist, was removed, or you are not allowed to see it.')} action={<Link className="veqsio-btn-secondary" href="/pages">{tr('Back to Pages')}</Link>} />
              ) : page.data ? (
                <PageView key={page.data.id} page={page.data} pages={list.data ?? []} focus={focus} onFocus={setFocus} />
              ) : null}
          </main>

          {creating && (
            <NewPageDialog
              scope={scope ?? null}
              parentId={creating.parentId}
              pages={list.data ?? []}
              onClose={() => setCreating(null)}
              onCreated={(id) => { setCreating(null); router.push(`/pages/${id}`) }}
            />
          )}
        </div>
      </div>
    </AppLayout>
  )
}

function Landing({ pages, loading, scope, onCreate }: { pages: PageSummary[] | undefined; loading: boolean; scope: string | null; onCreate: () => void }) {
  const { tr } = useI18n();

  if (loading) return <ListSkeleton />
  if (!pages?.length) {
    return <EmptyState icon="archive" title={tr('No pages yet')} description={scope ? tr('Write the first page for project {scope}: documentation, decisions, meeting notes.', { scope }) : tr('Write the first workspace page. Every signed-in user can read it.')} action={<button type="button" className="veqsio-btn-primary" onClick={onCreate}>{tr('Create a page')}</button>} />
  }
  const recent = [...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 12)
  return (
    <section aria-labelledby="recent-pages">
      <h2 id="recent-pages" className="text-heading-2 mb-3">{tr('Recently updated')}</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {recent.map((p) => (
          <li key={p.id}>
            <Link href={`/pages/${p.id}`} className="veqsio-card p-3 flex items-start gap-2 hover:border-[var(--brand-300)]">
              <FileText className="w-4 h-4 mt-0.5 text-[var(--text-tertiary)]" aria-hidden />
              <span className="min-w-0">
                <span className="block font-medium truncate">{p.title}</span>
                <span className="block text-xs text-[var(--text-secondary)]">{p.author?.displayName ?? tr('Unknown')} · {new Date(p.updatedAt).toLocaleDateString(getIntlLocale())}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

function NewPageDialog({ scope, parentId, pages, onClose, onCreated }: { scope: string | null; parentId: number | null; pages: PageSummary[]; onClose: () => void; onCreated: (id: number) => void }) {
  const { tr } = useI18n();

  const create = useCreatePage()
  const [title, setTitle] = useState('')
  const [parent, setParent] = useState<number | null>(parentId)
  const [template, setTemplate] = useState('')
  const [managing, setManaging] = useState(false)
  const templateBody = useTemplateBody(scope, template)
  // shown instead of this dialog (not inside it): two modals would share Escape and the form submit
  if (managing) return <TemplatesDialog scope={scope} onClose={() => setManaging(false)} />
  return (
    <Modal isOpen onClose={onClose} title={scope ? tr('New {scope} page', { scope }) : tr('New workspace page')}>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault()
        create.mutate({ title, parentId: parent, projectKey: scope, body: templateBody }, { onSuccess: (r) => onCreated(r.id), onError: (err) => toast(err.message, 'error') })
      }}>
        <div>
          <label htmlFor="np-title" className="block text-sm font-medium mb-1">{tr('Title')}</label>
          <input id="np-title" className="veqsio-input w-full" value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} required autoFocus />
        </div>
        <div>
          <label htmlFor="np-parent" className="block text-sm font-medium mb-1">{tr('Parent page')}</label>
          <select id="np-parent" className="veqsio-input w-full" value={parent ?? ''} onChange={(e) => setParent(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{tr('None (top level)')}</option>
            {pages.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </div>
        <TemplatePicker scope={scope} value={template} onChange={setTemplate} onManage={() => setManaging(true)} />
        <div className="flex justify-end gap-2">
          <button type="button" className="veqsio-btn-ghost" onClick={onClose}>{tr('Cancel')}</button>
          <button type="submit" className="veqsio-btn-primary" disabled={!title.trim() || create.isPending}>{tr('Create')}</button>
        </div>
      </form>
    </Modal>
  )
}

function PageView({ page, pages, focus, onFocus }: { page: PageDetail; pages: PageSummary[]; focus: boolean; onFocus: (v: boolean) => void }) {
  const { tr } = useI18n();

  const projects = useProjects()
  const update = useUpdatePage(page.id)
  const archive = useArchivePage(page.id)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(page.title)
  const [body, setBody] = useState(page.body)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [restrictionsOpen, setRestrictionsOpen] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  // draw.io: a new diagram (appended to the text being edited) or an existing one opened from the page (replaced in place)
  const [diagram, setDiagram] = useState<{ mode: 'new' } | { mode: 'edit'; url: string; png: string } | null>(null)
  const [moveOpen, setMoveOpen] = useState(false)
  const [selection, setSelection] = useState('')
  const [convertText, setConvertText] = useState<string | null>(null)
  const [quote, setQuote] = useState<TextAnchor | null>(null)
  const anchorRef = useRef<TextAnchor | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  const projectKeys = useMemo(() => new Set((projects.data ?? []).map((p) => p.key)), [projects.data])
  const rendered = useMemo(() => renderPage(page.body, projectKeys.size ? projectKeys : undefined), [page.body, projectKeys])
  useMermaid(contentRef, rendered.html)
  useTableTools(contentRef, rendered.html, { sort: tr('Click to sort'), filter: tr('Filter rows') })
  // Same element while the text is the same: a new innerHTML object on every render would rebuild the page under the
  // reader's selection (losing clicks, highlights, sorted tables and drawn diagrams).
  const content = useMemo(() => <div className="rich-text pages-body" dangerouslySetInnerHTML={{ __html: rendered.html }} />, [rendered.html])
  const { canEdit, canLock, canComment } = page.permissions
  const dirty = editing && (title !== page.title || body !== page.body)

  // The editor (visual with live co-editing, or Markdown). A save is checked against the version the edit started from,
  // not against whatever the page query has fetched since.
  const editorApi = useRef<VisualEditorApi | null>(null)
  const baseVersion = useRef(page.version)
  const baseTitle = useRef(page.title)
  if (!editing) { baseVersion.current = page.version; baseTitle.current = page.title }
  const [live, setLive] = useState({ active: false, others: 0 })
  const onLiveChange = useCallback((next: { active: boolean; others: number }) => setLive((l) => (l.active === next.active && l.others === next.others ? l : next)), [])

  // Autosaved draft of an unsaved edit (only while it differs from the saved page). Offered again when the page is opened.
  const { data: me } = useMyself()
  // (a live session keeps its own shared draft on the server)
  const draftValue = useMemo(() => ({ title: dirty && !live.active ? title : '', body: dirty && !live.active ? body : '' }), [dirty, live.active, title, body])
  const saved = useDraft({
    key: me && canEdit && !page.archived ? pageDraftKey(me.id, page.id) : null,
    value: draftValue,
    onRestore: (d) => {
      if ((d.title || d.body) && (d.title !== page.title || d.body !== page.body)) { setTitle(d.title || page.title); setBody(d.body); setEditing(true) }
    },
    onDiscard: () => { setTitle(page.title); setBody(page.body); setEditing(false) },
  })

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // Keyboard shortcuts (ignored while typing): E edit, Shift+L lock / unlock, Shift+R archive / restore.
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || editing || historyOpen || moveOpen || restrictionsOpen || templateOpen) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.key === 'e' && !e.shiftKey && canEdit && !page.archived) { e.preventDefault(); setTitle(page.title); setBody(page.body); setEditing(true) }
      else if (e.key === 'L' && e.shiftKey && canLock) { e.preventDefault(); update.mutate({ locked: !page.locked }, { onError: (err) => toast(err.message, 'error') }) }
      else if (e.key === 'R' && e.shiftKey && (canEdit || page.archived)) {
        e.preventDefault()
        if (page.archived || (await confirmDialog(tr('Archive this page and the pages below it? You can restore them later.')))) archive.mutate(!page.archived, { onSuccess: () => toast(page.archived ? tr('Page restored') : tr('Page archived'), 'success'), onError: (err) => toast(err.message, 'error') })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing, historyOpen, moveOpen, restrictionsOpen, templateOpen, canEdit, canLock, page, update, archive])

  const readSelection = () => {
    const sel = window.getSelection()
    const text = sel && !sel.isCollapsed ? sel.toString().trim() : ''
    const inside = !!(sel && sel.anchorNode && contentRef.current?.contains(sel.anchorNode))
    setSelection(inside ? text.slice(0, 20000) : '')
    anchorRef.current = inside && text ? describeSelection(contentRef.current!, sel!.getRangeAt(0)) : null
  }

  const save = async (retried?: unknown) => {
    const api = editorApi.current
    api?.flush()
    const session = api?.live() ?? null
    const expectedVersion = session?.version ?? baseVersion.current
    // an untouched title follows what others in the live session saved
    const nextTitle = title === baseTitle.current && session ? undefined : title.trim()
    try {
      const r = await update.mutateAsync({ title: nextTitle, body: api?.getBody() ?? body, expectedVersion, collabEpoch: session?.epoch })
      saved.clear(); toast(r.changed ? tr('Page saved') : tr('No changes to save'), 'success'); setEditing(false)
    } catch (e: any) {
      // someone in the same live session saved a moment earlier: the shared text holds both, save it again
      if (e.status === 409 && session && retried !== true) {
        await new Promise((r) => setTimeout(r, 800))
        const now = editorApi.current?.live()
        if (now && now.version > expectedVersion) return save(true)
      }
      toast(e.status === 409 ? tr('Someone else changed this page. Copy your text, reload the page and apply it again.') : e.message, 'error')
    }
  }
  const cancel = async () => {
    if (live.active && live.others > 0) {
      if (dirty && !(await confirmDialog(tr('Others are still editing. Your unsaved changes stay in the shared draft. Leave?')))) return
    } else if (dirty) {
      if (!(await confirmDialog(tr('Discard your changes?')))) return
      editorApi.current?.discard()
    }
    saved.clear(); setEditing(false); setTitle(page.title); setBody(page.body)
  }

  const [exportOpen, setExportOpen] = useState(false)
  const runExport = async (kind: 'pdf' | 'word' | 'md') => {
    setExportOpen(false)
    try {
      if (kind === 'md') { downloadBlob(new Blob([page.body], { type: 'text/markdown;charset=utf-8' }), exportFileName(page.title, 'md')); return }
      const root = contentRef.current
      if (!root) return
      const html = buildExportHtml({ title: page.title, bodyHtml: await collectExportBody(root), lang: document.documentElement.lang || 'en', word: kind === 'word' })
      if (kind === 'word') downloadBlob(new Blob(['\ufeff', html], { type: 'application/msword' }), exportFileName(page.title, 'doc'))
      else if (!printHtml(html)) toast(tr('Allow pop-ups for this site to print the page'), 'error')
    } catch (e) {
      toast(e instanceof Error ? e.message : tr('Export failed'), 'error')
    }
  }
  const pageImagePrefix = `/rest/api/2/pages/${page.id}/images/`
  const saveNewDiagram = async (file: File) => {
    const up = await uploadPageImage(page.id, file)
    if (editorApi.current) editorApi.current.insertImage(tr('Diagram'), up.url)
    else setBody((b) => `${b.replace(/\s+$/, '')}\n\n![${tr('Diagram')}](${up.url})\n`)
    toast(tr('Diagram added'), 'success')
  }
  const saveEditedDiagram = (oldUrl: string) => async (file: File) => {
    const up = await uploadPageImage(page.id, file)
    const next = page.body.split(oldUrl).join(up.url)
    await update.mutateAsync({ body: next, expectedVersion: page.version })
    toast(tr('Diagram saved'), 'success')
  }
  // a click on a diagram picture of this page (a PNG with the diagram inside) opens it in the editor
  const onBodyClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement
    if (!canEdit || page.archived || t.tagName !== 'IMG') return
    const src = (t.getAttribute('src') || '')
    if (!src.startsWith(pageImagePrefix)) return
    try {
      const bytes = new Uint8Array(await (await fetch(src, { credentials: 'include' })).arrayBuffer())
      if (isDrawioPng(bytes)) setDiagram({ mode: 'edit', url: src, png: bytesToDataUri(bytes) })
    } catch { /* an ordinary picture: nothing to edit */ }
  }

  const crumbs = [...page.ancestors]

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
      <article className={`min-w-0 ${focus ? 'max-w-3xl mx-auto w-full' : ''}`} aria-labelledby="page-title">
        {crumbs.length > 0 && (
          <nav aria-label={tr('Page path')} className="text-xs text-[var(--text-secondary)] mb-2 flex flex-wrap gap-1">
            {crumbs.map((a) => <span key={a.id}><Link className="hover:underline" href={`/pages/${a.id}`}>{a.title}</Link> /</span>)}
          </nav>
        )}
        <div className="flex flex-wrap items-start gap-2 mb-4">
          {editing ? (
            <input aria-label={tr('Page title')} className="veqsio-input flex-1 text-xl font-semibold" value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} />
          ) : (
            <h1 id="page-title" className="text-heading-1 flex-1 min-w-0 break-words">
              {page.title}
              {page.locked && <Lock className="inline w-5 h-5 ml-2 text-[var(--text-tertiary)]" aria-label={tr('Locked')} />}
            </h1>
          )}
          <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label={tr('Page actions')}>
            {editing ? (
              <>
                <button type="button" className="veqsio-btn-primary" disabled={!title.trim() || update.isPending} onClick={() => void save()}>{tr('Save')}</button>
                <button type="button" className="veqsio-btn-ghost" onClick={() => void cancel()}>{tr('Cancel')}</button>
              </>
            ) : (
              <>
                {canEdit && <button type="button" className="veqsio-btn-secondary" title={tr('Edit (E)')} aria-keyshortcuts="e" onClick={() => { setTitle(page.title); setBody(page.body); setEditing(true) }}><Pencil className="w-4 h-4" aria-hidden /> {tr('Edit')}</button>}
                <div className="relative">
                  <button type="button" className="veqsio-btn-ghost" aria-haspopup="menu" aria-expanded={exportOpen} onClick={() => setExportOpen((v) => !v)}><Download className="w-4 h-4" aria-hidden /> {tr('Export')}</button>
                  {exportOpen && (
                    <div role="menu" className="absolute z-20 mt-1 min-w-[12rem] rounded-lg border border-[var(--surface-4)] bg-[var(--surface-0)] p-1 shadow-lg" onMouseLeave={() => setExportOpen(false)}>
                      <button role="menuitem" type="button" className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--surface-2)]" onClick={() => runExport('pdf')}>{tr('PDF (print)')}</button>
                      <button role="menuitem" type="button" className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--surface-2)]" onClick={() => runExport('word')}>{tr('Word (.doc)')}</button>
                      <button role="menuitem" type="button" className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--surface-2)]" onClick={() => runExport('md')}>{tr('Markdown (.md)')}</button>
                    </div>
                  )}
                </div>
                <PageWatchButton pageId={page.id} />
                <button type="button" className="veqsio-btn-ghost" onClick={() => setHistoryOpen(true)}><History className="w-4 h-4" aria-hidden /> {tr('History')}</button>
                <button type="button" className="veqsio-btn-ghost" onClick={() => setTemplateOpen(true)}><LayoutTemplate className="w-4 h-4" aria-hidden /> {tr('Save as template')}</button>
                <PublishButton pageId={page.id} projectPage={page.projectKey !== null} />
                {page.permissions.canManageRestrictions && (
                  <button type="button" className="veqsio-btn-ghost" onClick={() => setRestrictionsOpen(true)}>
                    <ShieldCheck className="w-4 h-4" aria-hidden /> {tr('Restrictions')}{(page.restricted?.view || page.restricted?.edit) && <span className="ml-1 rounded bg-[var(--surface-3)] px-1.5 text-xs">{tr('On')}</span>}
                  </button>
                )}
                {canEdit && <button type="button" className="veqsio-btn-ghost" onClick={() => setMoveOpen(true)}><FolderInput className="w-4 h-4" aria-hidden /> {tr('Move')}</button>}
                {canLock && (
                  <button type="button" className="veqsio-btn-ghost" disabled={update.isPending} title={tr('Lock or unlock (Shift+L)')} aria-keyshortcuts="Shift+L"
                    onClick={() => update.mutate({ locked: !page.locked }, { onError: (e) => toast(e.message, 'error') })}>
                    {page.locked ? <><Unlock className="w-4 h-4" aria-hidden /> {tr('Unlock')}</> : <><Lock className="w-4 h-4" aria-hidden /> {tr('Lock')}</>}
                  </button>
                )}
                {(canEdit || page.archived) && (
                  <button type="button" className="veqsio-btn-ghost" disabled={archive.isPending} title={tr('Archive or restore (Shift+R)')} aria-keyshortcuts="Shift+R"
                    onClick={async () => { if (page.archived || (await confirmDialog(tr('Archive this page and the pages below it? You can restore them later.')))) archive.mutate(!page.archived, { onSuccess: () => toast(page.archived ? tr('Page restored') : tr('Page archived'), 'success'), onError: (e) => toast(e.message, 'error') }) }}>
                    {page.archived ? <><ArchiveRestore className="w-4 h-4" aria-hidden /> {tr('Restore')}</> : <><Archive className="w-4 h-4" aria-hidden /> {tr('Archive')}</>}
                  </button>
                )}
              </>
            )}
            <button type="button" className="veqsio-btn-ghost" aria-pressed={focus} onClick={() => onFocus(!focus)}>
              {focus ? <><Minimize2 className="w-4 h-4" aria-hidden /> {tr('Exit focus')}</> : <><Maximize2 className="w-4 h-4" aria-hidden /> {tr('Focus')}</>}
            </button>
          </div>
        </div>

        {page.archived && <p role="status" className="mb-4 rounded-md border border-[var(--surface-4)] bg-[var(--surface-2)] px-3 py-2 text-sm">{tr('This page is archived and read-only. Use Restore to bring it back.')}</p>}
        {page.locked && !canEdit && !page.archived && <p role="status" className="mb-4 rounded-md border border-[var(--surface-4)] bg-[var(--surface-2)] px-3 py-2 text-sm">{tr('This page is locked. Only its author and administrators can edit it.')}</p>}

        <DraftNotice savedAt={saved.restored?.savedAt ?? null} onDiscard={saved.discard} className="mb-4" />

        {editing ? (
          <PageEditor
            pageId={page.id} body={body} savedBody={page.body} onBody={setBody} onSubmit={() => void save()} onDiagram={() => setDiagram({ mode: 'new' })}
            apiRef={editorApi} onLiveChange={onLiveChange}
            onSaved={(version, savedTitle) => {
              baseVersion.current = version
              if (savedTitle) { const was = baseTitle.current; baseTitle.current = savedTitle; setTitle((t) => (t === was ? savedTitle : t)) }
            }}
            onDetached={(version) => { baseVersion.current = version }}
            onForbidden={() => { saved.clear(); setEditing(false); setTitle(page.title); setBody(page.body) }}
          />
        ) : (
          <>
            {selection && (
              <div role="region" aria-label={tr('Selected text')} className="sticky top-16 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--surface-4)] bg-[var(--surface-0)] px-3 py-2 shadow-sm text-sm">
                <span className="flex-1 min-w-0 truncate text-[var(--text-secondary)]">&ldquo;{selection}&rdquo;</span>
                <button type="button" className="veqsio-btn-secondary" onClick={() => setConvertText(selection)}><Bug className="w-4 h-4" aria-hidden /> {tr('Create issue')}</button>
                {canComment && <button type="button" className="veqsio-btn-ghost" onClick={() => { setQuote(anchorRef.current); document.getElementById('page-comments-heading')?.scrollIntoView({ behavior: 'smooth' }) }}>{tr('Comment on this')}</button>}
              </div>
            )}
            <div ref={contentRef} onMouseUp={readSelection} onKeyUp={readSelection} onClick={onBodyClick}>
              {rendered.html
                ? content
                : <p className="text-[var(--text-secondary)]">{tr('This page is empty.')}{canEdit ? tr(' Choose Edit to write something.') : ''}</p>}
            </div>
            <PageComments pageId={page.id} canComment={canComment} quote={quote} onClearQuote={() => setQuote(null)} contentRef={contentRef} html={rendered.html} />
          </>
        )}
      </article>

      {!focus && (
        <aside aria-label={tr('Page details')} className="space-y-4 self-start xl:sticky xl:top-20">
          {rendered.toc.length > 0 && (
            <section className="veqsio-card p-3" aria-labelledby="toc-heading">
              <h2 id="toc-heading" className="text-sm font-semibold flex items-center gap-1.5 mb-2"><ListTree className="w-4 h-4" aria-hidden /> {tr('On this page')}</h2>
              <ul className="text-sm space-y-1">
                {rendered.toc.map((t) => (
                  <li key={t.id} style={{ paddingLeft: (t.level - 1) * 10 }}>
                    <a href={`#${t.id}`} className="text-[var(--text-secondary)] hover:text-[var(--brand-500)] hover:underline">{t.text}</a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="veqsio-card p-3" aria-labelledby="linked-heading">
            <h2 id="linked-heading" className="text-sm font-semibold flex items-center gap-1.5 mb-2"><Bug className="w-4 h-4" aria-hidden /> {tr('Linked issues')}</h2>
            {page.linkedIssues.length === 0 ? <p className="text-sm text-[var(--text-secondary)]">{tr('None yet. Select text in the page and choose Create issue.')}</p> : (
              <ul className="text-sm space-y-2">
                {page.linkedIssues.map((i) => (
                  <li key={i.id}>
                    <Link href={`/issues/${i.issueKey}`} className="text-[var(--brand-500)] hover:underline font-medium">{i.issueKey}</Link>{' '}
                    <span>{i.summary}</span>
                    {i.status && <span className="ml-1 text-xs text-[var(--text-tertiary)]">({i.status})</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="veqsio-card p-3 text-sm" aria-labelledby="info-heading">
            <h2 id="info-heading" className="text-sm font-semibold mb-2">{tr('Details')}</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[var(--text-secondary)]">
              <dt>{tr('Space')}</dt><dd>{page.projectKey ? `${page.projectName ?? ''} (${page.projectKey})` : tr('Workspace')}</dd>
              <dt>{tr('Author')}</dt><dd>{page.author?.displayName ?? tr('Unknown')}</dd>
              <dt>{tr('Updated')}</dt><dd>{new Date(page.updatedAt).toLocaleString(getIntlLocale())}</dd>
              <dt>{tr('Version')}</dt><dd>{page.version}</dd>
            </dl>
          </section>
          <PageAttachments pageId={page.id} canEdit={canEdit && !page.archived} />
        </aside>
      )}

      {diagram && <DrawioDialog initialPng={diagram.mode === 'edit' ? diagram.png : undefined} onSave={diagram.mode === 'edit' ? saveEditedDiagram(diagram.url) : saveNewDiagram} onClose={() => setDiagram(null)} />}
      {templateOpen && <SaveTemplateDialog scope={page.projectKey} title={page.title} body={page.body} restricted={!!page.restricted?.view} onClose={() => setTemplateOpen(false)} />}
      {restrictionsOpen && <RestrictionsDialog pageId={page.id} projectPage={page.projectKey !== null} onClose={() => setRestrictionsOpen(false)} />}
      {historyOpen && <Portal><HistoryDrawer pageId={page.id} canRestore={canEdit && !page.archived} onClose={() => setHistoryOpen(false)} onRestored={() => setHistoryOpen(false)} /></Portal>}
      {moveOpen && <MoveDialog page={page} pages={pages} onClose={() => setMoveOpen(false)} />}
      <ConvertToIssueDialog pageId={page.id} text={convertText} defaultProject={page.projectKey} onClose={() => { setConvertText(null); setSelection('') }} />
    </div>
  )
}

function MoveDialog({ page, pages, onClose }: { page: PageDetail; pages: PageSummary[]; onClose: () => void }) {
  const { tr } = useI18n();

  const move = useMovePage(page.id)
  const [parent, setParent] = useState<number | null>(page.parentId)
  const [position, setPosition] = useState('')
  // A page cannot go below itself: leave out the page and everything under it.
  const options = pages.filter((p) => p.id !== page.id && !ancestorIds(pages, p.id).includes(page.id))
  return (
    <Modal isOpen onClose={onClose} title={tr('Move "{title}"', { title: page.title })}>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault()
        const index = position.trim() ? Math.max(0, Number(position) - 1) : undefined
        move.mutate({ parentId: parent, index }, { onSuccess: () => { toast(tr('Page moved'), 'success'); onClose() }, onError: (err) => toast(err.message, 'error') })
      }}>
        <div>
          <label htmlFor="mv-parent" className="block text-sm font-medium mb-1">{tr('New parent')}</label>
          <select id="mv-parent" className="veqsio-input w-full" value={parent ?? ''} onChange={(e) => setParent(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{tr('None (top level)')}</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="mv-pos" className="block text-sm font-medium mb-1">{tr('Position among its siblings (1 = first, empty = last)')}</label>
          <input id="mv-pos" type="number" min={1} className="veqsio-input w-32" value={position} onChange={(e) => setPosition(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="veqsio-btn-ghost" onClick={onClose}>{tr('Cancel')}</button>
          <button type="submit" className="veqsio-btn-primary" disabled={move.isPending}>{tr('Move')}</button>
        </div>
      </form>
    </Modal>
  )
}
