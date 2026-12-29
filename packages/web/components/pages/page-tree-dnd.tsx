'use client'

/**
 * Drag and drop for the page tree (mouse and touch). Drop on the upper or lower edge of a row to place the page before
 * or after it, on the middle to put it below that page. Keyboard users have the Move button on the page instead.
 */
import { useEffect, useRef, useState } from 'react'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragMoveEvent } from '@dnd-kit/core'
import { Portal } from '@/components/portal'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'
import { useDragMove } from '@/hooks/use-page-extras'
import { dropMove, dropZone, type DropZone } from '@/lib/page-dnd'
import type { PageSummary } from '@/lib/pages'

interface Target { id: number | null; zone: DropZone }
const TOP = 'top-level'

export function TreeDnd({ pages, expanded, onExpand, children }: {
  pages: PageSummary[]
  expanded: ReadonlySet<number>
  onExpand: (id: number) => void
  children: (state: { dragging: number | null; target: Target | null }) => React.ReactNode
}) {
  const { tr } = useI18n()
  const move = useDragMove()
  const [dragging, setDragging] = useState<number | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const pointerY = useRef(0)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  )

  useEffect(() => {
    if (dragging === null) return
    const mouse = (e: MouseEvent) => { pointerY.current = e.clientY }
    const touch = (e: TouchEvent) => { if (e.touches[0]) pointerY.current = e.touches[0].clientY }
    window.addEventListener('mousemove', mouse, true)
    window.addEventListener('touchmove', touch, true)
    return () => { window.removeEventListener('mousemove', mouse, true); window.removeEventListener('touchmove', touch, true) }
  }, [dragging])

  // resting on the middle of a closed page opens it, so that one can drop deeper
  const hover = target && target.zone === 'inside' ? target.id : null
  useEffect(() => {
    if (hover === null || expanded.has(hover)) return
    const t = setTimeout(() => onExpand(hover), 700)
    return () => clearTimeout(t)
  }, [hover, expanded, onExpand])

  const targetOf = (e: DragMoveEvent): Target | null => {
    if (!e.over) return null
    if (e.over.id === TOP) return { id: null, zone: 'inside' }
    const id = Number(e.over.id)
    const el = document.querySelector(`[data-page-row="${id}"]`)
    if (!el) return null
    const box = el.getBoundingClientRect()
    const zone = dropZone((pointerY.current - box.top) / box.height)
    return dropMove(pages, Number(e.active.id), id, zone, expanded) ? { id, zone } : null
  }

  // the browser may still fire a click on the link under the pointer when the drag ends
  const swallowClick = () => {
    const stop = (e: Event) => { e.preventDefault(); e.stopPropagation() }
    window.addEventListener('click', stop, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', stop, true), 50)
  }
  const end = () => { setDragging(null); setTarget(null); swallowClick() }
  const title = pages.find((p) => p.id === dragging)?.title

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(e) => { pointerY.current = (e.activatorEvent as MouseEvent).clientY ?? (e.activatorEvent as TouchEvent).touches?.[0]?.clientY ?? 0; setDragging(Number(e.active.id)) }}
      onDragMove={(e) => { const next = targetOf(e); setTarget((prev) => (prev?.id === next?.id && prev?.zone === next?.zone ? prev : next)) }}
      onDragCancel={end}
      onDragEnd={(e) => {
        const to = targetOf(e)
        end()
        if (!to) return
        const id = Number(e.active.id)
        const request = dropMove(pages, id, to.id, to.zone, expanded)
        if (!request) return
        move.mutate({ id, ...request }, {
          onSuccess: () => { if (request.parentId !== null) onExpand(request.parentId); toast(tr('Page moved'), 'success') },
          onError: (err) => toast(err.message, 'error'),
        })
      }}
    >
      {children({ dragging, target })}
      {dragging !== null && <TopLevelDrop active={target?.id === null} />}
      <Portal>
        <DragOverlay dropAnimation={null}>
          {title ? <div className="w-fit max-w-[220px] truncate rounded-md border border-[var(--surface-4)] bg-[var(--surface-0)] px-2 py-1 text-sm shadow-md">{title}</div> : null}
        </DragOverlay>
      </Portal>
    </DndContext>
  )
}

function TopLevelDrop({ active }: { active: boolean }) {
  const { tr } = useI18n()
  const { setNodeRef } = useDroppable({ id: TOP })
  return <div ref={setNodeRef} className={`mt-2 rounded-md border border-dashed px-2 py-2 text-center text-xs text-[var(--text-secondary)] ${active ? 'border-[var(--brand-500)] bg-[var(--surface-2)]' : 'border-[var(--surface-4)]'}`}>{tr('Drop here to move to the top level')}</div>
}

/** One row of the tree: draggable and a place to drop on; shows where the dragged page would go. */
export function DragRow({ id, dragging, target, children }: { id: number; dragging: number | null; target: Target | null; children: React.ReactNode }) {
  const drag = useDraggable({ id })
  const drop = useDroppable({ id })
  const zone = target?.id === id ? target.zone : null
  // only the pointer listeners: the drag "attributes" would turn the tree row into a button
  return (
    <div ref={(el) => { drag.setNodeRef(el); drop.setNodeRef(el) }} data-page-row={id} {...drag.listeners} className={`relative rounded-md ${dragging === id ? 'opacity-40' : ''} ${zone === 'inside' ? 'ring-2 ring-inset ring-[var(--brand-500)]' : ''}`}>
      {zone === 'before' && <span aria-hidden className="pointer-events-none absolute inset-x-0 -top-px h-0.5 bg-[var(--brand-500)]" />}
      {children}
      {zone === 'after' && <span aria-hidden className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 bg-[var(--brand-500)]" />}
    </div>
  )
}
