/**
 * Safe rich-text rendering for issue descriptions and comments.
 *
 * Input is untrusted text, either Markdown or Jira wiki markup (imported from Jira).
 * Output is an HTML string that is safe to inject: markdown-it runs with `html: false` (raw HTML is
 * escaped, never passed through), and links/images are restricted by an allowlist:
 *  - links: http(s), mailto, site-relative (`/path`) and in-page (`#anchor`);
 *    external links get target=_blank rel="noopener noreferrer nofollow"
 *  - images: http(s) or site-relative (`/path`, e.g. attachment URLs) only; no data:/javascript:/blob:
 * The only HTML we emit ourselves is a fixed set of tags with escaped attribute values.
 */
import MarkdownIt from 'markdown-it';
import { looksLikeWikiMarkup, wikiToMarkdown, type WikiOptions } from './wiki-markup';

export { looksLikeWikiMarkup, wikiToMarkdown };

export interface RenderOptions extends WikiOptions {
  /** Force a format instead of auto-detecting. */
  format?: 'markdown' | 'wiki' | 'auto';
}

type MD = InstanceType<typeof MarkdownIt>;
const MAX_LENGTH = 200_000;

export function isSafeLinkUrl(raw: string): boolean {
  const url = raw.trim();
  if (/[\u0000-\u001f\u007f\s]/.test(url)) return false;
  if (url.includes('\\')) return false; // `/\evil.com` is read by browsers as `//evil.com`
  return /^(https?:\/\/|mailto:)[^\s]/i.test(url) || /^\/(?!\/)/.test(url) || url.startsWith('#');
}

export function isSafeImageUrl(raw: string): boolean {
  const url = raw.trim();
  if (/[\u0000-\u001f\u007f\s]/.test(url)) return false;
  if (url.includes('\\')) return false;
  return /^https?:\/\/[^\s]/i.test(url) || /^\/(?!\/)/.test(url);
}

/** Also used by the visual page editor (lib/editor/markdown.ts), so that both read a text the same way. */
export function createRenderer(): MD {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
  md.validateLink = isSafeLinkUrl;
  const esc = md.utils.escapeHtml;

  const defaultLinkOpen = md.renderer.rules.link_open || ((tokens, idx, o, _e, self) => self.renderToken(tokens, idx, o));
  md.renderer.rules.link_open = (tokens, idx, o, env, self) => {
    const t = tokens[idx];
    const href = String(t.attrGet('href') ?? '');
    if (/^(https?:|mailto:)/i.test(href)) {
      t.attrSet('target', '_blank');
      t.attrSet('rel', 'noopener noreferrer nofollow');
    } else {
      t.attrSet('rel', 'nofollow');
    }
    return defaultLinkOpen(tokens, idx, o, env, self);
  };

  md.renderer.rules.image = (tokens, idx, o, env, self) => {
    const t = tokens[idx];
    const src = String(t.attrGet('src') ?? '');
    const alt = self.renderInlineAsText(t.children || [], o, env);
    if (!isSafeImageUrl(src)) return esc(alt ? `[image: ${alt}]` : '[image]');
    return `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" referrerpolicy="no-referrer">`;
  };


  // Panels (Confluence-style): ":::info Optional title" ... ":::" ; kinds info, note, warning, success, error, expand (collapsible).
  const PANEL_KINDS = ['info', 'note', 'warning', 'success', 'error', 'expand'];
  md.block.ruler.before('fence', 'veqsio_panel', (state, startLine, endLine, silent) => {
    const start = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];
    if (state.sCount[startLine] - state.blkIndent >= 4) return false;
    const head = /^:::(info|note|warning|success|error|expand)(?:[ \t]+(.{0,200}))?$/.exec(state.src.slice(start, max).trimEnd());
    if (!head || !PANEL_KINDS.includes(head[1])) return false;
    // find the closing ":::" at the same nesting level (panels do not nest inside each other)
    let line = startLine + 1;
    let closed = false;
    for (; line < endLine; line++) {
      const ls = state.bMarks[line] + state.tShift[line];
      if (state.src.slice(ls, state.eMarks[line]).trimEnd() === ':::') { closed = true; break; }
    }
    if (!closed) return false;
    if (silent) return true;
    const kind = head[1];
    const title = (head[2] ?? '').trim();
    const open = state.push('veqsio_panel_open', kind === 'expand' ? 'details' : 'div', 1);
    open.block = true;
    open.meta = { kind, title };
    open.map = [startLine, line];
    const oldParent = state.parentType;
    const oldMax = state.lineMax;
    (state as unknown as { parentType: string }).parentType = 'blockquote';
    state.lineMax = line;
    state.md.block.tokenize(state, startLine + 1, line);
    state.lineMax = oldMax;
    (state as unknown as { parentType: string }).parentType = oldParent;
    const close = state.push('veqsio_panel_close', kind === 'expand' ? 'details' : 'div', -1);
    close.block = true;
    state.line = line + 1;
    return true;
  });
  md.renderer.rules.veqsio_panel_open = (tokens, idx) => {
    const { kind, title } = tokens[idx].meta as { kind: string; title: string };
    if (kind === 'expand') return `<details class="rt-panel rt-panel-expand"><summary>${esc(title || '\u2026')}</summary>\n`;
    return `<div class="rt-panel rt-panel-${kind}">${title ? `<div class="rt-panel-title">${esc(title)}</div>` : ''}\n`;
  };
  md.renderer.rules.veqsio_panel_close = (tokens, idx) => (tokens[idx].tag === 'details' ? '</details>\n' : '</div>\n');

  // Diagrams: a ```mermaid fence is drawn in the browser (components/rich-text.tsx); the source stays in the HTML as text.
  const defaultFence = md.renderer.rules.fence || ((tokens, idx, o, _e, self) => self.renderToken(tokens, idx, o));
  md.renderer.rules.fence = (tokens, idx, o, env, self) => {
    const t = tokens[idx];
    if (t.info.trim().split(/\s+/)[0] === 'mermaid') {
      return `<div class="rt-mermaid" data-mermaid><pre><code>${esc(t.content)}</code></pre></div>\n`;
    }
    return defaultFence(tokens, idx, o, env, self);
  };

  // Tables scroll horizontally on small screens.
  md.renderer.rules.table_open = () => '<div class="rt-table-wrap"><table>\n';
  md.renderer.rules.table_close = () => '</table></div>\n';

  // Task lists + @mentions.
  md.core.ruler.push('veqsio_inline_extras', (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type !== 'inline' || !t.children) continue;
      if (i >= 2 && tokens[i - 1].type === 'paragraph_open' && tokens[i - 2].type === 'list_item_open' && t.children.length) {
        const first = t.children[0];
        const m = first.type === 'text' ? first.content.match(/^\[([ xX])\]\s+/) : null;
        if (m) {
          first.content = first.content.slice(m[0].length);
          const cb = new state.Token('html_inline', '', 0);
          cb.content = `<input type="checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> `;
          t.children.unshift(cb);
          tokens[i - 2].attrJoin('class', 'rt-task');
        }
      }
      const out: typeof t.children = [];
      let linkDepth = 0;
      for (const c of t.children) {
        if (c.type === 'link_open') linkDepth++;
        if (c.type === 'link_close') linkDepth--;
        if (c.type === 'text' && linkDepth === 0 && c.content.includes('@')) {
          const re = /(^|[\s(])@([A-Za-z0-9][\w.\-]{0,63})/g;
          let last = 0;
          let mm: RegExpExecArray | null;
          let found = false;
          while ((mm = re.exec(c.content))) {
            found = true;
            const start = mm.index + mm[1].length;
            if (start > last) {
              const tx = new state.Token('text', '', 0);
              tx.content = c.content.slice(last, start);
              out.push(tx);
            }
            const sp = new state.Token('html_inline', '', 0);
            sp.content = `<span class="rt-mention">@${esc(mm[2])}</span>`;
            out.push(sp);
            last = start + 1 + mm[2].length;
          }
          if (!found) out.push(c);
          else if (last < c.content.length) {
            const tx = new state.Token('text', '', 0);
            tx.content = c.content.slice(last);
            out.push(tx);
          }
        } else out.push(c);
      }
      t.children = out;
    }
  });
  return md;
}

let renderer: MD | null = null;

/** Render Markdown to safe HTML. */
export function renderMarkdown(src: string): string {
  renderer ??= createRenderer();
  return renderer.render(src.length > MAX_LENGTH ? src.slice(0, MAX_LENGTH) : src);
}

/** Render Markdown or Jira wiki markup (auto-detected) to safe HTML. */
const ATTACHMENT_REF = /!\[([^\]\n]*)\]\(attachment:([^)\s]+)\)/g;

/** The text that points a picture in the description at an attachment of the same item (`![name](attachment:name)`). */
export function attachmentRef(filename: string): string {
  return `![${filename.replace(/[\[\]\n]/g, ' ')}](attachment:${encodeURIComponent(filename)})`;
}

/** Removes the reference to one attachment (used when a pasted picture is taken out of the form again). */
export function removeAttachmentRef(text: string, filename: string): string {
  return text.split(attachmentRef(filename)).join('').replace(/\n{3,}/g, '\n\n');
}

/** Replaces `![alt](attachment:name)` by the attachment's address; a name that is not attached (yet) becomes the text `[image: alt]`. */
export function resolveAttachmentRefs(src: string, resolve?: (filename: string) => string | null | undefined): string {
  if (!src.includes('](attachment:')) return src;
  return src.replace(ATTACHMENT_REF, (whole, alt: string, name: string) => {
    let file = name;
    try { file = decodeURIComponent(name); } catch { /* keep as written */ }
    const url = resolve?.(file);
    return url ? `![${alt}](${url})` : `[image: ${alt || file}]`;
  });
}

export function renderRichText(src: string | null | undefined, opts: RenderOptions = {}): string {
  if (!src) return '';
  const format = opts.format ?? 'auto';
  const isWiki = format === 'wiki' || (format === 'auto' && looksLikeWikiMarkup(src));
  return renderMarkdown(isWiki ? wikiToMarkdown(src.slice(0, MAX_LENGTH), opts) : resolveAttachmentRefs(src, opts.resolveAttachment));
}
