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
const { addAuth, handleErrors } = require('./lib/middleware');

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
    [helpers.priority.key]: helpers.priority,
    [helpers.user.key]: helpers.user,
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
