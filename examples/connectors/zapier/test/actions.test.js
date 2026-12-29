'use strict';
// Triggers, actions, search and helpers against a scripted z.request. No dependencies, no network.
// The same functions are run against the real Veqsio API by packages/api/tests/integration/connectors.api.ts.
const test = require('node:test');
const assert = require('node:assert');
const hooks = require('../triggers/hooks');
const helpers = require('../triggers/helpers');
const createIssue = require('../creates/createIssue');
const addComment = require('../creates/addComment');
const transitionIssue = require('../creates/transitionIssue');
const findIssue = require('../searches/findIssue');
const { addAuth, handleErrors } = require('../lib/middleware');

const issue = { id: 7, key: 'A-1', fields: { summary: 'S', project: { id: 2, name: 'Alpha' }, status: { name: 'To Do' }, labels: [] } };

function run(op, inputData, answers, extra = {}) {
  const calls = [];
  const z = { request: async (r) => { calls.push(r); return { status: 200, data: answers.shift() }; } };
  const bundle = { authData: { baseUrl: 'https://v.example/', accessToken: 'tok' }, inputData, ...extra };
  return op(z, bundle).then((result) => ({ result, calls }));
}

test('create issue posts the fields and returns the full record', async () => {
  const { result, calls } = await run(createIssue.operation.perform, { projectId: '2', issueTypeId: '1', summary: 'S', labels: ['x'], assigneeId: '5' }, [{ key: 'A-1' }, issue]);
  assert.deepStrictEqual(calls[0].body.fields, { project: { id: 2 }, issuetype: { id: 1 }, summary: 'S', labels: ['x'], assignee: { id: 5 } });
  assert.strictEqual(calls[0].url, 'https://v.example/rest/api/2/issue');
  assert.strictEqual(result.issueUrl, 'https://v.example/issues/A-1');
});

test('comment, transition and search', async () => {
  let r = await run(addComment.operation.perform, { issueKey: 'A-1', body: 'hi' }, [{ id: '3' }]);
  assert.deepStrictEqual([r.calls[0].method, r.calls[0].body], ['POST', { body: 'hi' }]);
  r = await run(transitionIssue.operation.perform, { issueKey: 'A-1', transitionId: '4', comment: 'done' }, [{}]);
  assert.deepStrictEqual(r.calls[0].body, { transition: { id: '4' }, comment: 'done' });
  assert.strictEqual(r.result.success, true);
  r = await run(findIssue.operation.perform, { jql: 'x', maxResults: '500' }, [{ issues: [issue] }]);
  assert.strictEqual(r.calls[0].params.maxResults, 50);
  assert.strictEqual(r.result[0].issueKey, 'A-1');
});

test('subscribe, unsubscribe and test data of a trigger', async () => {
  const op = hooks.newIssue.operation;
  let r = await run(op.performSubscribe, { projectId: '2' }, [{ id: 9 }], { targetUrl: 'https://hooks.zapier.com/x' });
  assert.deepStrictEqual([r.calls[0].body.events, r.calls[0].body.projectId], [['issue.created'], 2]);
  assert.match(r.calls[0].body.secret, /^[0-9a-f]{64}$/);
  r = await run(op.performUnsubscribe, {}, [{}], { subscribeData: { id: 9 } });
  assert.deepStrictEqual([r.calls[0].method, r.calls[0].url], ['DELETE', 'https://v.example/rest/api/2/webhook/9']);
  r = await run(op.performList, { projectId: '2' }, [{ issues: [issue] }]);
  assert.match(r.calls[0].params.jql, /^project = 2 ORDER BY created DESC$/);
  assert.strictEqual(r.result[0].id, '7');
});

test('dropdown helpers', async () => {
  assert.deepStrictEqual((await run(helpers.priority.operation.perform, {}, [[{ id: '3', name: 'Medium' }]])).result, [{ id: 3, name: 'Medium' }]);
  assert.deepStrictEqual((await run(helpers.user.operation.perform, {}, [[{ id: 1, name: 'A', active: true }, { id: 2, name: 'B', active: false }]])).result, [{ id: 1, name: 'A' }]);
  assert.deepStrictEqual((await run(helpers.issueTransition.operation.perform, {}, [])).result, []);
});

test('every request carries the token; errors are readable; a repeated delete is fine', () => {
  assert.strictEqual(addAuth({}, null, { authData: { accessToken: 't' } }).headers.Authorization, 'Bearer t');
  const z = { errors: { Error: class extends Error {} } };
  assert.throws(() => handleErrors({ status: 403, data: { errorMessages: ['Forbidden'] } }, z), /Forbidden/);
  assert.ok(handleErrors({ status: 404, request: { method: 'DELETE' } }, z));
});
