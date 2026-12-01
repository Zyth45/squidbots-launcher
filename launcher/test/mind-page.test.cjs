'use strict';
// IA MIND+ page and home tile (user 01/12): Ollama probed (installed, loaded or asleep), a test sentence, mind.json read
// with its log, squidbot/watch.json kept asking for "mind" without waking the dashboard's stale topics, the log mode.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { tempDir } = require('./helpers.cjs');
const mind = require('../src/mind.cjs');

const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

test('probe: installed (name finds name:latest), loaded with its video memory, or asleep', async () => {
  const ps = { models: [{ name: 'gemma3n:e4b', size: 5e9, size_vram: 3689257368, expires_at: '2026-12-01T10:20:00Z' }] };
  const fetchImpl = async url => url.endsWith('/api/tags') ? json({ models: [{ name: 'gemma3n:e4b' }, { name: 'llama3.2:latest' }] }) : json(ps);
  const loaded = await mind.probe('http://127.0.0.1:11434', 'gemma3n:e4b', { fetchImpl });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.installed, true);
  assert.deepEqual(loaded.loaded, { name: 'gemma3n:e4b', vram: 3689257368, size: 5e9, expiresAt: '2026-12-01T10:20:00Z' });
  const asleep = await mind.probe('http://127.0.0.1:11434', 'llama3.2', { fetchImpl });
  assert.deepEqual([asleep.installed, asleep.installedAs, asleep.loaded], [true, 'llama3.2:latest', null]);
  assert.equal((await mind.probe('http://127.0.0.1:11434', 'qwen3:8b', { fetchImpl })).installed, false);
  // /api/ps broken: still installed, just not known as loaded.
  assert.equal((await mind.probe('http://127.0.0.1:11434', 'gemma3n:e4b', { fetchImpl: async url => url.endsWith('/api/tags') ? json({ models: [{ name: 'gemma3n:e4b' }] }) : new Response('x', { status: 500 }) })).loaded, null);
  const off = await mind.probe('http://127.0.0.1:11434', 'gemma3n:e4b', { fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(off.ok, false);
  assert.match(off.error, /Nothing answers/);
});

test('ask: one POST /api/generate, not streamed, with the keep-alive, its answer and its times', async () => {
  let sent;
  const answer = await mind.ask('http://127.0.0.1:11434/', 'gemma3n:e4b', '15', { language: 'fr', fetchImpl: async (url, options) => { sent = { url, options, body: JSON.parse(options.body) }; return json({ response: ' Avec plaisir ! ', load_duration: 2500000000 }); } });
  assert.equal(sent.url, 'http://127.0.0.1:11434/api/generate');
  assert.equal(sent.options.method, 'POST');
  assert.equal(sent.options.redirect, 'error');
  assert.deepEqual([sent.body.model, sent.body.stream, sent.body.keep_alive], ['gemma3n:e4b', false, '15m']);
  // The chat's context by default (another one reloads a warm model), or the one of the conf.
  assert.deepEqual([sent.body.options.num_ctx, sent.body.think], [4096, false]);
  assert.match(sent.body.prompt, /donjon/);
  assert.deepEqual([answer.ok, answer.text, answer.loadMs], [true, 'Avec plaisir !', 2500]);
  assert.equal((await mind.ask('http://127.0.0.1:11434', 'nope', 10, { fetchImpl: async () => json({ error: 'model not found' }, 404) })).error, 'Ollama does not have this model: get it with « ollama pull » on that PC.');
  assert.equal((await mind.ask('http://127.0.0.1:11434', '', 10)).error, 'No model set.');
  await mind.ask('http://127.0.0.1:11434', 'gemma3n:e4b', 10, { numCtx: 8192, fetchImpl: async (url, options) => { sent = JSON.parse(options.body); return json({ response: 'ok' }); } });
  assert.equal(sent.options.num_ctx, 8192);
});

test('liveOf: the figures, the 50 last entries, the players\' lines only when the module gave them', () => {
  const log = Array.from({ length: 60 }, (_, i) => ({ at: 1000 + i, bot: 'Tharn', ch: 'whisper', ms: 1200, say: `answer ${i}` }));
  const live = mind.liveOf({ reachable: true, answers: 40, fallback: { timeout: 7, http: 1, filter: 2, queue: 0 }, p50: 1800, p95: 5200, logMode: 2, log });
  assert.equal(live.log.length, 50);
  assert.equal(live.log.at(-1).say, 'answer 59');
  assert.equal('line' in live.log[0], false);
  assert.deepEqual(live.fallback, { timeout: 7, http: 1, filter: 2, queue: 0, filters: [] });
  // The filter's refusals by reason, the biggest first; nothing but lower-case reasons and counts.
  const filtered = mind.liveOf({ fallback: { filter: 15, filters: { repete: 3, interdit: 12, 'Bad Key': 9, vide: 0 } } });
  assert.deepEqual(filtered.fallback.filters, [{ reason: 'interdit', count: 12 }, { reason: 'repete', count: 3 }]);
  assert.deepEqual(mind.liveOf({ fallback: { filters: ['x'] } }).fallback.filters, []);
  assert.equal(live.logMode, 2);
  const full = mind.liveOf({ logMode: 1, log: [{ at: 1, bot: 'Tharn', player: 'Zyth', line: 'hi', say: 'hello' }] });
  assert.deepEqual([full.log[0].player, full.log[0].line], ['Zyth', 'hi']);
  assert.equal(mind.liveOf({ log: [] }).logMode, null);
});

test('watch: {"at" first, "topics"} with "mind", the dashboard\'s fresh topics kept, its stale ones not woken up', async () => {
  const root = await tempDir();
  assert.equal(await mind.watch(root), false); // no squidbot folder yet: nothing written
  const dir = path.join(root, 'CoA-Bots', 'Core', 'Logs', 'squidbot');
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'watch.json');
  const now = Date.now();
  await fsp.writeFile(file, JSON.stringify({ at: Math.floor(now / 1000) - 20, topics: ['world', 'economy'] }));
  assert.equal(await mind.watch(root, { now }), true);
  const text = await fsp.readFile(file, 'utf8');
  assert.match(text, /^\{"at":\d+,"topics":/);
  assert.deepEqual(JSON.parse(text), { at: Math.floor(now / 1000), topics: ['world', 'economy', 'mind'] });
  assert.ok(text.length < 4096);
  await fsp.writeFile(file, JSON.stringify({ at: Math.floor(now / 1000) - 300, topics: ['world'] }));
  await mind.watch(root, { now });
  assert.deepEqual(JSON.parse(await fsp.readFile(file, 'utf8')).topics, ['mind']);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['watch.json']);
});

test('log mode: 1 everything, 2 the answers only, 0 on a 3.4 module (2 is not a boolean there)', () => {
  assert.equal(mind.logChange(true)[0].value, '1');
  assert.equal(mind.logChange(false)[0].value, '2');
  assert.equal(mind.logChange(false, false)[0].value, '0');
  assert.equal(mind.logChange(true, false)[0].key, 'AiPlayerbot.CoaMind.LogConversations');
});

// The renderer: the tile's three states, « asleep » grey and never red.
const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'mind.js'), 'utf8');
const pick = name => { const start = source.indexOf(`function ${name}(`); assert.ok(start >= 0, name); let depth = 0; for (let i = source.indexOf('{', start); i < source.length; i++) { if (source[i] === '{') depth++; else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1); } throw new Error(name); };
function tile(state) {
  const context = { App: { state: { server: { services: [] }, ...state } }, t: (key, fallback, vars = {}) => fallback.replace(/\{(\w+)\}/g, (_, k) => vars[k]), esc: String, icon: name => `<${name}>`, mindPoll: () => {}, mindEnable: () => state.mind?.enable === true };
  vm.createContext(context);
  vm.runInContext(`const mindWorldOn = () => false;\n${pick('mindSummary')}\n${pick('mindTile')}\nthis.html = mindTile();`, context);
  return context.html;
}
test('home tile: off, ready (loaded or asleep), problem; nothing before CoA Bots 3.4', () => {
  const mindState = { known: true, enable: true, model: 'gemma3n:e4b', url: 'http://127.0.0.1:11434' };
  assert.equal(tile({ mind: { known: false } }), '');
  assert.match(tile({ mind: { ...mindState, enable: false } }), /Not enabled · set it up/);
  const asleep = tile({ mind: mindState, mindProbe: { ok: true, installed: true, loaded: null } });
  assert.match(asleep, /mind-tile ok/);
  assert.match(asleep, /asleep, loads on the first message/);
  assert.match(tile({ mind: mindState, mindProbe: { ok: true, installed: true, loaded: { vram: 1 } } }), /in video memory/);
  assert.match(tile({ mind: mindState, mindProbe: { ok: false } }), /mind-tile warn.*Ollama does not answer/);
  assert.match(tile({ mind: mindState, mindProbe: { ok: true, installed: false } }), /model gemma3n:e4b is not installed/);
  assert.match(tile({ mind: mindState }), /Checking Ollama/);
});

test('3.4 and 3.4.1 (LogConversations a boolean): the answers-only mode is not offered, so 2 is never written', async () => {
  const root = await tempDir();
  const dir = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules');
  await fsp.mkdir(dir, { recursive: true });
  const conf = ['AiPlayerbot.CoaMind.Enable = 0', 'AiPlayerbot.CoaMind.LogConversations = 0', ''].join('\n');
  await fsp.writeFile(path.join(dir, 'playerbots.conf.dist'), conf);
  await fsp.writeFile(path.join(dir, 'playerbots.conf'), conf);
  const old = await mind.status(root);
  assert.deepEqual([old.known, old.logMode, old.answersOnly], [true, 0, false]);
  assert.equal(mind.logChange(false, old.answersOnly)[0].value, '0');
  // status only reads: the file is the same byte for byte.
  assert.equal(await fsp.readFile(path.join(dir, 'playerbots.conf'), 'utf8'), conf);
  // 3.5: its .dist says 2.
  await fsp.writeFile(path.join(dir, 'playerbots.conf.dist'), conf.replace('LogConversations = 0', 'LogConversations = 2'));
  assert.equal((await mind.status(root)).answersOnly, true);
});
