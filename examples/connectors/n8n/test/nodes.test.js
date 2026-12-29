'use strict';
// Runs the compiled nodes (dist/) with a scripted n8n context. `npm test` builds first.
const test = require('node:test');
const assert = require('node:assert');
const { createHmac } = require('crypto');
const { Veqsio } = require('../dist/nodes/Veqsio/Veqsio.node');
const { VeqsioTrigger, expectedSignature, signatureMatches } = require('../dist/nodes/VeqsioTrigger/VeqsioTrigger.node');

function context(params, answers, extra = {}) {
  const calls = [];
  return {
    calls,
    getInputData: () => [{ json: {} }],
    getNodeParameter: (name) => params[name],
    getCredentials: async () => ({ baseUrl: 'https://v.example/' }),
    getNode: () => ({ name: 'Veqsio' }),
    continueOnFail: () => false,
    helpers: {
      httpRequestWithAuthentication: async function (_name, options) { calls.push(options); return answers.shift(); },
      returnJsonArray: (o) => [{ json: o }],
    },
    ...extra,
  };
}

test('create and paged search', async () => {
  let ctx = context({ operation: 'create', projectId: 2, issueTypeId: 1, summary: 'S', additionalFields: { labels: 'a, b' } }, [{ key: 'A-1' }]);
  const [out] = await new Veqsio().execute.call(ctx);
  assert.strictEqual(out[0].json.key, 'A-1');
  assert.deepStrictEqual(ctx.calls[0].body.fields.labels, ['a', 'b']);
  assert.strictEqual(ctx.calls[0].url, 'https://v.example/rest/api/2/issue');
  ctx = context({ operation: 'search', jql: 'x', returnAll: true }, [{ issues: [{ key: 'A-1' }], total: 2 }, { issues: [{ key: 'A-2' }], total: 2 }]);
  assert.strictEqual((await new Veqsio().execute.call(ctx))[0].length, 2);
  assert.deepStrictEqual(ctx.calls.map((c) => c.qs.startAt), [0, 1]);
});

test('signature', () => {
  const sig = 'sha256=' + createHmac('sha256', 's').update('body').digest('hex');
  assert.strictEqual(expectedSignature('s', 'body'), sig);
  assert.ok(signatureMatches('s', 'body', sig));
  for (const bad of [undefined, '', 'sha256=00', sig + '0']) assert.ok(!signatureMatches('s', 'body', bad));
});

test('trigger registers, verifies and removes its webhook', async () => {
  const staticData = {};
  const ctx = context({ projectId: 2, events: ['issue.created'] }, [{ id: 5 }, {}], {
    getWorkflowStaticData: () => staticData,
    getNodeWebhookUrl: () => 'https://n8n.example/webhook/x',
  });
  const node = new VeqsioTrigger();
  await node.webhookMethods.default.create.call(ctx);
  assert.strictEqual(staticData.webhookId, 5);

  const deliver = async (signature) => {
    const res = { code: 0, status(c) { this.code = c; return this; }, send() {} };
    const raw = Buffer.from('{"event":"issue.created"}');
    const hook = { ...ctx, getRequestObject: () => ({ rawBody: raw, headers: { 'x-veqsio-signature': signature(raw) } }), getResponseObject: () => res, getBodyData: () => JSON.parse(raw) };
    return { out: await node.webhook.call(hook), code: res.code };
  };
  assert.strictEqual((await deliver((raw) => expectedSignature(staticData.secret, raw))).out.workflowData[0][0].json.event, 'issue.created');
  assert.strictEqual((await deliver(() => 'sha256=00')).code, 401);

  await node.webhookMethods.default.delete.call(ctx);
  assert.strictEqual(ctx.calls[1].method, 'DELETE');
  assert.deepStrictEqual(staticData, {});
});
