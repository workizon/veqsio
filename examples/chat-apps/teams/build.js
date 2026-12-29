'use strict';
// Builds veqsio-teams.zip (manifest.json + two icons) for upload to Microsoft Teams. No dependencies.
//   node build.js --url https://veqsio.example.com --app-id <bot application id> [--developer "Your company"]
//                 [--privacy-url URL] [--terms-url URL] [--out veqsio-teams.zip]
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function manifest({ url, appId, developer, privacyUrl, termsUrl }) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('Teams needs an https address');
  if (!GUID.test(appId || '')) throw new Error('--app-id must be the bot application (client) id');
  const base = u.origin + u.pathname.replace(/\/+$/, '');
  const values = {
    APP_ID: appId.toLowerCase(), HOST: u.hostname, URL: base,
    DEVELOPER: (developer || u.hostname).slice(0, 32),
    PRIVACY_URL: privacyUrl || `${base}/privacy`, TERMS_URL: termsUrl || `${base}/terms`,
  };
  const text = fs.readFileSync(path.join(__dirname, 'manifest.json'), 'utf8')
    .replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => JSON.stringify(values[k]).slice(1, -1));
  return JSON.parse(text);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = (buf) => (buf.reduce((c, b) => crcTable[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

/** A plain zip archive of [name, Buffer] pairs. */
function zip(files) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const packed = zlib.deflateRawSync(data);
    const n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8); head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); head.copy(dir, 6, 4, 30); dir.writeUInt32LE(offset, 42);
    local.push(head, n, packed);
    central.push(dir, n);
    offset += head.length + n.length + packed.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

function build(options) {
  return zip([
    ['manifest.json', Buffer.from(JSON.stringify(manifest(options), null, 2))],
    ['color.png', fs.readFileSync(path.join(__dirname, 'color.png'))],
    ['outline.png', fs.readFileSync(path.join(__dirname, 'outline.png'))],
  ]);
}

module.exports = { manifest, build, zip };

if (require.main === module) {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase())] = process.argv[i + 1];
  if (!args.url || !args.appId) { console.error('Use: node build.js --url https://veqsio.example.com --app-id <guid>'); process.exit(1); }
  const out = args.out || 'veqsio-teams.zip';
  fs.writeFileSync(out, build(args));
  console.log(`Wrote ${out}`);
}
