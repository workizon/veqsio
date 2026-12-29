/** Slash commands and @mention suggestions of the visual page editor (the popup itself is drawn by visual-editor.tsx). */
import { Extension, type Editor, type Range } from '@tiptap/core'
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion'
import { PluginKey } from '@tiptap/pm/state'

export interface MenuItem {
  key: string
  label: string
  hint?: string
  run: (editor: Editor, range: Range) => void
}

export interface MenuState {
  kind: 'slash' | 'mention'
  items: MenuItem[]
  active: number
  rect: { left: number; top: number; bottom: number } | null
  pick: (item: MenuItem) => void
}

export interface MenuHost {
  get(): MenuState | null
  set(menu: MenuState | null): void
}

const inCode = (editor: Editor) => editor.isActive('codeBlock') || editor.isActive('rawBlock') || editor.isActive('code')

export function slashItems(tr: (s: string) => string, openDiagram?: () => void): MenuItem[] {
  const item = (key: string, label: string, run: (chain: ReturnType<Editor['chain']>, editor: Editor) => void, hint?: string): MenuItem => ({
    key, label, hint,
    run: (editor, range) => { const chain = editor.chain().focus().deleteRange(range); run(chain, editor); chain.run() },
  })
  const task = (chain: ReturnType<Editor['chain']>, editor: Editor) => {
    if (!editor.isActive('bulletList')) chain.toggleBulletList()
    chain.updateAttributes('listItem', { checked: false })
  }
  const block = (kind: string) => (chain: ReturnType<Editor['chain']>, editor: Editor) => {
    // panels do not nest: a panel chosen inside a panel only changes its kind
    if (editor.isActive('panel')) chain.updateAttributes('panel', { kind })
    else chain.wrapIn('panel', { kind, title: '' })
  }
  return [
    item('h1', tr('Heading 1'), (c) => { c.setNode('heading', { level: 1 }) }, '#'),
    item('h2', tr('Heading 2'), (c) => { c.setNode('heading', { level: 2 }) }, '##'),
    item('h3', tr('Heading 3'), (c) => { c.setNode('heading', { level: 3 }) }, '###'),
    item('bullet', tr('Bulleted list'), (c) => { c.toggleBulletList() }, '-'),
    item('number', tr('Numbered list'), (c) => { c.toggleOrderedList() }, '1.'),
    item('task', tr('Task list'), task, '[ ]'),
    item('quote', tr('Quote'), (c) => { c.toggleBlockquote() }, '>'),
    item('code', tr('Code block'), (c) => { c.setCodeBlock() }, '```'),
    item('table', tr('Table'), (c) => { c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) }),
    item('divider', tr('Divider'), (c) => { c.setHorizontalRule() }, '---'),
    item('info', tr('Info panel'), block('info'), ':::info'),
    item('note', tr('Note panel'), block('note'), ':::note'),
    item('warning', tr('Warning panel'), block('warning'), ':::warning'),
    item('success', tr('Success panel'), block('success'), ':::success'),
    item('error', tr('Error panel'), block('error'), ':::error'),
    item('expand', tr('Expandable section'), block('expand'), ':::expand'),
    item('mermaid', tr('Mermaid diagram'), (c) => { c.insertContent({ type: 'codeBlock', attrs: { language: 'mermaid' }, content: [{ type: 'text', text: 'graph TD\n  A --> B' }] }) }, 'mermaid'),
    ...(openDiagram ? [{ key: 'drawio', label: tr('Diagram'), hint: 'draw.io', run: (editor: Editor, range: Range) => { editor.chain().focus().deleteRange(range).run(); openDiagram() } }] : []),
    item('mention', tr('Mention a user'), (c) => { c.insertContent('@') }, '@'),
  ]
}

async function userItems(query: string): Promise<MenuItem[]> {
  try {
    const res = await fetch(`/rest/api/2/user/search?query=${encodeURIComponent(query)}`, { credentials: 'include' })
    if (!res.ok) return []
    const users = (await res.json()) as Array<{ key: string; name: string; active?: boolean }>
    return users.filter((u) => u.active !== false).slice(0, 6).map((u) => ({
      key: u.key, label: u.name, hint: `@${u.key}`,
      run: (editor, range) => { editor.chain().focus().deleteRange(range).insertContent([{ type: 'mention', attrs: { name: u.key } }, { type: 'text', text: ' ' }]).run() },
    }))
  } catch {
    return []
  }
}

function renderInto(host: MenuHost, kind: MenuState['kind']) {
  return () => {
    let props: SuggestionProps<MenuItem>
    const show = (p: SuggestionProps<MenuItem>) => {
      props = p
      const r = p.clientRect?.()
      const prev = host.get()
      host.set({
        kind, items: p.items,
        active: prev?.kind === kind ? Math.min(prev.active, Math.max(0, p.items.length - 1)) : 0,
        rect: r ? { left: r.left, top: r.top, bottom: r.bottom } : null,
        pick: (item) => props.command(item),
      })
    }
    return {
      onStart: show,
      onUpdate: show,
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
        const menu = host.get()
        if (!menu || menu.kind !== kind) return false
        if (event.key === 'Escape') { host.set(null); return true }
        if (!menu.items.length) return false
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const step = event.key === 'ArrowDown' ? 1 : -1
          host.set({ ...menu, active: (menu.active + step + menu.items.length) % menu.items.length })
          return true
        }
        if (event.key === 'Enter' || event.key === 'Tab') { menu.pick(menu.items[menu.active]!); return true }
        return false
      },
      onExit: () => { if (host.get()?.kind === kind) host.set(null) },
    }
  }
}

export function menuExtension(host: MenuHost, commands: MenuItem[]) {
  return Extension.create({
    name: 'veqsioMenus',
    // before the list and table key bindings, so that Enter picks the highlighted entry
    priority: 1000,
    addProseMirrorPlugins() {
      return [
        Suggestion<MenuItem>({
          editor: this.editor,
          pluginKey: new PluginKey('veqsioSlash'),
          char: '/',
          allow: ({ editor }) => editor.isEditable && !inCode(editor),
          items: ({ query }) => commands.filter((c) => `${c.label} ${c.key}`.toLowerCase().includes(query.toLowerCase())),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: renderInto(host, 'slash'),
        }),
        Suggestion<MenuItem>({
          editor: this.editor,
          pluginKey: new PluginKey('veqsioMention'),
          char: '@',
          allow: ({ editor }) => editor.isEditable && !inCode(editor),
          items: ({ query }) => userItems(query),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: renderInto(host, 'mention'),
        }),
      ]
    },
  })
}
