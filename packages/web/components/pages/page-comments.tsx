'use client'


import { ListSkeleton } from '@/components/skeleton'
import { getIntlLocale } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { useCallback, useMemo, useState, type RefObject } from 'react'
import { Check, MessageSquare, Pencil, Reply, RotateCcw, Trash2 } from 'lucide-react'
import { RichText } from '@/components/rich-text'
import { RichTextEditor } from '@/components/rich-text-editor'
import { toast } from '@/components/toast'
import { uploadPageImage, usePageCommentActions, usePageComments, type PageComment } from '@/hooks/use-pages'
import { confirmDialog } from '@/components/dialogs'
import { usePageAnchors } from '@/hooks/use-page-anchors'
import { useResolveComment } from '@/hooks/use-page-extras'
import type { TextAnchor } from '@/lib/page-anchor'

/** Comments under a page. A comment can quote the text that was highlighted; replies go one level deep. */
export function PageComments({ pageId, canComment, quote, onClearQuote, contentRef, html }: { pageId: number; canComment: boolean; quote: TextAnchor | null; onClearQuote: () => void; contentRef: RefObject<HTMLDivElement | null>; html: string }) {
  const { tr } = useI18n();

  const comments = usePageComments(pageId)
  const actions = usePageCommentActions(pageId)
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<number | null>(null)
  const [reply, setReply] = useState('')
  const [editing, setEditing] = useState<{ id: number; body: string } | null>(null)

  const { tops, replies } = useMemo(() => {
    const all = comments.data ?? []
    const byParent = new Map<number, PageComment[]>()
    for (const c of all) if (c.parentId) byParent.set(c.parentId, [...(byParent.get(c.parentId) ?? []), c])
    return { tops: all.filter((c) => !c.parentId), replies: byParent }
  }, [comments.data])

  const resolve = useResolveComment(pageId)
  const [showResolved, setShowResolved] = useState(false)
  const [active, setActive] = useState<number | null>(null)
  // a click on highlighted text in the page brings its comment into view
  const openFromText = useCallback((id: number) => {
    setActive(id)
    const el = document.getElementById(`page-comment-${id}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el?.focus({ preventScroll: true })
  }, [])
  const { missing, show } = usePageAnchors(contentRef, comments.data, html, openFromText)
  const open = tops.filter((c) => !c.resolvedAt)
  const resolved = tops.filter((c) => c.resolvedAt)

  const fail = (e: Error) => toast(e.message, 'error')
  const add = () => actions.add.mutate({ body: draft, quote: quote?.quote, anchorPrefix: quote?.prefix, anchorSuffix: quote?.suffix }, { onSuccess: () => { setDraft(''); onClearQuote() }, onError: fail })
  const sendReply = (parentId: number) => actions.add.mutate({ body: reply, parentId }, { onSuccess: () => { setReply(''); setReplyTo(null) }, onError: fail })

  const item = (c: PageComment, nested: boolean) => (
    <li key={c.id} id={`page-comment-${c.id}`} tabIndex={-1} className={nested ? 'ml-6 mt-3' : `py-3 border-b border-[var(--surface-2)] ${active === c.id ? 'bg-[var(--surface-2)]' : ''}`}>
      <div className="text-xs text-[var(--text-secondary)] mb-1">
        <strong className="text-[var(--text-primary)]">{c.author?.displayName ?? tr('Unknown')}</strong> · {new Date(c.createdAt).toLocaleString(getIntlLocale())}
        {c.updatedAt !== c.createdAt && ` ${tr('(edited)')}`}
      </div>
      {c.quote && <blockquote className="border-l-2 border-[var(--surface-4)] pl-3 text-sm text-[var(--text-secondary)] mb-1 line-clamp-3">{c.quote}</blockquote>}
      {c.quote && !nested && (missing.has(c.id)
        ? <p className="mb-1 text-xs text-[var(--text-tertiary)]">{tr('The text has changed since this comment was written.')}</p>
        : <button type="button" className="mb-1 text-xs text-[var(--brand-500)] hover:underline" onClick={() => { setActive(c.id); show(c.id) }}>{tr('Show in text')}</button>)}
      {editing?.id === c.id ? (
        <div className="space-y-2">
          <RichTextEditor uploadImage={(f) => uploadPageImage(pageId, f)} value={editing.body} onChange={(body) => setEditing({ id: c.id, body })} label={tr('Edit comment')} rows={3} />
          <div className="flex gap-2">
            <button type="button" className="veqsio-btn-primary" disabled={!editing.body.trim() || actions.edit.isPending}
              onClick={() => actions.edit.mutate({ commentId: c.id, body: editing.body }, { onSuccess: () => setEditing(null), onError: fail })}>{tr('Save')}</button>
            <button type="button" className="veqsio-btn-ghost" onClick={() => setEditing(null)}>{tr('Cancel')}</button>
          </div>
        </div>
      ) : <RichText value={c.body} className="text-sm" />}
      <div className="mt-1 flex gap-3 text-xs">
        {!nested && canComment && <button type="button" className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:underline" onClick={() => { setReplyTo(replyTo === c.id ? null : c.id); setReply('') }}><Reply className="w-3 h-3" aria-hidden /> {tr('Reply')}</button>}
        {!nested && canComment && (
          <button type="button" className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:underline" disabled={resolve.isPending}
            onClick={() => resolve.mutate({ commentId: c.id, resolved: !c.resolvedAt }, { onError: fail })}>
            {c.resolvedAt ? <><RotateCcw className="w-3 h-3" aria-hidden /> {tr('Reopen')}</> : <><Check className="w-3 h-3" aria-hidden /> {tr('Resolve')}</>}
          </button>
        )}
        {c.canEdit && <button type="button" className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:underline" onClick={() => setEditing({ id: c.id, body: c.body })}><Pencil className="w-3 h-3" aria-hidden /> {tr('Edit')}</button>}
        {c.canDelete && (
          <button type="button" className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:underline"
            onClick={async () => { if ((await confirmDialog(nested ? tr('Delete this reply?') : tr('Delete this comment and its replies?')))) actions.remove.mutate(c.id, { onError: fail }) }}>
            <Trash2 className="w-3 h-3" aria-hidden /> {tr('Delete')} </button>
        )}
      </div>
      {replyTo === c.id && (
        <div className="mt-2 ml-6 space-y-2">
          <RichTextEditor uploadImage={(f) => uploadPageImage(pageId, f)} value={reply} onChange={setReply} label={tr('Reply')} rows={2} autoFocus />
          <button type="button" className="veqsio-btn-primary" disabled={!reply.trim() || actions.add.isPending} onClick={() => sendReply(c.id)}>{tr('Reply')}</button>
        </div>
      )}
      {!nested && (replies.get(c.id) ?? []).length > 0 && <ul>{(replies.get(c.id) ?? []).map((r) => item(r, true))}</ul>}
    </li>
  )

  return (
    <section aria-labelledby="page-comments-heading" className="mt-10">
      <h2 id="page-comments-heading" className="text-heading-3 flex items-center gap-2 mb-2"><MessageSquare className="w-5 h-5" aria-hidden /> {tr('Comments')}{comments.data ? ` (${comments.data.length})` : ''}</h2>
      {comments.isLoading && <ListSkeleton />}
      {comments.isError && <p role="alert" className="text-sm text-red-600">{tr('Could not load the comments.')}</p>}
      {comments.data && tops.length === 0 && <p className="text-sm text-[var(--text-secondary)]">{tr('No comments yet.')}</p>}
      <ul>{open.map((c) => item(c, false))}</ul>
      {resolved.length > 0 && (
        <div className="mt-3">
          <button type="button" className="text-sm text-[var(--text-secondary)] hover:underline" aria-expanded={showResolved} onClick={() => setShowResolved((v) => !v)}>{tr('Resolved ({count})', { count: resolved.length })}</button>
          {showResolved && <ul>{resolved.map((c) => item(c, false))}</ul>}
        </div>
      )}
      {canComment ? (
        <div className="mt-4 space-y-2">
          {quote && (
            <div className="flex items-start gap-2 text-sm border-l-2 border-[var(--brand-400,var(--brand-500))] pl-3 text-[var(--text-secondary)]">
              <span className="line-clamp-3 flex-1">{tr('Commenting on:')} {quote.quote}</span>
              <button type="button" className="veqsio-btn-ghost text-xs" onClick={onClearQuote}>{tr('Remove quote')}</button>
            </div>
          )}
          <RichTextEditor uploadImage={(f) => uploadPageImage(pageId, f)} value={draft} onChange={setDraft} label={tr('Add a comment')} placeholder={tr('Add a comment')} rows={3} onSubmit={() => draft.trim() && add()} />
          <button type="button" className="veqsio-btn-primary" disabled={!draft.trim() || actions.add.isPending} onClick={add}>{tr('Comment')}</button>
        </div>
      ) : <p className="mt-4 text-sm text-[var(--text-secondary)]">{tr('You do not have permission to comment on this page.')}</p>}
    </section>
  )
}
