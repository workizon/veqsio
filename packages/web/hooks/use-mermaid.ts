import { useEffect, type RefObject } from 'react'

/**
 * Draws the ```mermaid blocks (`.rt-mermaid[data-mermaid]`, see lib/rich-text.ts) found inside `ref` after `html`
 * changed. The library is large and is loaded only when a block exists. A broken diagram stays visible as its source.
 */
export function useMermaid(ref: RefObject<HTMLElement | null>, html: string) {
  useEffect(() => {
    const nodes = Array.from(ref.current?.querySelectorAll<HTMLElement>('.rt-mermaid[data-mermaid]') ?? [])
    if (!nodes.length) return
    let cancelled = false
    void import('mermaid').then(async ({ default: mermaid }) => {
      const dark = document.documentElement.classList.contains('dark')
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default' })
      for (const node of nodes) {
        if (cancelled || !node.isConnected) return
        try {
          const { svg } = await mermaid.render(`mmd-${Math.random().toString(36).slice(2)}`, node.textContent ?? '')
          if (!cancelled) { node.innerHTML = svg; node.removeAttribute('data-mermaid') }
        } catch (err) {
          console.warn('Diagram could not be drawn', err)
          node.removeAttribute('data-mermaid')
        }
      }
    }).catch((err) => console.warn('Diagram library could not be loaded', err))
    return () => { cancelled = true }
  }, [ref, html])
}
