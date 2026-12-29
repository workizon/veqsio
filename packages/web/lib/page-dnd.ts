/** Where a page dragged in the tree ends up. Pure: the tree component turns the pointer position into `ratio`. */
import { ancestorIds, buildPageTree, type PageNode, type PageSummary } from './pages'

export type DropZone = 'before' | 'inside' | 'after'
export interface MoveRequest { parentId: number | null; beforeId?: number }

/** `ratio`: pointer height inside the row, 0 top to 1 bottom. */
export const dropZone = (ratio: number): DropZone => (ratio < 0.3 ? 'before' : ratio > 0.7 ? 'after' : 'inside')

/**
 * The body of the move request for dropping `dragId` on `overId` (null = the "top level" strip), or null when that is
 * not possible (a page below itself) or changes nothing. `expanded`: rows whose children are shown, so that dropping
 * below an open page puts the page first among its children, as it looks on screen.
 */
export function dropMove(pages: PageSummary[], dragId: number, overId: number | null, zone: DropZone, expanded: ReadonlySet<number> = new Set()): MoveRequest | null {
  const byId = new Map(pages.map((p) => [p.id, p]))
  const dragged = byId.get(dragId)
  if (!dragged) return null
  const roots = buildPageTree(pages)
  const nodes = new Map<number, PageNode>()
  const walk = (list: PageNode[]) => list.forEach((n) => { nodes.set(n.id, n); walk(n.children) })
  walk(roots)
  const siblingsOf = (parentId: number | null) => (parentId === null ? roots : nodes.get(parentId)?.children ?? [])
  const oldParent = dragged.parentId !== null && byId.has(dragged.parentId) ? dragged.parentId : null
  const old = siblingsOf(oldParent).map((n) => n.id)
  const oldNext = old[old.indexOf(dragId) + 1]

  let parentId: number | null = null
  let beforeId: number | undefined
  if (overId !== null) {
    const over = byId.get(overId)
    if (!over || overId === dragId || ancestorIds(pages, overId).includes(dragId)) return null
    const kids = nodes.get(overId)!.children.filter((n) => n.id !== dragId)
    if (zone === 'inside') {
      if (oldParent === overId) return null
      parentId = overId
    } else if (zone === 'after' && expanded.has(overId) && kids.length) {
      parentId = overId
      beforeId = kids[0].id
    } else {
      parentId = over.parentId !== null && byId.has(over.parentId) ? over.parentId : null
      const list = siblingsOf(parentId).map((n) => n.id).filter((x) => x !== dragId)
      beforeId = zone === 'before' ? overId : list[list.indexOf(overId) + 1]
    }
  } else if (oldParent === null && oldNext === undefined) return null

  // Same parent and same next sibling: nothing moves.
  if (parentId === oldParent && overId !== null && zone !== 'inside' && beforeId === oldNext) return null
  if (parentId === oldParent && overId === null) return null
  return beforeId === undefined ? { parentId } : { parentId, beforeId }
}
