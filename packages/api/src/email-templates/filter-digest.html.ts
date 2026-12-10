import { baseTemplate } from './base';
import { emailTr } from './i18n';

/** All string values arrive pre-escaped from email.ts (escapeTemplateData). */
export function filterDigestTemplate(data: {
  filterName: string;
  total: number;
  shown: number;
  issues: { key: string; summary: string; status: string; url: string }[];
  filterUrl: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const rows = data.issues
    .map(
      (i) =>
        `<div class="meta-row"><span class="meta-label"><a href="${i.url}">${i.key}</a></span><span class="meta-value">${i.summary} <em>(${i.status})</em></span></div>`,
    )
    .join('\n      ');
  const more = data.total > data.shown ? `<p>${t('Showing {shown} of {total} issues.', { shown: data.shown, total: data.total })}</p>` : '';
  const content = `
    <p>${data.total === 1
      ? t('Your subscription to the filter <strong>{filter}</strong> found <strong>{total}</strong> issue.', { filter: data.filterName, total: data.total })
      : t('Your subscription to the filter <strong>{filter}</strong> found <strong>{total}</strong> issues.', { filter: data.filterName, total: data.total })}</p>
    <div class="meta">
      ${rows || `<div class="meta-row"><span class="meta-value">${t('No issues match this filter right now.')}</span></div>`}
    </div>
    ${more}
    <a href="${data.filterUrl}" class="btn">${t('Open Filter')}</a>
  `;
  return baseTemplate(t('Filter subscription'), content, undefined, data.locale);
}
