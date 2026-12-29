/**
 * TipTap schema of the visual page editor. Markdown stays the storage format (lib/editor/markdown.ts), so the schema
 * only holds what Markdown can say. No React and no DOM at import time: the converter and its tests build the schema
 * headlessly. The same schema is used by every participant of a live session.
 */
import { Extension, Node, type Extensions } from '@tiptap/core'
import { Plugin, type Transaction } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { ListItem } from '@tiptap/extension-list'
import Code from '@tiptap/extension-code'

export const PANEL_KINDS = ['info', 'note', 'warning', 'success', 'error', 'expand'] as const

/** Node types that can be a top-level block: they remember the source they were read from. */
const BLOCKS = ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock', 'horizontalRule', 'table', 'panel', 'rawBlock']

/** Inline nodes that are not text. */
export const ATOMS = ['image', 'mention', 'hardBreak']

const hidden = (value: unknown = null) => ({ default: value, rendered: false, keepOnSplit: false })

const SourceAttributes = Extension.create({
  name: 'mdSource',
  addProseMirrorPlugins() {
    // keep mdMarks in step with the marks when the user formats a selection or types inside formatted text
    return [new Plugin({
      appendTransaction(trs, _old, state) {
        const local = trs.filter((t) => t.docChanged && !t.getMeta('y-sync$'))
        if (!local.length) return null
        const touched: Array<[number, number]> = []
        for (const t of local) {
          for (const step of t.steps as any[]) {
            if (typeof step.from === 'number') touched.push([step.from, step.to + (step.slice?.size ?? 0)])
          }
        }
        let tr: Transaction | null = null
        for (const [from, to] of touched) {
          const end = Math.min(to, state.doc.content.size)
          state.doc.nodesBetween(Math.min(from, end), end, (node, pos) => {
            if (!node.isInline || node.isText || !ATOMS.includes(node.type.name)) return
            const marks = node.marks.length ? JSON.stringify(node.marks.map((m) => m.toJSON())) : null
            if (marks !== node.attrs.mdMarks) tr = (tr ?? state.tr).setNodeAttribute(pos, 'mdMarks', marks)
          })
        }
        return tr
      },
    })]
  },
  addGlobalAttributes() {
    return [
      { types: BLOCKS, attributes: { mdSrc: hidden(), mdCanon: hidden(), mdSep: hidden(), mdLead: hidden(), mdIdx: hidden(), mdLast: hidden() } },
      { types: ['bulletList', 'orderedList'], attributes: { tight: { default: true, rendered: false } } },
      // The shared (Yjs) document keeps marks on text only: bold or a link around a picture, mention or line break is
      // repeated here so that it survives a live session.
      { types: ATOMS, attributes: { mdMarks: { default: null, rendered: false } } },
    ]
  },
})

const TaskListItem = ListItem.extend({
  addAttributes() {
    return {
      checked: {
        default: null, keepOnSplit: false,
        parseHTML: (el: HTMLElement) => (el.hasAttribute('data-checked') ? el.getAttribute('data-checked') === 'true' : null),
        renderHTML: (a: { checked: boolean | null }) => (a.checked === null ? {} : { 'data-checked': String(a.checked), class: 'rt-task' }),
      },
    }
  },
  addKeyboardShortcuts() {
    const parent = this.parent?.() ?? {}
    return {
      ...parent,
      Enter: () => {
        const checked = this.editor.getAttributes('listItem').checked
        if (!this.editor.commands.splitListItem(this.name)) return false
        if (checked !== null && checked !== undefined) this.editor.commands.updateAttributes('listItem', { checked: false })
        return true
      },
    }
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const li = document.createElement('li')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.contentEditable = 'false'
      const content = document.createElement('div')
      content.style.display = 'inline-block'
      content.style.verticalAlign = 'top'
      li.append(box, content)
      const paint = (checked: boolean | null) => {
        box.hidden = checked === null
        box.checked = checked === true
        li.className = checked === null ? '' : 'rt-task'
      }
      paint(node.attrs.checked)
      box.addEventListener('change', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined
        if (!editor.isEditable || pos === undefined) { box.checked = !box.checked; return }
        const current = editor.state.doc.nodeAt(pos)
        if (current) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, checked: box.checked }))
      })
      return {
        dom: li, contentDOM: content,
        update: (next) => { if (next.type.name !== 'listItem') return false; paint(next.attrs.checked); return true },
        ignoreMutation: (m) => m.target === box || m.target === li,
      }
    }
  },
})

const Panel = Node.create({
  name: 'panel',
  group: 'block',
  // panels do not nest in Markdown
  content: '(paragraph|heading|bulletList|orderedList|blockquote|codeBlock|horizontalRule|table|rawBlock)+',
  defining: true,
  addAttributes() {
    return {
      kind: { default: 'info', parseHTML: (el) => el.getAttribute('data-kind') || 'info', renderHTML: (a) => ({ 'data-kind': a.kind }) },
      title: { default: '', parseHTML: (el) => el.getAttribute('data-title') || '', renderHTML: (a) => ({ 'data-title': a.title }) },
    }
  },
  parseHTML: () => [{ tag: 'div[data-panel]' }],
  renderHTML: ({ HTMLAttributes, node }) => ['div', { ...HTMLAttributes, 'data-panel': '', class: `rt-panel rt-panel-${node.attrs.kind}` }, 0],
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div')
      const head = document.createElement('div')
      head.contentEditable = 'false'
      head.className = 'pe-panel-head'
      const kind = document.createElement('select')
      kind.setAttribute('aria-label', 'Panel kind')
      for (const k of PANEL_KINDS) kind.add(new Option(k, k))
      const title = document.createElement('input')
      title.setAttribute('aria-label', 'Panel title')
      title.placeholder = '...'
      title.maxLength = 200
      head.append(kind, title)
      const content = document.createElement('div')
      dom.append(head, content)
      const paint = (a: Record<string, any>) => {
        dom.className = `rt-panel rt-panel-${a.kind}`
        kind.value = a.kind
        if (document.activeElement !== title) title.value = a.title
        kind.disabled = title.disabled = !editor.isEditable
      }
      paint(node.attrs)
      const set = (patch: Record<string, string>) => {
        const pos = typeof getPos === 'function' ? getPos() : undefined
        const current = pos === undefined ? null : editor.state.doc.nodeAt(pos)
        if (current && pos !== undefined) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...patch }))
      }
      kind.addEventListener('change', () => set({ kind: kind.value }))
      title.addEventListener('input', () => set({ title: title.value.replace(/[\r\n]/g, ' ') }))
      return {
        dom, contentDOM: content,
        update: (next) => { if (next.type.name !== 'panel') return false; paint(next.attrs); return true },
        stopEvent: (e) => head.contains(e.target as globalThis.Node),
        ignoreMutation: (m) => !content.contains(m.target) || m.target === dom,
      }
    }
  },
})

/** Source that the visual editor cannot show faithfully; edited as text and saved exactly as written. */
const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  parseHTML: () => [{ tag: 'pre[data-raw]', preserveWhitespace: 'full', priority: 60 }],
  renderHTML: () => ['pre', { 'data-raw': '', class: 'pe-raw', title: 'Markdown' }, ['code', 0]],
})

const Mention = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { name: { default: '', parseHTML: (el) => el.getAttribute('data-mention'), renderHTML: (a) => ({ 'data-mention': a.name }) } }
  },
  parseHTML: () => [{ tag: 'span[data-mention]' }],
  renderHTML: ({ HTMLAttributes, node }) => ['span', { ...HTMLAttributes, class: 'rt-mention' }, `@${node.attrs.name}`],
  renderText: ({ node }) => `@${node.attrs.name}`,
})

const align = {
  align: {
    default: null,
    // the value can come from another person's browser through co-editing: only the three alignments reach the style
    parseHTML: (el: HTMLElement) => (/^(left|center|right)$/.test(el.style.textAlign) ? el.style.textAlign : null),
    renderHTML: (a: { align: string | null }) => (/^(left|center|right)$/.test(a.align ?? '') ? { style: `text-align:${a.align}` } : {}),
  },
}

export function editorExtensions(opts: { collaboration?: boolean } = {}): Extensions {
  return [
    StarterKit.configure({
      underline: false, trailingNode: false, listItem: false, code: false,
      link: { openOnClick: false, autolink: false, HTMLAttributes: { rel: 'noopener noreferrer nofollow' } },
      ...(opts.collaboration ? { undoRedo: false } : {}),
    }),
    // Markdown allows bold / italic code, so code must not exclude other marks
    Code.extend({ excludes: '' }),
    TaskListItem,
    Image.configure({ inline: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader.extend({ content: 'paragraph', addAttributes() { return { ...this.parent?.(), ...align } } }),
    TableCell.extend({ content: 'paragraph', addAttributes() { return { ...this.parent?.(), ...align } } }),
    Panel,
    RawBlock,
    Mention,
    SourceAttributes,
  ]
}
