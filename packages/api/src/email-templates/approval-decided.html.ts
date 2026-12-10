import { baseTemplate } from './base';
import { emailTr } from './i18n';

/** Data arrives already HTML-escaped (see escapeTemplateData in services/email.ts). */
export function approvalDecidedTemplate(data: {
  issueKey: string;
  summary: string;
  projectName: string;
  approvalName: string;
  status: string;
  issueUrl: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const status = data.status === 'approved' || data.status === 'declined' ? t(data.status) : data.status;
  const content = `
    <p>${t('The approval <strong>{approval}</strong> in <strong>{project}</strong> finished with the result <strong>{status}</strong>.', { approval: data.approvalName, project: data.projectName, status })}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Issue')}</span><span class="meta-value">${data.issueKey}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>
    </div>
    <a href="${data.issueUrl}" class="btn">${t('Open issue')}</a>
  `;
  return baseTemplate(t('Approval completed'), content, undefined, data.locale);
}
