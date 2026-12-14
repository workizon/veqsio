'use strict';
const crypto = require('crypto');

/** Base URL without a trailing slash. */
const base = (bundle) => String(bundle.authData.baseUrl || '').replace(/\/+$/, '');
const api = (bundle, path) => `${base(bundle)}/rest/api/2${path}`;

/**
 * Signing secret of the webhooks this app registers. It has to be known both when the webhook is created
 * (performSubscribe) and when a delivery arrives (perform), and Zapier hands `perform` no data from the subscribe
 * step, only authData. So the secret is derived from the access token: no storage, and nobody without the token
 * can forge a delivery.
 */
const hookSecret = (bundle) =>
  crypto.createHmac('sha256', String(bundle.authData.accessToken)).update('veqsio-zapier-webhook').digest('hex');

/** `sha256=<hex HMAC-SHA256 of the raw body>`, the value of X-Veqsio-Signature. */
const sign = (secret, rawBody) => 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const header = (headers, name) => {
  if (!headers) return undefined;
  const k = Object.keys(headers).find((h) => h.toLowerCase() === name);
  return k ? headers[k] : undefined;
};

/**
 * Turns a Veqsio delivery ({event, timestamp, payload}) into one flat Zap record. Returns [] when the signature is
 * present and wrong. Zapier does not document that `bundle.rawRequest` always carries the headers and the raw body;
 * when either is missing the check is skipped (see README, "Signature check").
 */
const parseDelivery = (z, bundle) => {
  const raw = bundle.rawRequest || {};
  const signature = header(raw.headers, 'x-veqsio-signature');
  if (signature && typeof raw.content === 'string') {
    if (!safeEqual(signature, sign(hookSecret(bundle), raw.content))) return [];
  }
  const body = bundle.cleanedRequest || {};
  const delivery = header(raw.headers, 'x-veqsio-delivery');
  const payload = body.payload || {};
  const id = delivery || [body.event, body.timestamp, payload.issueKey, payload.commentId].filter(Boolean).join(':');
  return [Object.assign({ id, event: body.event, timestamp: body.timestamp }, payload)];
};

/** REST-hook subscribe: POST /webhook. Needs an administrator token with the admin scope. */
const subscribe = (event) => async (z, bundle) => {
  const response = await z.request({
    url: api(bundle, '/webhook'),
    method: 'POST',
    body: {
      url: bundle.targetUrl,
      events: [event],
      projectId: Number(bundle.inputData.projectId),
      secret: hookSecret(bundle),
    },
  });
  return response.data; // { id, self }; Zapier passes it back as bundle.subscribeData
};

const unsubscribe = async (z, bundle) => {
  const response = await z.request({
    url: api(bundle, `/webhook/${bundle.subscribeData.id}`),
    method: 'DELETE',
  });
  return response.data; // a 404 (already deleted) is let through by afterResponse in index.js
};

const projectField = {
  key: 'projectId',
  label: 'Project',
  required: true,
  dynamic: 'project.id.name',
  helpText: 'A webhook belongs to one project.',
};

/** Flattens a search / get result into the same record shape the hooks deliver (best effort, for samples and Find Issue). */
const issueRecord = (issue, baseUrl) => ({
  id: String(issue.id),
  issueId: issue.id,
  issueKey: issue.key,
  summary: issue.fields && issue.fields.summary,
  projectId: issue.fields && issue.fields.project && issue.fields.project.id,
  projectName: issue.fields && issue.fields.project && issue.fields.project.name,
  status: issue.fields && issue.fields.status && issue.fields.status.name,
  issueType: issue.fields && issue.fields.issuetype && issue.fields.issuetype.name,
  priority: issue.fields && issue.fields.priority && issue.fields.priority.name,
  assignee: issue.fields && issue.fields.assignee && issue.fields.assignee.displayName,
  reporter: issue.fields && issue.fields.reporter && issue.fields.reporter.displayName,
  description: issue.fields && issue.fields.description,
  labels: issue.fields && issue.fields.labels,
  created: issue.fields && issue.fields.created,
  updated: issue.fields && issue.fields.updated,
  issueUrl: `${baseUrl}/issues/${issue.key}`,
});

module.exports = { base, api, hookSecret, sign, safeEqual, parseDelivery, subscribe, unsubscribe, projectField, issueRecord };
