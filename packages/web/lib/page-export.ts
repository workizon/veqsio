/** Export of a page: standalone HTML for Word and for printing to PDF, plain Markdown. */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A safe download name: letters, digits, dots, dashes and underscores; never empty. */
export function exportFileName(title: string, ext: string): string {
  const base = title.normalize('NFKD').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80)
  return `${base || 'page'}.${ext}`
}

const STYLE = `
body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.45;color:#111;max-width:46rem;margin:2rem auto;padding:0 1rem}
h1,h2,h3,h4{line-height:1.25}
table{border-collapse:collapse;margin:.6rem 0}
th,td{border:1px solid #999;padding:4px 8px;text-align:left;vertical-align:top}
th{background:#eee}
pre,code{font-family:Consolas,monospace;background:#f4f4f4}
pre{padding:8px;white-space:pre-wrap}
img,svg{max-width:100%;height:auto}
.rt-panel{border:1px solid #bbb;border-left:4px solid #3d6af0;padding:6px 10px;margin:.6rem 0}
.rt-panel-warning{border-left-color:#f59e0b}.rt-panel-error{border-left-color:#dc2626}.rt-panel-success{border-left-color:#16a34a}.rt-panel-note{border-left-color:#8b5cf6}
.rt-panel-title{font-weight:bold}
blockquote{border-left:3px solid #bbb;margin-left:0;padding-left:10px;color:#444}
@media print{body{margin:0;max-width:none}}`

export function buildExportHtml(opts: { title: string; bodyHtml: string; lang?: string; word?: boolean; subtitle?: string }): string {
  const ns = opts.word ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"' : ''
  return `<!DOCTYPE html>
<html lang="${esc(opts.lang || 'en')}"${ns}>
<head><meta charset="utf-8"><title>${esc(opts.title)}</title><style>${STYLE}</style></head>
<body>
<h1>${esc(opts.title)}</h1>
${opts.subtitle ? `<p style="color:#666">${esc(opts.subtitle)}</p>` : ''}
${opts.bodyHtml}
</body></html>`
}

/* ---------------- browser side ---------------- */

async function toDataUri(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { credentials: 'include' })
    if (!res.ok) return null
    const blob = await res.blob()
    if (!blob.type.startsWith('image/')) return null
    return await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => resolve(null); r.readAsDataURL(blob) })
  } catch { return null }
}

/**
 * The rendered body as standalone HTML: controls added by the page (`data-export-skip`) are left out, filtered rows come back,
 * collapsed sections are opened and pictures are embedded (they sit behind the page's access check, so a copy outside the site could not load them).
 */
export async function collectExportBody(root: HTMLElement): Promise<string> {
  const clone = root.cloneNode(true) as HTMLElement
  clone.querySelectorAll('[data-export-skip]').forEach((n) => n.remove())
  clone.querySelectorAll<HTMLElement>('[hidden]').forEach((n) => n.removeAttribute('hidden'))
  clone.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''))
  clone.querySelectorAll('th').forEach((th) => { th.removeAttribute('title'); th.removeAttribute('tabindex'); th.removeAttribute('aria-sort'); th.removeAttribute('role') })
  const imgs = Array.from(clone.querySelectorAll('img'))
  await Promise.all(imgs.map(async (img) => {
    const src = img.getAttribute('src') || ''
    if (!src || src.startsWith('data:')) return
    const data = await toDataUri(new URL(src, window.location.href).toString())
    if (data) img.setAttribute('src', data)
  }))
  return clone.innerHTML
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Opens the print dialog on a clean copy (choose "Save as PDF"). Returns false when the browser blocked the window. */
export function printHtml(html: string): boolean {
  const w = window.open('', '_blank')
  if (!w) return false
  w.document.open(); w.document.write(html); w.document.close()
  w.focus()
  setTimeout(() => w.print(), 400)
  return true
}
