import { baseTemplate } from './base';
import { emailTr } from './i18n';

/** Data arrives already HTML-escaped (see escapeTemplateData in services/email.ts). `reason` and `issueKey` may be empty strings. */
export function intakeDecidedTemplate(data: {
  projectName: string;
  title: string;
  decision: string;
  requesterName: string;
  reason: string;
  issueKey: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const greeting = data.requesterName ? t('Hello {name},', { name: data.requesterName }) : t('Hello,');
  const vars = { title: data.title, project: data.projectName };
  const body = data.decision === 'accepted'
    ? `<p>${t('Your submission <strong>{title}</strong> to <strong>{project}</strong> was accepted and is now being tracked.', vars)}</p>`
    : `<p>${t('Your submission <strong>{title}</strong> to <strong>{project}</strong> was declined.', vars)}</p>`;
  const reason = data.reason ? `<div class="meta"><div class="meta-row"><span class="meta-label">${t('Note')}</span><span class="meta-value">${data.reason}</span></div></div>` : '';
  const key = data.issueKey ? `<div class="meta"><div class="meta-row"><span class="meta-label">${t('Reference')}</span><span class="meta-value">${data.issueKey}</span></div></div>` : '';
  const content = `<p>${greeting}</p>${body}${reason}${key}`;
  return baseTemplate(data.decision === 'accepted' ? t('Submission accepted') : t('Submission declined'), content, undefined, data.locale);
}
