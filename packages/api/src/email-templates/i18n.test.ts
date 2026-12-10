import { describe, expect, test } from 'bun:test';
import { EMAIL_LOCALES, DICTIONARIES, emailTr, matchEmailLocale, fillVars } from './i18n';
import { de } from './locales/de';
import { hi } from './locales/hi';
import { ja } from './locales/ja';

import { approvalDecidedTemplate } from './approval-decided.html';
import { approvalRequestedTemplate } from './approval-requested.html';
import { commentAddedTemplate } from './comment-added.html';
import { filterDigestTemplate } from './filter-digest.html';
import { intakeDecidedTemplate } from './intake-decided.html';
import { intakeNewTemplate } from './intake-new.html';
import { issueAssignedTemplate } from './issue-assigned.html';
import { issueCreatedTemplate } from './issue-created.html';
import { issueUpdatedTemplate } from './issue-updated.html';
import { mentionNotificationTemplate } from './mention-notification.html';
import { moduleNoticeTemplate } from './module-notice.html';
import { passwordResetTemplate } from './password-reset.html';
import { requestUpdateTemplate } from './request-update.html';
import { slaBreachedTemplate } from './sla-breached.html';
import { slaWarningTemplate } from './sla-warning.html';
import { sprintClosedTemplate } from './sprint-closed.html';
import { sprintStartedTemplate } from './sprint-started.html';

const base = { issueKey: 'ABC-1', summary: 'Sum', projectName: 'Proj', issueUrl: 'https://a.test/i', sprintName: 'S1', boardName: 'Board', sprintUrl: 'https://a.test/s' };
const renderAll = (locale: string) => ({
  'approval-decided': approvalDecidedTemplate({ ...base, approvalName: 'Ap', status: 'approved', locale }),
  'approval-requested': approvalRequestedTemplate({ ...base, approvalName: 'Ap', requesterName: 'Bob', approvalsUrl: 'https://a.test/a', locale }),
  'approval-reminder': approvalRequestedTemplate({ ...base, approvalName: 'Ap', requesterName: 'Bob', reminder: true, approvalsUrl: 'https://a.test/a', locale }),
  'comment-added': commentAddedTemplate({ ...base, authorName: 'Ann', commentBody: 'Hi', locale }),
  'filter-digest': filterDigestTemplate({ filterName: 'F', total: 5, shown: 2, issues: [{ key: 'A-1', summary: 's', status: 'Open', url: 'https://a.test' }], filterUrl: 'https://a.test/f', locale }),
  'filter-digest-empty': filterDigestTemplate({ filterName: 'F', total: 0, shown: 0, issues: [], filterUrl: 'https://a.test/f', locale }),
  'intake-accepted': intakeDecidedTemplate({ projectName: 'P', title: 'T', decision: 'accepted', requesterName: 'Rae', reason: 'ok', issueKey: 'A-1', locale }),
  'intake-declined': intakeDecidedTemplate({ projectName: 'P', title: 'T', decision: 'declined', requesterName: '', reason: '', issueKey: '', locale }),
  'intake-new': intakeNewTemplate({ projectName: 'P', title: 'T', source: 'web', link: 'https://a.test', more: 'yes', locale }),
  'issue-assigned': issueAssignedTemplate({ ...base, assignerName: 'Bob', priority: 'High', locale }),
  'issue-created': issueCreatedTemplate({ ...base, reporterName: 'Ann', priority: 'High', assignee: 'Bob', locale }),
  'issue-updated': issueUpdatedTemplate({ ...base, authorName: 'Ann', changes: [{ field: 'Status', oldValue: null, newValue: 'Done' }], locale }),
  'mention': mentionNotificationTemplate({ ...base, mentionerName: 'Ann', context: 'hey', locale }),
  'module-notice': moduleNoticeTemplate({ heading: 'H', lines: ['l'], issueKey: 'A-1', summary: 's', url: 'https://a.test', locale }),
  'password-reset': passwordResetTemplate({ displayName: 'Ann', resetUrl: 'https://a.test/r', expiresInMinutes: 30, locale }),
  'request-comment': requestUpdateTemplate({ kind: 'comment', ...base, deskName: 'Desk', authorName: 'Ann', body: 'x', requestUrl: 'https://a.test/r', replyHint: true, locale }),
  'request-status': requestUpdateTemplate({ kind: 'status', ...base, deskName: 'Desk', statusName: 'Done', requestUrl: 'https://a.test/r', locale }),
  'request-merged': requestUpdateTemplate({ kind: 'merged', ...base, deskName: 'Desk', mergedInto: 'ABC-2', requestUrl: 'https://a.test/r', locale }),
  'request-created': requestUpdateTemplate({ kind: 'created', ...base, deskName: 'Desk', authorName: 'Ann', requestUrl: 'https://a.test/r', locale }),
  'request-created-anon': requestUpdateTemplate({ kind: 'created', ...base, deskName: 'Desk', requestUrl: 'https://a.test/r', locale }),
  'sla-breached': slaBreachedTemplate({ ...base, slaName: 'TTR', targetText: '4h', locale }),
  'sla-warning': slaWarningTemplate({ ...base, slaName: 'TTR', targetText: '4h', remainingText: '10 min', locale }),
  'sprint-closed': sprintClosedTemplate({ ...base, completedIssues: 3, totalIssues: 4, locale }),
  'sprint-started': sprintStartedTemplate({ ...base, startDate: '2026-01-01', endDate: '2026-01-14', goal: 'G', locale }),
});

describe('e-mail language', () => {
  test('English is the source text and stays as it was', () => {
    const t = emailTr('en');
    expect(t('View Issue')).toBe('View Issue');
    expect(issueAssignedTemplate({ ...base, assignerName: 'Bob' }).text).toContain('Bob assigned an issue to you in Proj.');
    expect(sprintStartedTemplate({ ...base, startDate: '1' }).html).toContain('lang="en"');
  });
  test('unknown or missing language falls back to English', () => {
    expect(emailTr(undefined)('View Issue')).toBe('View Issue');
    expect(emailTr('xx')('View Issue')).toBe('View Issue');
    expect(emailTr('de')('A text that has no translation')).toBe('A text that has no translation');
  });
  test('language tags are matched by their base', () => {
    expect(matchEmailLocale('de-AT')).toBe('de');
    expect(matchEmailLocale('pt_BR')).toBe('pt');
    expect(matchEmailLocale('HI')).toBe('hi');
    expect(matchEmailLocale('xx')).toBeNull();
    expect(matchEmailLocale(null)).toBeNull();
  });
  test('placeholders are filled, a missing one is kept', () => {
    expect(fillVars('A {x} B {y}', { x: 1 })).toBe('A 1 B {y}');
    expect(fillVars('A {x}', { x: null })).toBe('A ');
  });
  test('a translated mail uses the language, the link and the data', () => {
    const m = issueAssignedTemplate({ ...base, assignerName: 'Bob', locale: 'de' });
    expect(m.html).toContain('lang="de"');
    expect(m.html).toContain(de['View Issue']);
    expect(m.text).toContain('https://a.test/i');
    expect(m.text).toContain('Bob');
    expect(hi['View Issue']).not.toBe('View Issue');
    expect(ja['View Issue']).not.toBe('View Issue');
  });
  test('the dictionaries all have the same texts as German and the same placeholders and tags', () => {
    const ref = Object.keys(de);
    const sig = (s: string) => JSON.stringify([[...s.matchAll(/\{[a-zA-Z]+\}/g)].map((m) => m[0]).sort(), [...s.matchAll(/<\/?strong>/g)].map((m) => m[0]).sort()]);
    for (const [id, dict] of Object.entries(DICTIONARIES)) {
      expect(Object.keys(dict)).toEqual(ref);
      for (const k of ref) expect([id, k, sig(dict[k])]).toEqual([id, k, sig(k)]);
    }
  });
  test('every template renders in every language without leftovers', () => {
    for (const locale of EMAIL_LOCALES) {
      for (const [name, m] of Object.entries(renderAll(locale))) {
        for (const out of [m.html, m.text]) {
          expect([locale, name, /\{[a-zA-Z]+\}/.test(out)]).toEqual([locale, name, false]);
          expect([locale, name, out.includes('undefined')]).toEqual([locale, name, false]);
        }
        expect(m.html).toContain(`lang="${locale}"`);
      }
    }
  });
  test('a language other than English changes the wording of every template', () => {
    const en = renderAll('en');
    for (const locale of EMAIL_LOCALES.filter((l) => l !== 'en')) {
      const out = renderAll(locale);
      for (const name of Object.keys(en)) expect([locale, name, out[name as keyof typeof out].text === en[name as keyof typeof en].text]).toEqual([locale, name, false]);
    }
  });
});
