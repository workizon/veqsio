import { baseTemplate } from './base';
import { emailTr } from './i18n';

export function slaBreachedTemplate(data: {
  issueKey: string;
  summary: string;
  projectName: string;
  slaName: string;
  targetText: string;
  issueUrl: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const content = `
    <p>${t('The SLA <strong>{sla}</strong> was breached on a request in <strong>{project}</strong>.', { sla: data.slaName, project: data.projectName })}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Request')}</span><span class="meta-value">${data.issueKey}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Target')}</span><span class="meta-value">${data.targetText}</span></div>
    </div>
    <a href="${data.issueUrl}" class="btn">${t('Open Request')}</a>
  `;
  return baseTemplate(t('SLA Breached: {issue}', { issue: data.issueKey }), content, undefined, data.locale);
}
