'use strict';
const { api } = require('../lib/common');

// Hidden dropdown helpers for the actions.
module.exports = {
  issueType: {
    key: 'issue_type',
    noun: 'Issue type',
    display: { label: 'New Issue Type', description: 'Lists issue types (dropdown helper).', hidden: true },
    operation: {
      perform: async (z, bundle) => {
        const response = await z.request({ url: api(bundle, '/issuetype') });
        return response.data.map((t) => ({ id: Number(t.id), name: t.name }));
      },
      sample: { id: 1, name: 'Task' },
    },
  },
  issueTransition: {
    key: 'issue_transition',
    noun: 'Transition',
    display: { label: 'New Transition', description: 'Lists the transitions of an issue (dropdown helper).', hidden: true },
    operation: {
      perform: async (z, bundle) => {
        if (!bundle.inputData.issueKey) return [];
        const response = await z.request({ url: api(bundle, `/issue/${encodeURIComponent(bundle.inputData.issueKey)}/transitions`) });
        return response.data.transitions.map((t) => ({ id: String(t.id), name: `${t.name} (to ${t.to.name})` }));
      },
      sample: { id: '1', name: 'Start Progress (to In Progress)' },
    },
  },
};
