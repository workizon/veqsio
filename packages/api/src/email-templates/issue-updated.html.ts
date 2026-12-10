import { baseTemplate } from './base';
import { emailTr } from './i18n';

export function issueUpdatedTemplate(data: {
  issueKey: string;
  summary: string;
  projectName: string;
  authorName: string;
  changes: Array<{ field: string; oldValue: string | null; newValue: string | null }>;
  issueUrl: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const changesHtml = data.changes.map(c => {
    const oldVal = c.oldValue ?? t('(none)');
    const newVal = c.newValue ?? t('(none)');
    return `<div class="meta-row"><span class="meta-label">${c.field}</span><span class="meta-value">${oldVal} &rarr; ${newVal}</span></div>`;
  }).join('');

  const content = `
    <p>${t('<strong>{author}</strong> updated an issue in <strong>{project}</strong>.', { author: data.authorName, project: data.projectName })}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Issue')}</span><span class="meta-value">${data.issueKey}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>
      ${changesHtml}
    </div>
    <a href="${data.issueUrl}" class="btn">${t('View Issue')}</a>
  `;
  return baseTemplate(t('Issue Updated: {issue}', { issue: data.issueKey }), content, undefined, data.locale);
}
