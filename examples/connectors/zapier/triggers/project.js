'use strict';
const { api } = require('../lib/common');

// Hidden: feeds the "Project" dropdown of the triggers.
module.exports = {
  key: 'project',
  noun: 'Project',
  display: { label: 'New Project', description: 'Lists projects (dropdown helper).', hidden: true },
  operation: {
    perform: async (z, bundle) => {
      const response = await z.request({ url: api(bundle, '/project') });
      return response.data.map((p) => ({ id: p.id, name: `${p.name} (${p.key})`, key: p.key }));
    },
    sample: { id: 1, name: 'Demo (DEMO)', key: 'DEMO' },
  },
};
