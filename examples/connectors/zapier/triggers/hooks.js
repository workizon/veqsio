'use strict';
const { api, base, parseDelivery, subscribe, unsubscribe, projectField, issueRecord } = require('../lib/common');

const issueSample = {
  id: 'sample-delivery-1',
  event: 'issue.created',
  timestamp: '2026-12-01T09:00:00.000Z',
  issueKey: 'DEMO-1',
  summary: 'Sample issue',
  projectName: 'Demo',
  reporterName: 'Alex Example',
  priority: 'High',
  assignee: 'Sam Example',
  issueUrl: 'https://veqsio.example.com/issues/DEMO-1',
  projectId: 1,
  issueId: 1,
};

/** Samples taken from the real payloads (services/notifications.ts). */
const trigger = ({ key, noun, label, description, event, sample, list }) => ({
  key,
  noun,
  display: { label, description },
  operation: {
    type: 'hook',
    inputFields: [projectField],
    performSubscribe: subscribe(event),
    performUnsubscribe: unsubscribe,
    perform: (z, bundle) => parseDelivery(z, bundle),
    // Used for "Test trigger" before any real event arrived.
    performList: list,
    sample,
    outputFields: [
      { key: 'id', label: 'Delivery ID' },
      { key: 'event', label: 'Event' },
      { key: 'issueKey', label: 'Issue key' },
      { key: 'summary', label: 'Summary' },
      { key: 'projectName', label: 'Project' },
      { key: 'issueUrl', label: 'Issue URL' },
    ],
  },
});

/** Recent issues of the project, flattened like a delivery (only for "Test trigger"). */
const recentIssues = (order) => async (z, bundle) => {
  const response = await z.request({ url: api(bundle, '/search'), params: { jql: `ORDER BY ${order} DESC`, maxResults: 20 } });
  return response.data.issues
    .filter((i) => i.fields.project.id === Number(bundle.inputData.projectId))
    .slice(0, 3)
    .map((i) => issueRecord(i, base(bundle)));
};

/** Newest comments of the project's recently updated issues, shaped like a comment.added delivery (only for "Test trigger"). */
const recentComments = async (z, bundle) => {
  const issues = await z.request({ url: api(bundle, '/search'), params: { jql: 'ORDER BY updated DESC', maxResults: 20 } });
  const mine = issues.data.issues.filter((i) => i.fields.project.id === Number(bundle.inputData.projectId)).slice(0, 3);
  const out = [];
  for (const issue of mine) {
    const res = await z.request({ url: api(bundle, `/issue/${encodeURIComponent(issue.key)}/comment`) });
    for (const c of res.data.comments.slice(0, 1)) {
      out.push({
        id: `comment-${c.id}`,
        event: 'comment.added',
        timestamp: c.created,
        issueKey: issue.key,
        summary: issue.fields.summary,
        projectName: issue.fields.project.name,
        authorName: c.author && c.author.displayName,
        commentBody: c.body,
        issueUrl: `${base(bundle)}/issues/${issue.key}?comment=${c.id}`,
        projectId: issue.fields.project.id,
        issueId: issue.id,
        commentId: Number(c.id),
      });
    }
  }
  return out;
};

module.exports = {
  newIssue: trigger({
    key: 'new_issue',
    noun: 'Issue',
    label: 'New Issue',
    description: 'Triggers when an issue is created in a project.',
    event: 'issue.created',
    sample: issueSample,
    list: recentIssues('created'),
  }),
  issueUpdated: trigger({
    key: 'issue_updated',
    noun: 'Issue',
    label: 'Issue Updated',
    description: 'Triggers when a field of an issue changes (not a status change; use Issue Transitioned for that).',
    event: 'issue.updated',
    sample: {
      id: 'sample-delivery-2',
      event: 'issue.updated',
      timestamp: '2026-12-01T09:05:00.000Z',
      issueKey: 'DEMO-1',
      summary: 'Sample issue',
      projectName: 'Demo',
      authorName: 'Alex Example',
      changes: [{ field: 'priority', oldValue: 'Medium', newValue: 'High' }],
      issueUrl: 'https://veqsio.example.com/issues/DEMO-1',
      projectId: 1,
      issueId: 1,
    },
    list: recentIssues('updated'),
  }),
  issueTransitioned: trigger({
    key: 'issue_transitioned',
    noun: 'Issue',
    label: 'Issue Transitioned',
    description: 'Triggers when an issue moves to another status.',
    event: 'issue.transitioned',
    sample: {
      id: 'sample-delivery-3',
      event: 'issue.transitioned',
      timestamp: '2026-12-01T09:10:00.000Z',
      issueKey: 'DEMO-1',
      summary: 'Sample issue',
      projectName: 'Demo',
      authorName: 'Alex Example',
      changes: [{ field: 'status', oldValue: 'To Do', newValue: 'In Progress' }],
      issueUrl: 'https://veqsio.example.com/issues/DEMO-1',
      projectId: 1,
      issueId: 1,
    },
    list: recentIssues('updated'),
  }),
  newComment: trigger({
    key: 'new_comment',
    noun: 'Comment',
    label: 'New Comment',
    description: 'Triggers when a comment is added to an issue.',
    event: 'comment.added',
    sample: {
      id: 'sample-delivery-4',
      event: 'comment.added',
      timestamp: '2026-12-01T09:15:00.000Z',
      issueKey: 'DEMO-1',
      summary: 'Sample issue',
      projectName: 'Demo',
      authorName: 'Alex Example',
      commentBody: 'Sample comment',
      issueUrl: 'https://veqsio.example.com/issues/DEMO-1?comment=1',
      projectId: 1,
      issueId: 1,
      commentId: 1,
    },
    list: recentComments,
  }),
};
