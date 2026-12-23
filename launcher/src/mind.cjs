'use strict';
// IA MIND+ (CoA Bots 3.4, user's request 28/11): the bots' chat written by an Ollama the player runs himself. The
// launcher only connects and configures: three keys of the CoA Mind block of playerbots.conf (contract of IA MIND,
// D:\CoA-Commun\tmp\COAMIND-DASHBOARD-CONTRAT.md), the same ones the dashboard writes, in place. Nothing here ever
// blocks a start: with Ollama off, the bots answer from their message banks.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const KEYS = { enable: 'AiPlayerbot.CoaMind.Enable', url: 'AiPlayerbot.CoaMind.Url', model: 'AiPlayerbot.CoaMind.Model', keepAlive: 'AiPlayerbot.CoaMind.KeepAliveMinutes' };
const DEFAULT_URL = 'http://127.0.0.1:11434';
// The default of the module and its .dist in 3.4 (user's blind read of 28/11, coamind-34@317fed55): gemma3n:e4b for 8
// and 12 GB, gemma3:12b for 16 GB or more, gemma3:4b for 6 GB or a weaker PC (the game shares the card).
// "name" finds "name:latest"; an empty value stops every call, so it is never written.
const DEFAULT_MODEL = 'gemma3n:e4b';
// Minutes the model stays in video memory after the last line, then Ollama frees the card for the game (1 to 60).
const DEFAULT_KEEP = 10;
// The context of the chat (module default 4096).
const DEFAULT_CTX = 4096;
const ctxOf = value => (/^\d{3,6}$/.test(String(value ?? '').trim()) && Number(value) >= 256 && Number(value) <= 131072 ? Number(value) : undefined);
const CONF = 'CoA-Bots/Core/configs/modules/playerbots.conf';
const LOG_KEY = 'AiPlayerbot.CoaMind.LogConversations';
const FRESH = 30;

// The module takes http://host[:port] only (ParseUrl, CoaMindHttp.h): no https, no user:pass@. The slashes at the end
// go. A host off this PC is allowed (an Ollama on another PC of the LAN): only said.
function checkUrl(value) {
  const text = String(value ?? '').trim().replace(/\/+$/, '');
  if (/^https:/i.test(text)) throw new Error('Use http:// (the bots module does not speak https to Ollama).');
  const match = /^http:\/\/([^/?#@\s]+)$/i.exec(text);
  if (!match) throw new Error(text.includes('@') ? 'No user name or password in the address: Ollama has none.' : 'Expected an address like http://127.0.0.1:11434.');
  const hostPort = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(match[1]);
  if (!hostPort || (hostPort[2] && (Number(hostPort[2]) < 1 || Number(hostPort[2]) > 65535))) throw new Error('Expected an address like http://127.0.0.1:11434.');
  const host = hostPort[1].toLowerCase();
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(host) || /^127\./.test(host);
  return { url: `http://${match[1]}`, host, local };
}

// GET /api/tags: only models[].name is kept.
function modelsOf(data) {
  return Array.isArray(data?.models) ? [...new Set(data.models.map(model => String(model?.name ?? '').trim()).filter(Boolean))].slice(0, 200) : [];
}
async function test(value, { fetchImpl = fetch, timeout = 4000 } = {}) {
  const { url, local } = checkUrl(value);
  const started = Date.now();
  try {
    const response = await fetchImpl(`${url}/api/tags`, { signal: AbortSignal.timeout(timeout), redirect: 'error' });
    if (!response.ok) return { ok: false, url, local, error: `Ollama answered ${response.status}.` };
    const text = await response.text();
    if (text.length > 1 << 20) return { ok: false, url, local, error: 'The answer is too long for Ollama.' };
    let data; try { data = JSON.parse(text); } catch { return { ok: false, url, local, error: 'This address answers, but not like Ollama.' }; }
    return { ok: true, url, local, models: modelsOf(data), ms: Date.now() - started };
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return { ok: false, url, local, error: timedOut ? `No answer within ${Math.round(timeout / 1000)} s: is Ollama running there?` : 'Nothing answers at this address: is Ollama running there?' };
  }
}

const confValue = (text, key) => {
  const match = new RegExp(`^[ \\t]*${key.replace(/\./g, '\\.')}[ \\t]*=[ \\t]*([^\\r\\n]*?)[ \\t]*$`, 'm').exec(text || '');
  return match ? match[1].replace(/^"(.*)"$/, '$1') : undefined;
};
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// "name" finds "name:latest", as the module does.
const sameModel = (name, model) => { const a = String(name || '').toLowerCase(), b = String(model || '').toLowerCase(); return !!b && (a === b || a === `${b}:latest` || `${a}:latest` === b); };

// The IA MIND+ page and tile (user 01/12): does Ollama answer, is the model there, is it in video memory now? GET
// /api/tags (installed) and /api/ps (loaded; unloaded after KeepAliveMinutes: normal, it loads on the first message).
async function probe(value, model, { fetchImpl = fetch, timeout = 4000 } = {}) {
  const base = await test(value, { fetchImpl, timeout });
  if (!base.ok) return base;
  let loaded = null;
  try {
    const response = await fetchImpl(`${base.url}/api/ps`, { signal: AbortSignal.timeout(timeout), redirect: 'error' });
    const text = response.ok ? await response.text() : '';
    const list = text && text.length < 1 << 20 ? JSON.parse(text)?.models : null;
    const hit = Array.isArray(list) ? list.find(entry => sameModel(entry?.name, model)) : null;
    if (hit) loaded = { name: String(hit.name), vram: Number(hit.size_vram) || 0, size: Number(hit.size) || 0, expiresAt: String(hit.expires_at || '').slice(0, 40) };
  } catch {}
  const installed = base.models.find(name => sameModel(name, model)) || '';
  return { ...base, model: String(model || ''), installed: !!installed, installedAs: installed, loaded };
}

// « Test »: one sentence to the model, its answer and the time (a cold model loads first: up to a minute or more).
const PROMPTS = {
  en: 'You are a friendly World of Warcraft player. A player whispers to you: "Hi! Want to run a dungeon with me?" Answer in one short sentence, in English.',
  fr: 'Tu es un joueur sympathique de World of Warcraft. Un joueur te chuchote : « Salut ! Tu veux faire un donjon avec moi ? » Réponds en une phrase courte, en français.',
  de: 'Du bist ein freundlicher Spieler von World of Warcraft. Ein Spieler flüstert dir zu: „Hallo! Willst du einen Dungeon mit mir machen?“ Antworte in einem kurzen Satz auf Deutsch.',
  ru: 'Ты дружелюбный игрок World of Warcraft. Игрок шепчет тебе: «Привет! Пойдёшь со мной в подземелье?» Ответь одной короткой фразой по-русски.',
  zh: '你是一个友好的魔兽世界玩家。一位玩家悄悄对你说：“你好！想和我一起下副本吗？”请用一句简短的中文回答。',
};
// The same num_ctx as the bots' chat (AiPlayerbot.CoaMind.NumCtx): another context makes Ollama load the model AGAIN,
// for this test and for the next bot's line (real test of 01/12 on the user's PC: 3.4 s of a warm model reloaded).
async function ask(value, model, keepAlive, { language = 'en', fetchImpl = fetch, timeout = 120000, numCtx = DEFAULT_CTX } = {}) {
  const { url } = checkUrl(value);
  const name = String(model || '').trim();
  if (!name) return { ok: false, error: 'No model set.' };
  const keep = keepOf(keepAlive) ?? DEFAULT_KEEP;
  const started = Date.now();
  try {
    const response = await fetchImpl(`${url}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(timeout),
      body: JSON.stringify({ model: name, prompt: PROMPTS[language] || PROMPTS.en, stream: false, keep_alive: `${keep}m`, think: false, options: { num_predict: 80, num_ctx: ctxOf(numCtx) ?? DEFAULT_CTX } }),
    });
    const text = await response.text();
    if (response.status === 404) return { ok: false, error: 'Ollama does not have this model: get it with « ollama pull » on that PC.' };
    if (!response.ok) return { ok: false, error: `Ollama answered ${response.status}.` };
    let data; try { data = JSON.parse(text); } catch { return { ok: false, error: 'This address answers, but not like Ollama.' }; }
    return { ok: true, text: String(data?.response || '').trim().slice(0, 600), ms: Date.now() - started, loadMs: Math.round((Number(data?.load_duration) || 0) / 1e6) };
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return { ok: false, error: timedOut ? 'The model did not answer within 2 minutes.' : 'Nothing answers at this address: is Ollama running there?' };
  }
}

// What the running world wrote in mind.json (contract of IA MIND, 01/12): the figures, and its log. logMode 0 nothing,
// 1 full (player, line), 2 the answers only (the default planned for 3.5); absent: a 3.4 module (log only when full).
// The filter's refusals by reason ("interdit", "repete", "length"...: counts, never texts), the biggest first, 12 at most.
function filtersOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value).filter(([key, count]) => /^[a-z_]{1,16}$/.test(key) && Number(count) > 0)
    .map(([reason, count]) => ({ reason, count: Number(count) })).sort((a, b) => b.count - a.count).slice(0, 12);
}
function liveOf(data) {
  const n = value => Number(value) || 0;
  const s = (value, max) => String(value ?? '').slice(0, max);
  const fallback = data?.fallback || {};
  const log = (Array.isArray(data?.log) ? data.log : []).slice(-50).map(entry => ({
    at: n(entry?.at), bot: s(entry?.bot, 40), ch: s(entry?.ch, 16), ms: n(entry?.ms), say: s(entry?.say, 600),
    ...(entry?.line !== undefined ? { player: s(entry?.player, 40), line: s(entry?.line, 600) } : {}),
  })).filter(entry => entry.say);
  return {
    reachable: data.reachable === true, lastError: s(data.lastError, 300), model: s(data.model, 120), answers: n(data.answers),
    url: s(data.url, 300), enable: data.enable === true, pingMs: n(data.pingMs), p50: n(data.p50), p95: n(data.p95), queued: n(data.queued),
    fallback: { timeout: n(fallback.timeout), http: n(fallback.http), filter: n(fallback.filter), queue: n(fallback.queue), filters: filtersOf(fallback.filters) },
    logMode: data.logMode === undefined ? null : n(data.logMode), log,
  };
}

// mind.json is written only while squidbot/watch.json asks for "mind" (less than 90 s old): {"at": first, an integer
// of unix seconds, "topics": [...]}, 4 KB at most. The dashboard's topics ("world", "economy"...) are kept while its
// request is fresh; a stale file is not woken up by us. .tmp beside it, renamed over it.
async function watch(root, { now = Date.now() } = {}) {
  if (!root) return false;
  const dir = path.dirname(stateFile(root, read(path.join(root, CONF)) || ''));
  try { await fsp.access(dir); } catch { return false; }
  const file = path.join(dir, 'watch.json');
  let topics = [];
  try {
    const old = JSON.parse(await fsp.readFile(file, 'utf8'));
    const at = Number(old?.at) || Math.floor((await fsp.stat(file)).mtimeMs / 1000);
    if (Math.abs(now / 1000 - at) <= 90 && Array.isArray(old?.topics)) topics = old.topics.filter(topic => typeof topic === 'string' && /^[\w-]{1,40}$/.test(topic)).slice(0, 40);
  } catch {}
  if (!topics.includes('mind')) topics.push('mind');
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ at: Math.floor(now / 1000), topics }));
  await fsp.rename(tmp, file);
  return true;
}

// Ollama of this PC, started from the page when it does not answer (its tray app, which starts its server).
function ollamaExe(env = process.env) {
  const candidates = [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama app.exe'), env.ProgramFiles && path.join(env.ProgramFiles, 'Ollama', 'ollama app.exe')].filter(Boolean);
  return candidates.find(file => fs.existsSync(file)) || '';
}

// The full log (players' lines too) or the answers only: AiPlayerbot.CoaMind.LogConversations 1 or 2.
// A 3.4 module reads the key as a boolean (2 is a bad value there): 0 instead of 2 until it knows the answers-only mode.
function logChange(full, answersOnly = true) { return [{ file: 'playerbots.conf', key: LOG_KEY, value: full ? '1' : answersOnly ? '2' : '0', kind: 'int' }]; }

// Where the module writes mind.json: <CoaDataDir>, else <LogsDir of the bots' world>/squidbot.
function stateFile(root, conf) {
  const dataDir = confValue(conf, 'AiPlayerbot.CoaDataDir');
  const core = path.join(root, 'CoA-Bots', 'Core');
  if (dataDir) return path.join(path.resolve(core, dataDir), 'mind.json');
  const logs = confValue(read(path.join(core, 'configs', 'worldserver.conf')), 'LogsDir') || 'Logs';
  return path.join(path.resolve(core, logs), 'squidbot', 'mind.json');
}

// known: the installed bots module has the CoA Mind keys (its playerbots.conf.dist), else the card says it comes with 3.4.
async function status(root, { now = Date.now() } = {}) {
  if (!root) return { known: false };
  const conf = read(path.join(root, CONF));
  const dist = read(path.join(root, `${CONF}.dist`));
  const known = [conf, dist].some(text => confValue(text, KEYS.enable) !== undefined);
  if (!known) return { known: false };
  const value = key => confValue(conf, key) ?? confValue(dist, key);
  let live = null;
  try {
    const data = JSON.parse(await fsp.readFile(stateFile(root, conf || ''), 'utf8'));
    // Older than 30 s: the world is off or the page that asks for it is closed.
    if (Number(data?.at) && now / 1000 - Number(data.at) <= FRESH) live = liveOf(data);
  } catch {}
  return { known: true, enable: value(KEYS.enable) === '1', url: value(KEYS.url) || DEFAULT_URL, model: value(KEYS.model) || DEFAULT_MODEL, keepAlive: keepOf(value(KEYS.keepAlive)) ?? DEFAULT_KEEP, numCtx: ctxOf(value('AiPlayerbot.CoaMind.NumCtx')) ?? DEFAULT_CTX, logMode: Number(value(LOG_KEY)) || 0, answersOnly: confValue(dist, LOG_KEY) === '2' || (live?.logMode ?? null) !== null, live };
}

// The three values, checked, as changes for ServerConfig.save (with add: a key the file does not have yet gets its line).
const keepOf = value => (/^\d{1,2}$/.test(String(value ?? '').trim()) && Number(value) >= 1 && Number(value) <= 60 ? Number(value) : undefined);
function changes({ enable, url, model, keepAlive }) {
  const checked = checkUrl(url || DEFAULT_URL);
  const name = String(model ?? '').trim() || DEFAULT_MODEL;
  if (/["\r\n]/.test(name) || name.length > 120) throw new Error('This model name cannot be used.');
  const keep = keepAlive === undefined || keepAlive === null || keepAlive === '' ? DEFAULT_KEEP : keepOf(keepAlive);
  if (keep === undefined) throw new Error('Free the video card after 1 to 60 minutes.');
  return [
    { file: 'playerbots.conf', key: KEYS.enable, value: enable === true ? '1' : '0', kind: 'bool' },
    { file: 'playerbots.conf', key: KEYS.url, value: checked.url, kind: 'quoted' },
    { file: 'playerbots.conf', key: KEYS.model, value: name, kind: 'quoted' },
    { file: 'playerbots.conf', key: KEYS.keepAlive, value: String(keep), kind: 'int' },
  ];
}

module.exports = { KEYS, LOG_KEY, DEFAULT_URL, DEFAULT_MODEL, DEFAULT_KEEP, checkUrl, modelsOf, test, probe, ask, liveOf, watch, ollamaExe, logChange, status, changes, stateFile, sameModel };
