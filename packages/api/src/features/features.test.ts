import { describe, expect, test } from 'bun:test';
import { FEATURES, featureOfPath, featuresOfPath, projectKeyOfPath } from './index';
import { coreJobs } from '../ops/core-jobs';

// one real path per switch: with the switch off these answer 404 (featureGate)
const SAMPLE: Record<string, string[]> = {
  servicedesk: ['/rest/servicedeskapi/servicedesk'],
  dashboards: ['/rest/api/2/dashboard'],
  automation: ['/rest/api/2/automation/rules'],
  approvals: ['/rest/api/2/approval/mine'],
  roadmap: ['/rest/agile/1.0/project/ABC/roadmap'],
  worklogs: ['/rest/api/2/worklog/list', '/rest/api/2/issue/ABC-1/worklog'],
  git: ['/rest/webhooks/scm/github', '/rest/api/2/user/scm-accounts', '/rest/api/2/admin/scm-oauth-apps'],
  intake: ['/rest/api/2/project/ABC/intake'],
  reactions: ['/rest/api/2/issue/ABC-1/comment/5/reaction'],
  updates: ['/rest/api/2/project/ABC/status-updates'],
  pages: ['/rest/api/2/pages', '/rest/api/2/pages/4/images', '/rest/public/pages/4/images/x.png', '/rest/public/projects/ABC/pages'],
  poker: ['/rest/agile/1.0/poker/3', '/rest/agile/1.0/board/3/poker'],
  checklists: ['/rest/api/2/issue/ABC-1/checklist', '/rest/api/2/issue/ABC-1/checklist/4', '/rest/api/2/project/ABC/checklist-template', '/rest/api/2/checklist-template/4'],
  diagrams: ['/rest/api/2/issue/ABC-1/diagram', '/rest/api/2/issue/ABC-1/diagram/4'],
  views: ['/rest/api/2/views'],
  initiatives: ['/rest/api/2/initiatives'],
  milestones: ['/rest/api/2/project/ABC/milestones'],
  teamspaces: ['/rest/api/2/teamspace', '/rest/api/2/teamspace/3'],
  oncall: ['/rest/api/2/oncall/schedule', '/rest/api/2/oncall/alert', '/rest/api/2/oncall/schedule/2/override'],
  agents: ['/rest/api/2/admin/agents', '/rest/api/2/agent-runs/9'],
  integrations: ['/rest/api/2/webhooks/inbound/abc123', '/rest/api/2/integrations/slack/command', '/rest/api/2/user/slack-link-code', '/rest/api/2/admin/slack-commands'],
  weblinks: ['/rest/api/2/issue/ABC-1/weblink', '/rest/api/2/issue/ABC-1/weblink/4'],
  calendar: ['/rest/api/2/calendar/feed', '/rest/api/2/calendar/feed/abcdef.ics'],
  ai: ['/rest/api/2/ai/features', '/rest/api/2/issue/ai/suggest', '/rest/api/2/issue/ABC-1/ai/summarize', '/rest/api/2/automation/ai/draft', '/rest/api/2/project/ABC/ai/release-notes'],
  'chat-apps': ['/rest/api/2/integrations/slack/events', '/rest/api/2/integrations/teams/messages', '/rest/api/2/user/teams-link-code', '/rest/api/2/admin/chat-apps'],
  'backlog-doctor': ['/rest/api/2/admin/backlog/report', '/rest/api/2/admin/backlog/sprint-suggestions'],
  'customer-signals': ['/rest/api/2/admin/customer-signals', '/rest/api/2/issue/ABC-1/customer-count'],
};

describe('feature switches', () => {
  test('ids are unique and every switch has a name, a description and paths', () => {
    expect(new Set(FEATURES.map((f) => f.id)).size).toBe(FEATURES.length);
    for (const f of FEATURES) { expect(f.name.length).toBeGreaterThan(1); expect(f.description.length).toBeGreaterThan(10); expect(f.paths.length).toBeGreaterThan(0); }
  });
  test('each switch closes its sample paths', () => {
    for (const f of FEATURES) {
      const paths = SAMPLE[f.id];
      expect(paths, `no sample path for the switch "${f.id}": add one so it stays covered`).toBeDefined();
      for (const p of paths) expect(featuresOfPath(p).map((x) => x.id), p).toContain(f.id);
    }
  });
  test('the admin settings of a switch stay reachable while it is off', () => {
    expect(featureOfPath('/rest/api/2/admin/ai')).toBeUndefined();
    expect(featureOfPath('/rest/api/2/admin/features')).toBeUndefined();
  });
  test('the AI draft of an automation rule is closed by Automation and by AI assist', () => {
    expect(featuresOfPath('/rest/api/2/automation/ai/draft').map((x) => x.id).sort()).toEqual(['ai', 'automation']);
    expect(featureOfPath('/rest/api/2/dashboard')?.id).toBe('dashboards');
  });
  test('background jobs name an existing switch', () => {
    const ids = new Set(FEATURES.map((f) => f.id));
    const withFeature = coreJobs().filter((j) => j.feature);
    expect(withFeature.length).toBeGreaterThan(0);
    for (const j of withFeature) expect(ids.has(j.feature!), `${j.name} -> ${j.feature}`).toBe(true);
  });
  test('project scoped switches find the project in their paths', () => {
    expect(projectKeyOfPath('/rest/api/2/issue/ABC-1/worklog')).toBe('ABC');
    expect(projectKeyOfPath('/rest/agile/1.0/project/abc/roadmap')).toBe('ABC');
  });
});
