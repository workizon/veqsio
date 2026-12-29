'use strict';
// Offline checks: signature logic and the shape of the app definition. No network, no Zapier account.
// Run: npm install && npm test (needs zapier-platform-core for the definition check)
const assert = require('assert');
const crypto = require('crypto');
const { hookSecret, sign, parseDelivery } = require('../lib/common');
const app = require('../index');

const bundle = (extra) => Object.assign({ authData: { baseUrl: 'https://v.example', accessToken: 'tok' } }, extra);
const body = JSON.stringify({ event: 'issue.created', timestamp: 't', payload: { issueKey: 'A-1', issueId: 5 } });
const secret = hookSecret(bundle());
assert.strictEqual(secret, crypto.createHmac('sha256', 'tok').update('veqsio-zapier-webhook').digest('hex'));

const call = (headers, content) =>
  parseDelivery(null, bundle({ rawRequest: { headers, content }, cleanedRequest: JSON.parse(body) }));

// good signature: one flat record, id = delivery id
const ok = call({ 'X-Veqsio-Signature': sign(secret, body), 'X-Veqsio-Delivery': 'd-1' }, body);
assert.deepStrictEqual(ok, [{ id: 'd-1', event: 'issue.created', timestamp: 't', issueKey: 'A-1', issueId: 5 }]);
// wrong signature: dropped
assert.deepStrictEqual(call({ 'x-veqsio-signature': 'sha256=00' }, body), []);
// tampered body: dropped
assert.deepStrictEqual(call({ 'x-veqsio-signature': sign(secret, body) }, body + ' '), []);
// no headers available: not checked, still delivered, id falls back to event:timestamp:key
assert.strictEqual(parseDelivery(null, bundle({ cleanedRequest: JSON.parse(body) }))[0].id, 'issue.created:t:A-1');

// definition shape
for (const t of ['new_issue', 'issue_updated', 'issue_transitioned', 'new_comment']) {
  const op = app.triggers[t].operation;
  assert.strictEqual(op.type, 'hook');
  assert.ok(op.performSubscribe && op.performUnsubscribe && op.perform && op.sample, t);
}
for (const c of ['create_issue', 'add_comment', 'transition_issue']) assert.ok(app.creates[c].operation.sample, c);
assert.ok(app.searches.find_issue.operation.sample);
console.log('offline checks passed');
