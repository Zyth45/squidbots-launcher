'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { tempDir } = require('./helpers.cjs');
const { fetchSigned, publicKey } = require('../src/signing.cjs');
const { sha512 } = require('../src/launcher-updates.cjs');

const TOOL = path.join(__dirname, '..', '..', 'tools', 'publish-launcher.mjs');
const fileFetch = root => async url => {
  try { return new Response(await fsp.readFile(path.join(root, new URL(String(url)).pathname.split('/').pop()))); }
  catch { return new Response('', { status: 404 }); }
};

async function build(dist, installer, proof = true) {
  await fsp.mkdir(dist, { recursive: true });
  await fsp.writeFile(path.join(dist, 'Setup-1.2.0.exe'), installer);
  const hash = crypto.createHash('sha512').update(installer).digest('base64');
  await fsp.writeFile(path.join(dist, 'latest.yml'), `version: 1.2.0\nfiles:\n  - url: Setup-1.2.0.exe\n    sha512: ${hash}\npath: Setup-1.2.0.exe\nsha512: ${hash}\n`);
  // What tools/prove-launcher.mjs writes once the installer installed and reached its home screen.
  if (proof) await fsp.writeFile(path.join(dist, 'Setup-1.2.0.exe.proof.json'), JSON.stringify({ installer: 'Setup-1.2.0.exe', sha512: hash, version: '1.2.0', home: 'ACCUEIL' }));
}

test('publish-launcher publishes nothing without a proof that this installer installs and starts (user, 13/11)', async () => {
  const root = await tempDir();
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = path.join(root, 'key.pem');
  await fsp.writeFile(pem, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const dist = path.join(root, 'dist');
  const out = path.join(root, 'out');
  await build(dist, Buffer.from('installer v1.2.0'), false);
  assert.throws(() => execFileSync(process.execPath, [TOOL, dist, out, '--key', pem], { stdio: 'pipe' }), /no proof/);
  await assert.rejects(fsp.access(path.join(out, 'launcher.json')));
  // A proof of another installer does not count.
  await fsp.writeFile(path.join(dist, 'Setup-1.2.0.exe.proof.json'), JSON.stringify({ sha512: 'other', version: '1.2.0', home: 'ACCUEIL' }));
  assert.throws(() => execFileSync(process.execPath, [TOOL, dist, out, '--key', pem], { stdio: 'pipe' }), /no proof/);
});

test('publish-launcher signs version and SHA-512; tampering is refused', async () => {
  const root = await tempDir();
  const { privateKey, publicKey: pub } = crypto.generateKeyPairSync('ed25519');
  const pem = path.join(root, 'key.pem');
  await fsp.writeFile(pem, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const raw = pub.export({ type: 'spki', format: 'der' }).subarray(12).toString('base64');
  const dist = path.join(root, 'dist');
  const out = path.join(root, 'out');
  await build(dist, Buffer.from('installer v1.2.0'));
  execFileSync(process.execPath, [TOOL, dist, out, '--key', pem]);

  const url = new URL('http://updates.test/launcher/launcher.json');
  const { data, signed } = await fetchSigned(url, { key: publicKey(raw), fetchImpl: fileFetch(out), maxBytes: 65536 });
  assert.ok(signed);
  assert.strictEqual(data.version, '1.2.0');
  assert.strictEqual(data.sha512, await sha512(path.join(out, 'Setup-1.2.0.exe')));

  // A host that swaps the installer and latest.yml cannot produce a matching signed launcher.json.
  await fsp.writeFile(path.join(out, 'Setup-1.2.0.exe'), 'malicious');
  assert.notStrictEqual(data.sha512, await sha512(path.join(out, 'Setup-1.2.0.exe')));
  const forged = JSON.stringify({ ...data, sha512: await sha512(path.join(out, 'Setup-1.2.0.exe')) }, null, 1) + '\n';
  await fsp.writeFile(path.join(out, 'launcher.json'), forged);
  await assert.rejects(fetchSigned(url, { key: publicKey(raw), fetchImpl: fileFetch(out), maxBytes: 65536 }), /signature is invalid/);
});

test('publish-launcher refuses an installer that does not match latest.yml', async () => {
  const root = await tempDir();
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = path.join(root, 'key.pem');
  await fsp.writeFile(pem, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const dist = path.join(root, 'dist');
  await build(dist, Buffer.from('installer'));
  await fsp.writeFile(path.join(dist, 'Setup-1.2.0.exe'), 'changed after the build');
  assert.throws(() => execFileSync(process.execPath, [TOOL, dist, path.join(root, 'out'), '--key', pem], { stdio: 'pipe' }));
});

test('a signature served stale by a cache is read once more past the cache, never accepted unchecked', async () => {
  const crypto = require('node:crypto');
  const { privateKey, publicKey: pub } = crypto.generateKeyPairSync('ed25519');
  const sign = text => crypto.sign(null, Buffer.from(text), privateKey).toString('base64');
  const fresh = '{"version":"2.8.2"}';
  const asked = [];
  const reply = body => ({ ok: true, status: 200, text: async () => body, body: [Buffer.from(body)] });
  // The cache gives the new file with the old signature, unless the address asks past it.
  const fetchImpl = async url => {
    asked.push(String(url));
    const past = url.searchParams.has('fresh');
    return url.pathname.endsWith('.sig') ? reply(past ? sign(fresh) : sign('{"version":"2.8.1"}')) : reply(fresh);
  };
  const { data, signed } = await fetchSigned(new URL('https://example.org/r/update.json'), { key: pub, fetchImpl, maxBytes: 65536 });
  assert.deepEqual([data.version, signed], ['2.8.2', true]);
  assert.equal(asked.length, 4);
  assert.ok(asked[2].includes('fresh=') && asked[3].includes('update.json.sig?fresh='));
  // A signature that stays wrong is still refused.
  const forged = async url => (url.pathname.endsWith('.sig') ? reply(sign('other')) : reply(fresh));
  await assert.rejects(fetchSigned(new URL('https://example.org/r/update.json'), { key: pub, fetchImpl: forged, maxBytes: 65536 }), /signature is invalid/);
});

test('an update host that fails (404, 504, timeout, no network) gives a neutral note and a silent retry, never a red error', async () => {
  const { createLauncherUpdates, hostUnavailable } = require('../src/launcher-updates.cjs');
  const { EventEmitter } = require('node:events');
  const { publicKey: pub } = crypto.generateKeyPairSync('ed25519');
  const key = pub.export({ type: 'spki', format: 'der' }).subarray(12).toString('base64');
  const failures = {
    404: async () => new Response('', { status: 404 }),
    504: async () => new Response('Gateway Time-out', { status: 504 }),
    timeout: async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); },
    network: async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }); },
  };
  for (const [name, fail] of Object.entries(failures)) {
    let calls = 0;
    const seen = [];
    const logged = [];
    const updater = Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates: async () => {} });
    const updates = createLauncherUpdates({ isPackaged: true }, {
      feedUrl: 'http://updates.test/launcher/', key, updater, retryLater: 30, log: line => logged.push(line),
      fetchImpl: async (...args) => { calls += 1; return fail(...args); },
    }, status => seen.push(status.phase), async () => {});
    const status = await updates.check();
    assert.strictEqual(status.phase, 'unavailable', name);
    assert.match(status.message, /not available right now/);
    assert.ok(status.detail, name);
    assert.ok(!seen.includes('error'), name);
    assert.strictEqual(logged.length, 1, name);
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.ok(calls >= 2, `${name}: tried again later`);
  }
  // The same for a download that fails on the host (electron-updater HttpError).
  const updater = Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates: async () => {} });
  const updates = createLauncherUpdates({ isPackaged: true }, { feedUrl: 'http://updates.test/', key, updater, retryLater: 60000, fetchImpl: failures[504] }, () => {}, async () => {});
  updater.emit('error', Object.assign(new Error('HttpError: 504 Gateway Time-out'), { statusCode: 504 }));
  assert.strictEqual(updates.status.phase, 'unavailable');
  // Real local problems stay errors.
  updater.emit('error', Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }));
  assert.strictEqual(updates.status.phase, 'error');
  assert.strictEqual(hostUnavailable(Object.assign(new Error('The release signature is invalid.'), { badSignature: true })), false);
  assert.strictEqual(hostUnavailable(new Error('The new launcher does not match its signature.')), false);
});

test('an installer refused against launcher.json is logged with what was compared (02/12: a refusal left no trace)', async () => {
  const { createLauncherUpdates } = require('../src/launcher-updates.cjs');
  const { EventEmitter } = require('node:events');
  const { publicKey: pub, privateKey } = crypto.generateKeyPairSync('ed25519');
  const key = pub.export({ type: 'spki', format: 'der' }).subarray(12).toString('base64');
  const dir = await tempDir();
  const file = path.join(dir, 'Setup-0.5.4.exe');
  await fsp.writeFile(file, 'not the signed installer');
  const body = Buffer.from(JSON.stringify({ schema: 1, version: '0.5.4', file: 'Setup-0.5.4.exe', sha512: 'A'.repeat(86) + '==', size: 1 }));
  const fetchImpl = async url => new Response(String(url).endsWith('.sig') ? crypto.sign(null, body, privateKey).toString('base64') : body);
  const logged = [];
  const updater = Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates: async () => {} });
  const updates = createLauncherUpdates({ isPackaged: true }, { feedUrl: 'http://updates.test/', key, updater, fetchImpl, retryDelay: 5, log: line => logged.push(line) }, () => {}, async () => {});
  await updates.check();
  updater.emit('update-downloaded', { version: '0.5.4', downloadedFile: file });
  for (let i = 0; i < 100 && !logged.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.strictEqual(updates.status.phase, 'error');
  assert.match(logged[0], /refused: installer 0\.5\.4 \S+, launcher\.json 0\.5\.4 A{86}==/);
});
