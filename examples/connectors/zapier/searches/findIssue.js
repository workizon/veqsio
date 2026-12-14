'use strict';
const { api, base, issueRecord } = require('../lib/common');

module.exports = {
  key: 'find_issue',
  noun: 'Issue',
  display: { label: 'Find Issue by JQL', description: 'Finds issues with a JQL query. Returns the first match (or up to the limit).' },
  operation: {
    inputFields: [
      {
        key: 'jql',
        label: 'JQL',
        required: true,
        helpText: 'For example `project = DEMO AND status = "In Progress" ORDER BY updated DESC`. Only issues the token owner may see are found.',
      },
      { key: 'maxResults', label: 'Limit', type: 'integer', default: '1', helpText: 'Up to 50.' },
    ],
    perform: async (z, bundle) => {
      const max = Math.min(50, Math.max(1, Number(bundle.inputData.maxResults) || 1));
      const response = await z.request({ url: api(bundle, '/search'), params: { jql: bundle.inputData.jql, maxResults: max } });
      return response.data.issues.map((i) => issueRecord(i, base(bundle)));
    },
    sample: {
      id: '1',
      issueId: 1,
      issueKey: 'DEMO-1',
      summary: 'Sample issue',
      projectId: 1,
      projectName: 'Demo',
      status: 'In Progress',
      issueType: 'Task',
      priority: 'Medium',
      assignee: 'Sam Example',
      reporter: 'Alex Example',
      labels: [],
      created: '2026-12-01T09:00:00.000Z',
      updated: '2026-12-01T10:00:00.000Z',
      issueUrl: 'https://veqsio.example.com/issues/DEMO-1',
    },
  },
};
