import { baseTemplate } from './base';
import { emailTr } from './i18n';

export function commentAddedTemplate(data: {
  issueKey: string;
  summary: string;
  projectName: string;
  authorName: string;
  commentBody: string;
  issueUrl: string;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const content = `
    <p>${t('<strong>{author}</strong> commented on <strong>{issue}</strong> in <strong>{project}</strong>.', { author: data.authorName, issue: data.issueKey, project: data.projectName })}</p>
    <div class="meta">
      <div class="meta-row"><span class="meta-label">${t('Issue')}</span><span class="meta-value">${data.issueKey}</span></div>
      <div class="meta-row"><span class="meta-label">${t('Summary')}</span><span class="meta-value">${data.summary}</span></div>
    </div>
    <div class="meta" style="margin-top:12px;">
      <p style="margin:0; font-style:italic; color:var(--text-primary);">${data.commentBody}</p>
    </div>
    <a href="${data.issueUrl}" class="btn">${t('View Comment')}</a>
  `;
  return baseTemplate(t('New Comment on {issue}', { issue: data.issueKey }), content, undefined, data.locale);
}
