import { baseTemplate } from './base';
import { emailTr } from './i18n';

export function issueAssignedTemplate(data: {
  issueKey: string;
  summary: string;
  projectName: string;
  assignerName: string;
  issueUrl: string;
  priority?: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const content = `
    <p>${t('<strong>{assigner}</strong> assigned an issue to you in <strong>{project}</strong>.', { assigner: data.assignerName, project: data.projectName })}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Issue')}</span><span class="meta-value">${data.issueKey}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>
      ${data.priority ? `<div class="meta-row"><span class="meta-label">${t('Priority')}</span><span class="meta-value">${data.priority}</span></div>` : ''}
    </div>
    <a href="${data.issueUrl}" class="btn">${t('View Issue')}</a>
  `;
  return baseTemplate(t('Assigned to You: {issue}', { issue: data.issueKey }), content, undefined, data.locale);
}
