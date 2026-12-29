'use strict';
const { base } = require('./lib/common');

module.exports = {
  type: 'custom',
  fields: [
    {
      key: 'baseUrl',
      label: 'Veqsio URL',
      type: 'string',
      required: true,
      helpText: 'Address of your Veqsio instance, for example `https://veqsio.example.com`. It must be reachable from the internet for Zapier.',
    },
    {
      key: 'accessToken',
      label: 'Personal access token',
      type: 'password',
      required: true,
      helpText:
        'Veqsio, Profile, Tokens ([how to create one](https://veqsio.com/docs/)). Actions and searches need the scopes `read:issues` and `write:issues`. The triggers register a webhook, which only administrators may do: use a token of an administrator with the `admin` scope.',
    },
  ],
  test: async (z, bundle) => {
    const response = await z.request({ url: `${base(bundle)}/rest/api/2/myself` });
    return response.data;
  },
  // myself returns { name, emailAddress, ... }
  connectionLabel: '{{name}} ({{emailAddress}})',
};
