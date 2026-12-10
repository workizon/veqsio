import { baseTemplate } from './base';
import { emailTr } from './i18n';

export function sprintClosedTemplate(data: {
  sprintName: string;
  goal?: string;
  boardName: string;
  completedIssues: number;
  totalIssues: number;
  sprintUrl: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const content = `
    <p>${t('The sprint <strong>{sprint}</strong> has been closed in <strong>{board}</strong>.', { sprint: data.sprintName, board: data.boardName })}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Sprint')}</span><span class="meta-value">${data.sprintName}</span></div>
      ${data.goal ? `<div class="meta-row"><span class="meta-label">${t('Goal')}</span><span class="meta-value">${data.goal}</span></div>` : ''}
      <div class="meta-row"><span class="meta-label">${t('Completed')}</span><span class="meta-value">${data.completedIssues} / ${data.totalIssues}</span></div>
    </div>
    <a href="${data.sprintUrl}" class="btn">${t('View Sprint Report')}</a>
  `;
  return baseTemplate(t('Sprint Closed: {sprint}', { sprint: data.sprintName }), content, undefined, data.locale);
}
