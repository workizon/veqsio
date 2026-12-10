import { baseTemplate } from './base';
import { emailTr } from './i18n';
import { escapeHtml } from '../auth/reset-token';

export function passwordResetTemplate(data: {
  displayName: string;
  resetUrl: string;
  expiresInMinutes: number;
  locale?: string;
}) {
  const t = emailTr(data.locale);
  const name = escapeHtml(String(data.displayName ?? ''));
  const url = escapeHtml(String(data.resetUrl ?? ''));
  const minutes = Number(data.expiresInMinutes) || 60;
  const content = `
    <p>${t('Hi {name},', { name })}</p>
    <p>${t('We received a request to reset the password for your Veqsio account. Click the button below to choose a new password. This link expires in {minutes} minutes and can be used only once.', { minutes })}</p>
    <a href="${url}" class="btn">${t('Reset Password')}</a>
    <p style="margin-top:16px">${t('If the button does not work, copy and paste this link into your browser:')}<br/>${url}</p>
    <p>${t('If you did not request a password reset, you can safely ignore this email.')}</p>
  `;
  const footer = t('You received this e-mail because a password reset was requested for your Veqsio account.');
  return baseTemplate(t('Reset your Veqsio password'), content, { html: footer, text: footer }, data.locale);
}
