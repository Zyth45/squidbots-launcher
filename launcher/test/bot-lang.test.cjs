'use strict';
// Bots' language next to « Who can join » (user 02/12): one button (the flag and name of the language in use) opening a
// small list of its own, made from one table (BOT_LANGS: English 0, Français 2, Español 6). Writes
// AiPlayerbot.BotTextLocale of the main realm, only on a pick that changes the file, and only this key; greyed before
// CoA Bots 3.4.2 or without the key. -1 (the game language, always English: the client is enUS) shows as English and
// stays -1 until a pick; another value (3, 8) stays as it is, nothing ticked, named on a line.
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

function world({ version = '3.4.2', value = '0', has = true, running = false, open = '' } = {}) {
  const calls = [];
  const toasts = [];
  const context = {
    App: {
      state: { tab: 'home', botLangOpen: open, server: { path: 'D:/srv', bots: { installed: true, version }, services: [{ id: 'world', state: running ? 'running' : 'stopped' }] } },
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
  vm.runInContext(`${block}\nthis.botLangControl = botLangControl; this.botLangSave = botLangSave; this.botLangLoad = botLangLoad; this.botLangOld = botLangOld; this.BOT_LANGS = BOT_LANGS;`, context);
  return { context, calls, toasts, writes: () => calls.filter(c => c[0] !== 'read') };
}
// The name on the button, and the list when open: value, with * for the ticked one.
const face = html => /<button class="lang-pick"[^>]*>(?:<svg[\s\S]*?<\/svg>|<globe>)<span>([^<]*)<\/span><chevron><\/button>/.exec(html)?.[1];
const menu = html => [...html.matchAll(/<button class="lang-option( active)?" role="option" aria-selected="(true|false)" data-action="bot-lang" data-value="(\d)">/g)].map(m => `${m[3]}${m[1] ? '*' : ''}`);

test('bots language: versions before 3.4.2 are old, 3.4.2 and later (and their test builds) are not', () => {
  const { context } = world();
  for (const v of ['3.4.1', '3.4', '3.3.9', '2.9.1', '']) assert.equal(context.botLangOld(v), true, v);
  for (const v of ['3.4.2', '3.4.2-test1', '3.4.10', '3.5', '4.0.0']) assert.equal(context.botLangOld(v), false, v);
});

test('bots language: the home page is not redrawn without end (0.5.5: no click got through)', async () => {
  for (const options of [{}, { version: '3.4.1', has: false }]) {
    const { context } = world(options);
    let draws = 0;
    // As App.render does: drawing the page mounts it, and the home page's mount reads the language again.
    context.App.render = () => { if (++draws < 50) context.botLangLoad(); };
    context.App.render();
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(draws, 2, 'the first drawing, then one when the language is known');
  }
});

test('bots language: one button with the language in use; its list (English, Français, Español) only when open', async () => {
  const closed = world({ value: '2' });
  await closed.context.botLangLoad();
  const html = closed.context.botLangControl('home');
  assert.match(html, /side-card bot-lang"/);
  assert.equal(face(html), 'Français');
  assert.match(html, /aria-expanded="false"/);
  assert.deepEqual(menu(html), []);
  assert.match(html, /<small title="The bots speak this language everywhere[^"]*">The language bots speak by default<\/small>/);
  assert.doesNotMatch(html, /disabled|each player|Auto/);
  assert.deepEqual(closed.calls, [['read', '']]);

  const open = world({ value: '2', open: 'home' });
  await open.context.botLangLoad();
  const list = open.context.botLangControl('home');
  assert.match(list, /aria-expanded="true"/);
  assert.deepEqual(menu(list), ['0', '2*', '6']);
  assert.match(list, /<span>English<\/span>.*<span>Français<\/span><check>.*<span>Español<\/span>/);
  // Open on the home card only: the IA MIND+ panel has its own, closed.
  assert.deepEqual(menu(open.context.botLangControl('mind')), []);
  assert.equal(face(open.context.botLangControl('mind')), 'Français');
  assert.deepEqual(open.writes(), []);
});

test('bots language: one more line in the table is one more language in the list, nothing else to change', async () => {
  const w = world({ value: '8', open: 'home' });
  w.context.BOT_LANGS.push({ code: 'ru', value: '8', name: 'Русский', flag: '<svg viewBox="0 0 3 2"></svg>' });
  await w.context.botLangLoad();
  const html = w.context.botLangControl('home');
  assert.deepEqual(menu(html), ['0', '2', '6', '8*']);
  assert.equal(face(html), 'Русский');
  assert.doesNotMatch(html, /Set elsewhere/);
});

test('bots language: -1 shows as English and is not written until a pick', async () => {
  const w = world({ value: '-1', open: 'home' });
  await w.context.botLangLoad();
  const html = w.context.botLangControl('home');
  assert.equal(face(html), 'English');
  assert.deepEqual(menu(html), ['0*', '2', '6']);
  assert.doesNotMatch(html, /Set elsewhere/);
  assert.deepEqual(w.writes(), []);
  // English picked: 0 is written (the choice is now theirs).
  await w.context.botLangSave('0');
  assert.equal(w.writes()[0][1][0].value, '0');
});

test('bots language: greyed with a line before CoA Bots 3.4.2 or without the key, never opened, nothing written', async () => {
  for (const options of [{ version: '3.4.1' }, { has: false }]) {
    const { context, writes } = world({ ...options, open: 'home' });
    await context.botLangLoad();
    const html = context.botLangControl('home');
    assert.match(html, /bot-lang off/);
    assert.match(html, /<button class="lang-pick"[^>]*disabled/);
    assert.deepEqual(menu(html), []);
    assert.match(html, /Comes with CoA Bots 3\.4\.2/);
    assert.equal(face(html), 'English');
    await context.botLangSave('2');
    assert.deepEqual(writes(), [], JSON.stringify(options));
  }
});

test('bots language: a value set elsewhere (3, 8) stays untouched, nothing ticked, named on a line', async () => {
  for (const [value, name] of [['3', 'German'], ['8', 'Russian']]) {
    const { context, writes } = world({ value, open: 'home' });
    await context.botLangLoad();
    const html = context.botLangControl('home');
    assert.equal(face(html), name);
    assert.deepEqual(menu(html), ['0', '2', '6']);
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

test('bots language: a pick writes this key only, in the main realm, then .reload config while the world runs', async () => {
  const stopped = world();
  await stopped.context.botLangLoad();
  await stopped.context.botLangSave('2');
  assert.deepEqual(JSON.parse(JSON.stringify(stopped.writes())), [['save', [{ file: 'playerbots.conf', key: 'AiPlayerbot.BotTextLocale', value: '2', kind: 'choice' }], '']]);
  assert.equal(face(stopped.context.botLangControl('home')), 'Français');

  const running = world({ running: true, value: '0' });
  await running.context.botLangLoad();
  await running.context.botLangSave('6');
  assert.deepEqual(running.writes().map(c => c[0]), ['save', 'console']);
  assert.deepEqual(running.writes()[1], ['console', 'reload config', '']);
  assert.deepEqual(running.toasts, ['success']);
});
