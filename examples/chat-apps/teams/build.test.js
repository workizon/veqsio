'use strict';
// node --test
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { manifest, build } = require('./build');

const opts = { url: 'https://veqsio.example.com/', appId: '11111111-2222-3333-4444-555555555555' };

test('manifest is filled in', () => {
  const m = manifest(opts);
  assert.ok(!JSON.stringify(m).includes('{{'));
  assert.strictEqual(m.bots[0].botId, opts.appId);
  assert.deepStrictEqual(m.composeExtensions[0].messageHandlers[0].value.domains, ['veqsio.example.com']);
  assert.ok(m.name.short.length <= 30 && m.description.short.length <= 80 && m.developer.name.length <= 32);
  assert.throws(() => manifest({ ...opts, url: 'http://x' }));
  assert.throws(() => manifest({ ...opts, appId: 'x' }));
});

test('package holds the manifest and icons of the required sizes', () => {
  const zip = build(opts);
  const files = {};
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
    const packed = zip.readUInt32LE(at + 18), n = zip.readUInt16LE(at + 26);
    const name = zip.subarray(at + 30, at + 30 + n).toString();
    files[name] = zlib.inflateRawSync(zip.subarray(at + 30 + n, at + 30 + n + packed));
    at += 30 + n + packed;
  }
  assert.deepStrictEqual(Object.keys(files), ['manifest.json', 'color.png', 'outline.png']);
  assert.strictEqual(files['color.png'].readUInt32BE(16), 192);
  assert.strictEqual(files['outline.png'].readUInt32BE(16), 32);
});
