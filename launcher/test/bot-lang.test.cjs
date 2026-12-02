'use strict';
// Bots' language next to « Who can join » (user 02/12): AiPlayerbot.BotTextLocale of the main realm, greyed before
// CoA Bots 3.4.2 or without the key, written only when the player changes it, and only this key.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'serverhome.js'), 'utf8');
const block = source.slice(source.indexOf('const BOT_LANG_KEY'), source.indexOf("document.addEventListener('change', event => {\n  const select = event.target.closest?.('[data-bot-lang]')"));
assert.ok(block.length > 500);
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'server-settings.json'), 'utf8'));
const choices = catalog.settings.find(item => item.key === 'AiPlayerbot.BotTextLocale').choices;

function world({ version = '3.4.2', value = '-1', has = true, running = false } = {}) {
  const calls = [];
  const toasts = [];
  const context = {
    App: {
      state: { tab: 'home', server: { path: 'D:/srv', bots: { installed: true, version }, services: [{ id: 'world', state: running ? 'running' : 'stopped' }] } },
      render() {},
      api: {
        serverSettings: async realm => { calls.push(['read', realm]); return { settings: has ? [{ file: 'playerbots.conf', key: 'AiPlayerbot.BotTextLocale', kind: 'choice', value, choices }] : [] }; },
        saveServerSettings: async (changes, realm) => { calls.push(['save', changes, realm]); return { written: ['playerbots.conf'] }; },
        consoleRun: async (command, realm) => { calls.push(['console', command, realm]); return ''; },
      },
    },
    t: (key, fallback) => fallback, esc: String, icon: name => `<${name}>`, toast: (text, kind) => toasts.push(kind),
    loc: value => (value && typeof value === 'object' ? value.en : String(value)),
    confRealm: () => '', worldRunning: info => info.services.some(s => s.id === 'world' && s.state === 'running'),
  };
  vm.createContext(context);
  vm.runInContext(`${block}\nthis.botLangControl = botLangControl; this.botLangSave = botLangSave; this.botLangLoad = botLangLoad; this.botLangOld = botLangOld;`, context);
  return { context, calls, toasts };
}

test('bots language: versions before 3.4.2 are old, 3.4.2 and later (and their test builds) are not', () => {
  const { context } = world();
  for (const v of ['3.4.1', '3.4', '3.3.9', '2.9.1', '']) assert.equal(context.botLangOld(v), true, v);
  for (const v of ['3.4.2', '3.4.2-test1', '3.4.10', '3.5', '4.0.0']) assert.equal(context.botLangOld(v), false, v);
});

test('bots language: the card next to « Who can join », English / French / Spanish and the game language', async () => {
  const { context, calls } = world();
  await context.botLangLoad();
  const html = context.botLangControl('home');
  assert.match(html, /side-card bot-lang"/);
  assert.match(html, /data-bot-lang/);
  assert.doesNotMatch(html, /disabled/);
  assert.deepEqual([...html.matchAll(/<option value="([^"]+)"/g)].map(m => m[1]), ['-1', '0', '2', '6']);
  assert.match(html, /<option value="-1" selected>The language of each player's game/);
  assert.match(html, /English.*French.*Spanish/);
  // Shown, read only: nothing written.
  assert.deepEqual(calls, [['read', '']]);
  assert.match(context.botLangControl('mind'), /bot-lang-panel/);
});

test('bots language: greyed with a line before CoA Bots 3.4.2 or without the key, and nothing is written', async () => {
  for (const options of [{ version: '3.4.1' }, { has: false }]) {
    const { context, calls } = world(options);
    await context.botLangLoad();
    const html = context.botLangControl('home');
    assert.match(html, /bot-lang off/);
    assert.match(html, /disabled/);
    assert.match(html, /Comes with CoA Bots 3\.4\.2/);
    // The names show even without the key (02/12 capture: it gave -1, 0, 2, 6).
    assert.match(html, /<option value="-1"[^>]*>The language of each player's game<\/option><option value="0"[^>]*>English<\/option><option value="2"[^>]*>(French|Français)<\/option><option value="6"[^>]*>(Spanish|Español)</);
    await context.botLangSave('2');
    assert.deepEqual(calls.filter(c => c[0] !== 'read'), [], JSON.stringify(options));
  }
});

test('bots language: a value set elsewhere (3, 8) stays shown and untouched; the same value writes nothing', async () => {
  for (const [value, name] of [['3', 'German'], ['8', 'Russian']]) {
    const { context, calls } = world({ value });
    await context.botLangLoad();
    const html = context.botLangControl('home');
    assert.match(html, new RegExp(`<option value="${value}" selected>${name}`));
    assert.doesNotMatch(html, /disabled/);
    await context.botLangSave(value);
    assert.deepEqual(calls.filter(c => c[0] !== 'read'), [], value);
  }
  const { context, calls } = world({ value: '3' });
  await context.botLangLoad();
  await context.botLangSave('5; drop');
  assert.deepEqual(calls.filter(c => c[0] !== 'read'), []);
});

test('bots language: a change writes this key only, in the main realm, then .reload config while the world runs', async () => {
  const stopped = world();
  await stopped.context.botLangLoad();
  await stopped.context.botLangSave('2');
  assert.deepEqual(JSON.parse(JSON.stringify(stopped.calls.slice(1))), [['save', [{ file: 'playerbots.conf', key: 'AiPlayerbot.BotTextLocale', value: '2', kind: 'choice' }], '']]);
  assert.match(stopped.context.botLangControl('home'), /<option value="2" selected>/);

  const running = world({ running: true, value: '0' });
  await running.context.botLangLoad();
  await running.context.botLangSave('6');
  assert.deepEqual(running.calls.slice(1).map(c => c[0]), ['save', 'console']);
  assert.deepEqual(running.calls[2], ['console', 'reload config', '']);
  assert.deepEqual(running.toasts, ['success']);
});
