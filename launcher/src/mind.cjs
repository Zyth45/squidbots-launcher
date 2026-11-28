'use strict';
// IA MIND+ (CoA Bots 3.4, user's request 28/11): the bots' chat written by an Ollama the player runs himself. The
// launcher only connects and configures: three keys of the CoA Mind block of playerbots.conf (contract of IA MIND,
// D:\CoA-Commun\tmp\COAMIND-DASHBOARD-CONTRAT.md), the same ones the dashboard writes, in place. Nothing here ever
// blocks a start: with Ollama off, the bots answer from their message banks.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const KEYS = { enable: 'AiPlayerbot.CoaMind.Enable', url: 'AiPlayerbot.CoaMind.Url', model: 'AiPlayerbot.CoaMind.Model' };
const DEFAULT_URL = 'http://127.0.0.1:11434';
// The default of the module and its .dist in 3.4 (user's decision of 28/11: most players have an 8 GB card, shared
// with the game; gemma3:12b for 12 GB, mistral-small for 16 GB or more).
// "name" finds "name:latest"; an empty value stops every call, so it is never written.
const DEFAULT_MODEL = 'gemma3:4b';
const CONF = 'CoA-Bots/Core/configs/modules/playerbots.conf';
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
    if (Number(data?.at) && now / 1000 - Number(data.at) <= FRESH) live = { reachable: data.reachable === true, lastError: String(data.lastError || '').slice(0, 300), model: String(data.model || ''), answers: Number(data.answers) || 0 };
  } catch {}
  return { known: true, enable: value(KEYS.enable) === '1', url: value(KEYS.url) || DEFAULT_URL, model: value(KEYS.model) || DEFAULT_MODEL, live };
}

// The three values, checked, as changes for ServerConfig.save (with add: a key the file does not have yet gets its line).
function changes({ enable, url, model }) {
  const checked = checkUrl(url || DEFAULT_URL);
  const name = String(model ?? '').trim() || DEFAULT_MODEL;
  if (/["\r\n]/.test(name) || name.length > 120) throw new Error('This model name cannot be used.');
  return [
    { file: 'playerbots.conf', key: KEYS.enable, value: enable === true ? '1' : '0', kind: 'bool' },
    { file: 'playerbots.conf', key: KEYS.url, value: checked.url, kind: 'quoted' },
    { file: 'playerbots.conf', key: KEYS.model, value: name, kind: 'quoted' },
  ];
}

module.exports = { KEYS, DEFAULT_URL, DEFAULT_MODEL, checkUrl, modelsOf, test, status, changes, stateFile };
