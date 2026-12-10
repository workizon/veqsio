import { baseTemplate } from './base';
import { emailTr } from './i18n';

/** Data arrives already HTML-escaped (see escapeTemplateData in services/email.ts). */
export function intakeNewTemplate(data: { projectName: string; title: string; source: string; link: string; more: string; locale?: string }) {
  const t = emailTr(data.locale);
  const more = data.more ? `<p>${t('More submissions may be waiting; this is the only email for the next 10 minutes.')}</p>` : '';
  const content = `<p>${t('A new submission is waiting for triage in <strong>{project}</strong>.', { project: data.projectName })}</p>
<div class="meta"><div class="meta-row"><span class="meta-label">${t('Title')}</span><span class="meta-value">${data.title}</span></div><div class="meta-row"><span class="meta-label">${t('Source')}</span><span class="meta-value">${data.source}</span></div></div>
<p><a href="${data.link}">${t('Open the intake queue')}</a></p>${more}`;
  return baseTemplate(t('New intake submission'), content, undefined, data.locale);
}
