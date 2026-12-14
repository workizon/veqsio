'use strict';
const { api } = require('../lib/common');

module.exports = {
  key: 'add_comment',
  noun: 'Comment',
  display: { label: 'Add Comment', description: 'Adds a comment to an issue.' },
  operation: {
    inputFields: [
      { key: 'issueKey', label: 'Issue key', required: true, helpText: 'For example DEMO-12.' },
      { key: 'body', label: 'Comment', required: true },
    ],
    perform: async (z, bundle) => {
      const response = await z.request({
        url: api(bundle, `/issue/${encodeURIComponent(bundle.inputData.issueKey)}/comment`),
        method: 'POST',
        body: { body: bundle.inputData.body },
      });
      return response.data; // { id, self, author, body, internal, parentId, created }
    },
    sample: {
      id: '1',
      self: '/rest/api/2/issue/DEMO-1/comment/1',
      author: { id: 1, displayName: 'Alex Example', avatarUrl: null, isAgent: false },
      body: 'Sample comment',
      internal: false,
      parentId: null,
      created: '2026-12-01T09:15:00.000Z',
    },
  },
};
