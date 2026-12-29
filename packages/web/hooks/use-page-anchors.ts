import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { anchorRange, findAnchor, indexText } from '@/lib/page-anchor'

interface Anchored { id: number; quote: string | null; anchorPrefix?: string | null; anchorSuffix?: string | null; resolvedAt?: string | null; parentId: number | null }

// The CSS Custom Highlight API marks text without touching the rendered HTML (which React, table sorting and export own).
const registry = () => (typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined' ? CSS.highlights : null)

/**
 * Highlights the quoted text of open comment threads in the rendered page. `missing`: comments (resolved ones too) whose
 * text is no longer there. `show` scrolls to a comment's text; a click on highlighted text calls `onOpen`.
 */
export function usePageAnchors(contentRef: RefObject<HTMLElement | null>, comments: Anchored[] | undefined, html: string, onOpen: (commentId: number) => void) {
  const [missing, setMissing] = useState<ReadonlySet<number>>(new Set())
  const ranges = useRef(new Map<number, Range>())
  const flash = useRef<ReturnType<typeof setTimeout> | null>(null)
  const open = useRef(onOpen)
  open.current = onOpen

  useEffect(() => {
    const root = contentRef.current
    if (!root) return
    let frame = 0
    const paint = () => {
      const index = indexText(root)
      const gone = new Set<number>()
      const marked: Range[] = []
      ranges.current = new Map()
      for (const c of comments ?? []) {
        if (!c.quote || c.parentId) continue
        const at = findAnchor(index.text, { quote: c.quote, prefix: c.anchorPrefix, suffix: c.anchorSuffix })
        if (!at) { gone.add(c.id); continue }
        const range = anchorRange(index, at, root.ownerDocument)
        ranges.current.set(c.id, range)
        if (!c.resolvedAt) marked.push(range)
      }
      setMissing((prev) => (prev.size === gone.size && [...gone].every((id) => prev.has(id)) ? prev : gone))
      registry()?.set('veqsio-anchor', new Highlight(...marked))
    }
    paint()
    // diagrams are drawn and tables sorted after the first render
    const watch = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(paint) })
    watch.observe(root, { childList: true, subtree: true, characterData: true })

    // Which comment is under the pointer is decided when the button goes down: releasing it can close the "selected
    // text" bar above the page and shift the text before the click arrives.
    let pressed: number | null = null
    const onDown = (e: MouseEvent) => {
      pressed = null
      for (const [id, range] of ranges.current) {
        if (comments?.find((x) => x.id === id)?.resolvedAt) continue
        if ([...range.getClientRects()].some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) { pressed = id; return }
      }
    }
    const onClick = (e: MouseEvent) => {
      if (pressed === null || (e.target as Element).closest('a, button, input, img, summary, th') || !window.getSelection()?.isCollapsed) return
      open.current(pressed)
    }
    root.addEventListener('mousedown', onDown)
    root.addEventListener('click', onClick)
    return () => {
      watch.disconnect()
      cancelAnimationFrame(frame)
      root.removeEventListener('mousedown', onDown)
      root.removeEventListener('click', onClick)
      registry()?.delete('veqsio-anchor')
      registry()?.delete('veqsio-anchor-active')
    }
  }, [contentRef, comments, html])

  const show = useCallback((commentId: number) => {
    const range = ranges.current.get(commentId)
    if (!range) return
    range.startContainer.parentElement?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const highlights = registry()
    if (!highlights) { const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(range); return }
    highlights.set('veqsio-anchor-active', new Highlight(range))
    if (flash.current) clearTimeout(flash.current)
    flash.current = setTimeout(() => highlights.delete('veqsio-anchor-active'), 2500)
  }, [])

  return { missing, show }
}
