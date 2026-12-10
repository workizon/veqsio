import { baseTemplate } from './base';
import { emailTr } from './i18n';

/**
 * Customer-facing mail about a service desk request (agent reply, status change, merge, "raised on your behalf").
 * All string values arrive already HTML-escaped (see escapeTemplateData in services/email.ts); the plain-text
 * part is decoded again by the caller. The footer is transactional: no unsubscribe/preferences link.
 */
export function requestUpdateTemplate(data: {
  kind: 'comment' | 'status' | 'merged' | 'created';
  issueKey: string;
  summary: string;
  deskName: string;
  authorName?: string;
  body?: string;
  statusName?: string;
  mergedInto?: string;
  requestUrl: string;
  replyHint?: boolean;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const author = data.authorName ?? t('Support');
  const kinds = {
    comment: ['<strong>{author}</strong> replied to your request <strong>{issue}</strong>.', '{author} replied to your request {issue}.'],
    status: ['The status of your request <strong>{issue}</strong> changed to <strong>{status}</strong>.', 'The status of your request {issue} changed to {status}.'],
    merged: ['Your request <strong>{issue}</strong> was merged into <strong>{target}</strong>, which now tracks this issue.', 'Your request {issue} was merged into {target}, which now tracks this issue.'],
    created: ['A request was raised on your behalf: <strong>{issue}</strong>.', 'A request was raised on your behalf: {issue}.'],
    createdBy: ['A request was raised on your behalf by <strong>{author}</strong>: <strong>{issue}</strong>.', 'A request was raised on your behalf by {author}: {issue}.'],
  } as const;
  const k = data.kind === 'created' && data.authorName ? 'createdBy' : data.kind;
  const vars = { author, issue: data.issueKey, status: data.statusName ?? '', target: data.mergedInto ?? '' };
  const intro = t(kinds[k][0], vars);
  const introText = t(kinds[k][1], vars);

  const bodyHtml = data.body
    ? `<div class="meta" style="margin-top:12px;"><p style="margin:0; color:var(--text-primary);">${data.body.replace(/\r?\n/g, '<br/>')}</p></div>`
    : '';
  const hint = data.replyHint ? `<p>${t('You can reply to this email to add a comment to the request.')}</p>` : '';
  const content = `
    <p>${intro}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Request')}</span><span class="meta-value">${data.issueKey}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>
    </div>
    ${bodyHtml}
    ${hint}
    <a href="${data.requestUrl}" class="btn">${t('View request')}</a>
  `;

  const footerText = t('This message is about your request {issue} with {desk}. It is a service message, so there is nothing to unsubscribe from.', { issue: data.issueKey, desk: data.deskName });
  const footer = { html: footerText, text: footerText };
  const { html } = baseTemplate(`[${data.issueKey}] ${data.summary}`, content, footer, data.locale);
  const text = [
    introText,
    '',
    `${t('Request')}: ${data.issueKey}`,
    `${t('Summary')}: ${data.summary}`,
    ...(data.body ? ['', data.body] : []),
    '',
    ...(data.replyHint ? [t('You can reply to this email to add a comment to the request.'), ''] : []),
    `${t('View request')}: ${data.requestUrl}`,
    '',
    '--',
    footer.text,
  ].join('\n');
  return { html, text };
}
