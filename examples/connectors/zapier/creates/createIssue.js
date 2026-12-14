'use strict';
const { api, base, issueRecord } = require('../lib/common');

module.exports = {
  key: 'create_issue',
  noun: 'Issue',
  display: { label: 'Create Issue', description: 'Creates an issue in a project.' },
  operation: {
    inputFields: [
      { key: 'projectId', label: 'Project', required: true, dynamic: 'project.id.name' },
      {
        key: 'issueTypeId',
        label: 'Issue type',
        required: true,
        dynamic: 'issue_type.id.name',
      },
      { key: 'summary', label: 'Summary', required: true },
      { key: 'description', label: 'Description' },
      { key: 'labels', label: 'Labels', list: true },
      { key: 'priorityId', label: 'Priority ID', type: 'integer', helpText: 'Numeric priority id (GET /rest/api/2/priority). Left empty: the project default.' },
      { key: 'assigneeId', label: 'Assignee ID', type: 'integer', helpText: 'Numeric user id (the id field of GET /rest/api/2/myself shows your own).' },
    ],
    perform: async (z, bundle) => {
      const d = bundle.inputData;
      const fields = {
        project: { id: Number(d.projectId) },
        issuetype: { id: Number(d.issueTypeId) },
        summary: d.summary,
      };
      if (d.description) fields.description = d.description;
      if (d.labels && d.labels.length) fields.labels = d.labels;
      if (d.priorityId) fields.priority = { id: Number(d.priorityId) };
      if (d.assigneeId) fields.assignee = { id: Number(d.assigneeId) };
      const created = await z.request({ url: api(bundle, '/issue'), method: 'POST', body: { fields } });
      // POST answers { id, key, self }; fetch the issue so the Zap gets the full record
      const issue = await z.request({ url: api(bundle, `/issue/${encodeURIComponent(created.data.key)}`) });
      return issueRecord(issue.data, base(bundle));
    },
    sample: {
      id: '1',
      issueId: 1,
      issueKey: 'DEMO-1',
      summary: 'Sample issue',
      projectId: 1,
      projectName: 'Demo',
      status: 'To Do',
      issueType: 'Task',
      priority: 'Medium',
      reporter: 'Alex Example',
      labels: [],
      created: '2026-12-01T09:00:00.000Z',
      updated: '2026-12-01T09:00:00.000Z',
      issueUrl: 'https://veqsio.example.com/issues/DEMO-1',
    },
  },
};
