import { useEffect, type RefObject } from 'react'
import { rowMatches, sortedOrder } from '@/lib/table-tools'

export interface TableToolLabels { sort: string; filter: string }

/**
 * Makes the tables rendered inside `ref` sortable (click a header: ascending, descending, original order) and, from
 * six rows up, filterable by a box above the table. Works on the rendered HTML only: the text of the page is not touched.
 * Added controls carry `data-export-skip` so exports leave them out.
 */
export function useTableTools(ref: RefObject<HTMLElement | null>, html: string, labels: TableToolLabels) {
  const { sort, filter } = labels
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const cleanups: Array<() => void> = []
    root.querySelectorAll<HTMLTableElement>('.rt-table-wrap > table').forEach((table) => {
      const head = table.tHead?.rows[0]
      const body = table.tBodies[0]
      if (!head || !body || body.rows.length < 2 || table.dataset.tools) return
      table.dataset.tools = '1'
      const rows = Array.from(body.rows)
      rows.forEach((r, i) => { r.dataset.idx = String(i) })
      const ths = Array.from(head.cells)
      let active = -1
      let dir: 'asc' | 'desc' | null = null

      const apply = () => {
        const order = active >= 0 && dir ? sortedOrder(rows.map((r) => r.cells[active]?.textContent ?? ''), dir, document.documentElement.lang || undefined) : rows.map((_, i) => i)
        order.forEach((i) => body.appendChild(rows[i]))
        ths.forEach((th, c) => th.setAttribute('aria-sort', c === active && dir ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'))
      }
      ths.forEach((th, c) => {
        th.tabIndex = 0
        th.setAttribute('role', 'columnheader')
        th.title = sort
        th.classList.add('rt-sortable')
        const toggle = () => {
          if (active !== c) { active = c; dir = 'asc' } else if (dir === 'asc') dir = 'desc'; else { dir = null; active = -1 }
          apply()
        }
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }
        th.addEventListener('click', toggle)
        th.addEventListener('keydown', onKey)
        cleanups.push(() => { th.removeEventListener('click', toggle); th.removeEventListener('keydown', onKey) })
      })

      if (rows.length >= 6) {
        const wrap = table.parentElement!
        const input = document.createElement('input')
        input.type = 'search'
        input.placeholder = filter
        input.setAttribute('aria-label', filter)
        input.className = 'veqsio-input rt-table-filter'
        input.dataset.exportSkip = '1'
        const onInput = () => rows.forEach((r) => { r.hidden = !rowMatches(r.textContent ?? '', input.value) })
        input.addEventListener('input', onInput)
        wrap.parentElement?.insertBefore(input, wrap)
        cleanups.push(() => { input.removeEventListener('input', onInput); input.remove() })
      }
      cleanups.push(() => { delete table.dataset.tools })
    })
    return () => cleanups.forEach((f) => f())
  }, [ref, html, sort, filter])
}
