'use strict';
const { version } = require('./package.json');
const platformVersion = require('zapier-platform-core').version;
const authentication = require('./authentication');
const project = require('./triggers/project');
const helpers = require('./triggers/helpers');
const hooks = require('./triggers/hooks');
const createIssue = require('./creates/createIssue');
const addComment = require('./creates/addComment');
const transitionIssue = require('./creates/transitionIssue');
const findIssue = require('./searches/findIssue');

// Every request carries the personal access token. A 401 means the token is wrong or expired: ask for a new one.
const addAuth = (request, z, bundle) => {
  request.headers = request.headers || {};
  request.headers.Authorization = `Bearer ${bundle.authData.accessToken}`;
  request.headers.Accept = 'application/json';
  return request;
};

const handleErrors = (response, z) => {
  // 401: leave it to Zapier, which treats it as "the connection needs to be reconnected".
  if (response.status === 401) return response;
  // Deleting a webhook that is already gone is fine (performUnsubscribe).
  if (response.status === 404 && response.request && response.request.method === 'DELETE') return response;
  if (response.status >= 400) {
    // Veqsio errors are { errorMessages: [...] }
    const msg = response.data && Array.isArray(response.data.errorMessages) && response.data.errorMessages.join(' ');
    throw new z.errors.Error(msg || `Veqsio answered HTTP ${response.status}`, 'VeqsioError', response.status);
  }
  return response;
};

module.exports = {
  version,
  platformVersion,
  authentication,
  flags: { cleanInputData: false },
  beforeRequest: [addAuth],
  afterResponse: [handleErrors],
  triggers: {
    [project.key]: project,
    [helpers.issueType.key]: helpers.issueType,
    [helpers.issueTransition.key]: helpers.issueTransition,
    [hooks.newIssue.key]: hooks.newIssue,
    [hooks.issueUpdated.key]: hooks.issueUpdated,
    [hooks.issueTransitioned.key]: hooks.issueTransitioned,
    [hooks.newComment.key]: hooks.newComment,
  },
  creates: {
    [createIssue.key]: createIssue,
    [addComment.key]: addComment,
    [transitionIssue.key]: transitionIssue,
  },
  searches: { [findIssue.key]: findIssue },
};
