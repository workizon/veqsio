'use strict';
const { api } = require('../lib/common');

module.exports = {
  key: 'transition_issue',
  noun: 'Issue',
  display: { label: 'Transition Issue', description: 'Moves an issue to another status with a workflow transition.' },
  operation: {
    inputFields: [
      { key: 'issueKey', label: 'Issue key', required: true, altersDynamicFields: true, helpText: 'For example DEMO-12.' },
      {
        key: 'transitionId',
        label: 'Transition',
        required: true,
        dynamic: 'issue_transition.id.name',
        helpText: 'Pick one of the transitions the token owner may use right now, or map a transition id.',
      },
      { key: 'comment', label: 'Comment', helpText: 'Optional, added with the transition.' },
    ],
    perform: async (z, bundle) => {
      const body = { transition: { id: String(bundle.inputData.transitionId) } };
      if (bundle.inputData.comment) body.comment = bundle.inputData.comment;
      await z.request({
        url: api(bundle, `/issue/${encodeURIComponent(bundle.inputData.issueKey)}/transitions`),
        method: 'POST',
        body,
      });
      // the API answers an empty object: return something a Zap can use
      return { id: bundle.inputData.issueKey, issueKey: bundle.inputData.issueKey, transitionId: String(bundle.inputData.transitionId), success: true };
    },
    sample: { id: 'DEMO-1', issueKey: 'DEMO-1', transitionId: '1', success: true },
  },
};
