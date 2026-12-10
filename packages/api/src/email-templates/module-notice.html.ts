import { baseTemplate } from './base';
import { emailTr } from './i18n';

/**
 * Generic notice used by modules: a heading, a few lines of text, an optional issue and a link.
 * Data arrives already HTML-escaped (see escapeTemplateData in services/email.ts). The heading, the lines and the action label are written
 * by the sender (in English); only the fixed labels around them follow the recipient's language.
 */
export function moduleNoticeTemplate(data: {
  heading: string;
  lines?: string[];
  issueKey?: string;
  summary?: string;
  url?: string;
  actionLabel?: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const lines = Array.isArray(data.lines) ? data.lines : [];
  const content = `
    <p><strong>${data.heading}</strong></p>
    ${lines.map((l) => `<p>${l}</p>`).join('\n')}
    ${data.issueKey ? `<div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Issue')}</span><span class="meta-value">${data.issueKey}</span></div>
      ${data.summary ? `<div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>` : ''}
    </div>` : ''}
    ${data.url ? `<a href="${data.url}" class="btn">${data.actionLabel || t('Open')}</a>` : ''}
  `;
  return baseTemplate(data.heading, content, undefined, data.locale);
}
