import { baseTemplate } from './base';
import { emailTr } from './i18n';

export function sprintStartedTemplate(data: {
  sprintName: string;
  goal?: string;
  boardName: string;
  startDate?: string;
  endDate?: string;
  sprintUrl: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const content = `
    <p>${t('A new sprint has started in <strong>{board}</strong>.', { board: data.boardName })}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Sprint')}</span><span class="meta-value">${data.sprintName}</span></div>
      ${data.goal ? `<div class="meta-row"><span class="meta-label">${t('Goal')}</span><span class="meta-value">${data.goal}</span></div>` : ''}
      ${data.startDate ? `<div class="meta-row"><span class="meta-label">${t('Start')}</span><span class="meta-value">${data.startDate}</span></div>` : ''}
      ${data.endDate ? `<div class="meta-row"><span class="meta-label">${t('End')}</span><span class="meta-value">${data.endDate}</span></div>` : ''}
    </div>
    <a href="${data.sprintUrl}" class="btn">${t('View Sprint')}</a>
  `;
  return baseTemplate(t('Sprint Started: {sprint}', { sprint: data.sprintName }), content, undefined, data.locale);
}
