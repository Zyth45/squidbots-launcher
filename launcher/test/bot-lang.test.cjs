'use strict';
// Bots' language next to « Who can join » (user 02/12): one flag per language (English, Français, Español) writing
// AiPlayerbot.BotTextLocale 0 / 2 / 6 of the main realm; greyed before CoA Bots 3.4.2 or without the key; written only
// on a click that changes the file, and only this key. -1 (the game language, always English: the client is enUS)
// shows as English and stays -1 until a click; another value (3, 8) stays as it is, no flag chosen, named on a line.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'serverhome.js'), 'utf8');
const block = source.slice(source.indexOf('const BOT_LANG_KEY'), source.indexOf("// end of the bots' language block"));
assert.ok(block.length > 500);
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'server-settings.json'), 'utf8'));
const choices = catalog.settings.find(item => item.key === 'AiPlayerbot.BotTextLocale').choices;

function world({ version = '3.4.2', value = '0', has = true, running = false } = {}) {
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
    t: (key, fallback, vars = {}) => fallback.replace(/\{(\w+)\}/g, (_, k) => vars[k]), esc: String, icon: name => `<${name}>`, toast: (text, kind) => toasts.push(kind),
    loc: value => (value && typeof value === 'object' ? value.en : String(value)),
    confRealm: () => '', worldRunning: info => info.services.some(s => s.id === 'world' && s.state === 'running'),
  };
  vm.createContext(context);
  vm.runInContext(`${block}\nthis.botLangControl = botLangControl; this.botLangSave = botLangSave; this.botLangLoad = botLangLoad; this.botLangOld = botLangOld;`, context);
  return { context, calls, toasts, writes: () => calls.filter(c => c[0] !== 'read') };
}
const flags = html => [...html.matchAll(/<button class="flag-btn( active)?" data-action="bot-lang" data-value="(\d)"/g)].map(m => `${m[2]}${m[1] ? '*' : ''}`);

test('bots language: versions before 3.4.2 are old, 3.4.2 and later (and their test builds) are not', () => {
  const { context } = world();
  for (const v of ['3.4.1', '3.4', '3.3.9', '2.9.1', '']) assert.equal(context.botLangOld(v), true, v);
  for (const v of ['3.4.2', '3.4.2-test1', '3.4.10', '3.5', '4.0.0']) assert.equal(context.botLangOld(v), false, v);
});

test('bots language: three flags, English / Français / Español, the chosen one shown, no « game language » choice', async () => {
  const { context, calls } = world({ value: '2' });
  await context.botLangLoad();
  const html = context.botLangControl('home');
  assert.match(html, /side-card bot-lang"/);
  assert.deepEqual(flags(html), ['0', '2*', '6']);
  assert.match(html, /<svg[^>]*>.*<span>English<\/span>.*<span>Français<\/span>.*<span>Español<\/span>/);
  assert.doesNotMatch(html, /disabled|each player|Auto/);
  assert.match(html, /speak this language everywhere/);
  // Shown, read only: nothing written.
  assert.deepEqual(calls, [['read', '']]);
  const mind = context.botLangControl('mind');
  assert.match(mind, /bot-lang-panel/);
  assert.deepEqual(flags(mind), ['0', '2*', '6']);
});

test('bots language: -1 shows as English and is not written until a click', async () => {
  const w = world({ value: '-1' });
  await w.context.botLangLoad();
  const html = w.context.botLangControl('home');
  assert.deepEqual(flags(html), ['0*', '2', '6']);
  assert.doesNotMatch(html, /Set elsewhere/);
  assert.deepEqual(w.writes(), []);
  // The player clicks English: 0 is written (the choice is now theirs).
  await w.context.botLangSave('0');
  assert.equal(w.writes()[0][1][0].value, '0');
});

test('bots language: greyed with a line before CoA Bots 3.4.2 or without the key, and nothing is written', async () => {
  for (const options of [{ version: '3.4.1' }, { has: false }]) {
    const { context, writes } = world(options);
    await context.botLangLoad();
    const html = context.botLangControl('home');
    assert.match(html, /bot-lang off/);
    assert.equal((html.match(/disabled/g) || []).length, 3);
    assert.match(html, /Comes with CoA Bots 3\.4\.2/);
    assert.match(html, /English.*Français.*Español/);
    await context.botLangSave('2');
    assert.deepEqual(writes(), [], JSON.stringify(options));
  }
});

test('bots language: a value set elsewhere (3, 8) stays untouched, no flag chosen, named on a line', async () => {
  for (const [value, name] of [['3', 'German'], ['8', 'Russian']]) {
    const { context, writes } = world({ value });
    await context.botLangLoad();
    const html = context.botLangControl('home');
    assert.deepEqual(flags(html), ['0', '2', '6']);
    assert.match(html, new RegExp(`Set elsewhere: ${name}\\. Kept as it is`));
    assert.doesNotMatch(html, /disabled/);
    assert.deepEqual(writes(), [], value);
  }
  const { context, writes } = world({ value: '2' });
  await context.botLangLoad();
  await context.botLangSave('2');
  for (const odd of ['-1', '3', '5; drop', '']) await context.botLangSave(odd);
  assert.deepEqual(writes(), []);
});

test('bots language: a click writes this key only, in the main realm, then .reload config while the world runs', async () => {
  const stopped = world();
  await stopped.context.botLangLoad();
  await stopped.context.botLangSave('2');
  assert.deepEqual(JSON.parse(JSON.stringify(stopped.writes())), [['save', [{ file: 'playerbots.conf', key: 'AiPlayerbot.BotTextLocale', value: '2', kind: 'choice' }], '']]);
  assert.deepEqual(flags(stopped.context.botLangControl('home')), ['0', '2*', '6']);

  const running = world({ running: true, value: '0' });
  await running.context.botLangLoad();
  await running.context.botLangSave('6');
  assert.deepEqual(running.writes().map(c => c[0]), ['save', 'console']);
  assert.deepEqual(running.writes()[1], ['console', 'reload config', '']);
  assert.deepEqual(running.toasts, ['success']);
});
