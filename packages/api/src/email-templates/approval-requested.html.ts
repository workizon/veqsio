import { baseTemplate } from './base';
import { emailTr } from './i18n';

/** Data arrives already HTML-escaped (see escapeTemplateData in services/email.ts). */
export function approvalRequestedTemplate(data: {
  issueKey: string;
  summary: string;
  projectName: string;
  approvalName: string;
  requesterName: string;
  reminder?: boolean;
  approvalsUrl: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const vars = { approval: data.approvalName, requester: data.requesterName, project: data.projectName };
  const intro = data.reminder
    ? t('Reminder: your decision is needed on <strong>{approval}</strong>, requested by {requester} in <strong>{project}</strong>.', vars)
    : t('Your decision is needed on <strong>{approval}</strong>, requested by {requester} in <strong>{project}</strong>.', vars);
  const content = `
    <p>${intro}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Request')}</span><span class="meta-value">${data.issueKey}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>
    </div>
    <a href="${data.approvalsUrl}" class="btn">${t('Review approval')}</a>
  `;
  return baseTemplate(data.reminder ? t('Approval reminder') : t('Approval requested'), content, undefined, data.locale);
}
