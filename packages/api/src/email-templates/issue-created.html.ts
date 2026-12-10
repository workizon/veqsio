import { baseTemplate } from './base';
import { emailTr } from './i18n';

export function issueCreatedTemplate(data: {
  issueKey: string;
  summary: string;
  projectName: string;
  reporterName: string;
  issueUrl: string;
  priority?: string;
  assignee?: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const content = `
    <p>${t('A new issue has been created in <strong>{project}</strong>.', { project: data.projectName })}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Issue')}</span><span class="meta-value">${data.issueKey}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Reporter')}</span><span class="meta-value">${data.reporterName}</span></div>
      ${data.priority ? `<div class="meta-row"><span class="meta-label">${t('Priority')}</span><span class="meta-value">${data.priority}</span></div>` : ''}
      ${data.assignee ? `<div class="meta-row"><span class="meta-label">${t('Assignee')}</span><span class="meta-value">${data.assignee}</span></div>` : ''}
    </div>
    <a href="${data.issueUrl}" class="btn">${t('View Issue')}</a>
  `;
  return baseTemplate(t('Issue Created: {issue}', { issue: data.issueKey }), content, undefined, data.locale);
}
