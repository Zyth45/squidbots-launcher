'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const { ServerConfig } = require('../src/server-config.cjs');
const mind = require('../src/mind.cjs');

const FIXTURE = path.join(__dirname, 'fixtures', 'repack');
const CONF = ['CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf'];

test('checkUrl: http://host[:port] only, a host off this PC is allowed and said', () => {
  assert.deepEqual(mind.checkUrl(' http://127.0.0.1:11434/ '), { url: 'http://127.0.0.1:11434', host: '127.0.0.1', local: true });
  assert.equal(mind.checkUrl('http://localhost').local, true);
  assert.equal(mind.checkUrl('http://[::1]:11434').local, true);
  const lan = mind.checkUrl('http://192.168.1.199:11434');
  assert.equal(lan.local, false);
  assert.equal(lan.url, 'http://192.168.1.199:11434');
  assert.throws(() => mind.checkUrl('https://127.0.0.1:11434'), /http:\/\//);
  assert.throws(() => mind.checkUrl('http://user:pass@127.0.0.1:11434'), /password/);
  for (const bad of ['', '127.0.0.1:11434', 'http://127.0.0.1:11434/api', 'http://127.0.0.1:99999', 'http://a b']) assert.throws(() => mind.checkUrl(bad), /Expected an address/, bad);
});

test('test: GET /api/tags without redirects, models named, failures said', async () => {
  let asked;
  const ok = await mind.test('http://127.0.0.1:8097', { fetchImpl: async (url, options) => { asked = { url, options }; return new Response(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'qwen3:8b' }, { name: 'llama3.2' }, {}] })); } });
  assert.equal(asked.url, 'http://127.0.0.1:8097/api/tags');
  assert.equal(asked.options.redirect, 'error');
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.models, ['qwen3:8b', 'llama3.2']);
  assert.equal((await mind.test('http://127.0.0.1:8097', { fetchImpl: async () => new Response('<html>', { status: 200 }) })).error, 'This address answers, but not like Ollama.');
  assert.equal((await mind.test('http://127.0.0.1:8097', { fetchImpl: async () => new Response('', { status: 404 }) })).error, 'Ollama answered 404.');
  assert.match((await mind.test('http://127.0.0.1:8097', { fetchImpl: async () => { throw new TypeError('fetch failed'); } })).error, /Nothing answers/);
  await assert.rejects(() => mind.test('https://x'), /http:\/\//);
});

test('changes: four keys, quoted url and model, never an empty model, keep-alive 1 to 60', () => {
  const list = mind.changes({ enable: true, url: 'http://192.168.1.199:11434/', model: 'qwen3:8b', keepAlive: '25' });
  assert.deepEqual(list.map(change => [change.key, change.value, change.kind]), [
    ['AiPlayerbot.CoaMind.Enable', '1', 'bool'],
    ['AiPlayerbot.CoaMind.Url', 'http://192.168.1.199:11434', 'quoted'],
    ['AiPlayerbot.CoaMind.Model', 'qwen3:8b', 'quoted'],
    ['AiPlayerbot.CoaMind.KeepAliveMinutes', '25', 'int'],
  ]);
  const empty = mind.changes({ enable: true, url: '', model: ' ' });
  assert.equal(empty[1].value, mind.DEFAULT_URL);
  // An empty model stops every call of the module: the default of 3.4 (IA MIND, 28/11) is written instead.
  assert.equal(empty[2].value, 'gemma3n:e4b');
  assert.equal(empty[3].value, '10');
  for (const bad of ['0', '61', '2.5', 'abc']) assert.throws(() => mind.changes({ enable: false, url: '', model: '', keepAlive: bad }), /1 to 60/, bad);
  assert.throws(() => mind.changes({ enable: false, url: mind.DEFAULT_URL, model: 'a"b' }), /cannot be used/);
});

test('status and save: unknown before 3.4, keys added once then edited in place, live state of the world', async () => {
  const root = await tempDir();
  await fsp.cp(FIXTURE, root, { recursive: true });
  const file = path.join(root, ...CONF);
  assert.equal((await mind.status(root)).known, false);
  // CoA Bots 3.4: the keys are in the .dist (the player's playerbots.conf may not have them yet).
  await fsp.appendFile(`${file}.dist`, '\nAiPlayerbot.CoaMind.Enable = 0\nAiPlayerbot.CoaMind.Url = "http://127.0.0.1:11434"\nAiPlayerbot.CoaMind.Model = ""\n');
  const before = await mind.status(root);
  assert.deepEqual({ known: before.known, enable: before.enable, url: before.url, model: before.model, keepAlive: before.keepAlive }, { known: true, enable: false, url: mind.DEFAULT_URL, model: 'gemma3n:e4b', keepAlive: 10 });

  const config = new ServerConfig(path.join(root, 'CoA-Bots'));
  // The hidden master greys the L2 settings of Living world: its value comes from the .dist until the file has it.
  assert.equal((await config.overview()).masters['AiPlayerbot.CoaMind.Enable'], '0');
  const add = Object.values(mind.KEYS);
  // Without add, a key the file does not have is refused (nothing written).
  await assert.rejects(() => config.save(mind.changes({ enable: false, url: '', model: '' })), /Not found/);
  await config.save(mind.changes({ enable: true, url: 'http://192.168.1.199:11434', model: 'qwen3:8b' }), { add });
  assert.equal((await config.overview()).masters['AiPlayerbot.CoaMind.Enable'], '1');
  await config.save(mind.changes({ enable: false, url: 'http://127.0.0.1:11434', model: 'llama3.2' }), { add });
  const text = await fsp.readFile(file, 'utf8');
  for (const key of add) assert.equal(text.split(/\r?\n/).filter(line => line.startsWith(`${key} =`)).length, 1, key);
  assert.match(text, /^AiPlayerbot\.CoaMind\.Url = "http:\/\/127\.0\.0\.1:11434"$/m);
  assert.match(text, /^AiPlayerbot\.CoaMind\.Model = "llama3\.2"$/m);
  const after = await mind.status(root);
  assert.deepEqual({ enable: after.enable, url: after.url, model: after.model, live: after.live }, { enable: false, url: 'http://127.0.0.1:11434', model: 'llama3.2', live: null });

  // mind.json of the module: read while fresh (30 s), ignored when old.
  const state = mind.stateFile(root, text);
  assert.equal(state, path.join(root, 'CoA-Bots', 'Core', 'Logs', 'squidbot', 'mind.json'));
  await fsp.mkdir(path.dirname(state), { recursive: true });
  const now = Date.now();
  await fsp.writeFile(state, JSON.stringify({ at: Math.floor(now / 1000) - 5, reachable: false, lastError: 'connect refused', model: 'llama3.2', answers: 3 }));
  const seen = (await mind.status(root, { now })).live;
  assert.deepEqual({ reachable: seen.reachable, lastError: seen.lastError, model: seen.model, answers: seen.answers, logMode: seen.logMode, log: seen.log }, { reachable: false, lastError: 'connect refused', model: 'llama3.2', answers: 3, logMode: null, log: [] });
  assert.equal((await mind.status(root, { now: now + 60000 })).live, null);
});
