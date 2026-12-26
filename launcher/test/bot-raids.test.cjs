'use strict';
// « Bot raids and dungeons » (0.6.5): the page's own code, run on a made-up settings page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const catalog = require('../src/catalog.cjs');
const code = fs.readFileSync(path.join(__dirname, '..', 'public/js/raids.js'), 'utf8');
const server = fs.readFileSync(path.join(__dirname, '..', 'public/js/server.js'), 'utf8');
const W = 'AiPlayerbot.CoaWorld.';
const of = key => catalog.settings.find(setting => setting.key === key);

function page(values = {}, { realm = '', dist = {} } = {}) {
  const calls = [];
  const settings = [...catalog.settings.filter(item => item.key.startsWith(`${W}RaidSim.`) || item.key.startsWith(`${W}DungeonSim.`) || item.key.startsWith(`${W}BgSim.`) || /RandomBot(Auto)?JoinBG|BgQueueFill/.test(item.key)), of('Ascension.CallboardCache.ReleaseStage'), of('AiPlayerbot.MaxRandomBots')]
    .map(item => ({ ...item, value: String(values[item.key] ?? ({ 'Ascension.CallboardCache.ReleaseStage': '8', 'AiPlayerbot.MaxRandomBots': '500' })[item.key] ?? item.default), ...(dist[item.key] ? { dist: dist[item.key] } : {}), ...(realm ? { origin: Object.hasOwn(values, item.key) ? 'own' : 'coa', coaValue: String(item.default) } : {}) }));
  const store = {};
  const App = { state: { conf: { settings, upcoming: [], realm: realm ? { key: realm } : null }, pending: {}, settings: {} }, actions: {}, refresh() {}, api: { saveServerSettings: async (...args) => { calls.push(JSON.parse(JSON.stringify(args))); } } };
  const context = vm.createContext({ App, PAGE_KEYS: {}, VIRTUAL_TABS: {}, document: { addEventListener() {}, querySelector: () => null }, localStorage: { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; } },
    t: (key, text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (_m, name) => vars[name]) : text), esc: String, loc: text => text?.en ?? '', icon: () => '', pendingKey: (file, key) => `${file}|${key}`, settingRow: (setting, own = {}) => `[${setting.key}]${own.control || ''}`, control: () => '<number>', upcomingRow: item => `<later ${item.key}>`, guard: run => run(), toast() {}, loadConf: async () => {}, confRealm: () => realm });
  // The helpers of server.js the page uses, as they are.
  const helpers = [/function confValue\([\s\S]*?\n\}/, /const settingOf = .*/, /const pendingOr = .*/, /function prepareValue\([\s\S]*?\n\}/].map(pattern => pattern.exec(server)[0]).join('\n');
  vm.runInContext(`${helpers}\n${code}\nthis.plan = botRaidsPlan; this.moved = botRaidsMoved; this.view = VIRTUAL_TABS['bot-raids'].view; this.shown = PAGE_KEYS['bot-raids'].shown; this.battles = botBattlesPlan; this.battlesView = VIRTUAL_TABS['bot-battlegrounds'].view;`, context);
  const pending = () => Object.fromEntries(Object.values(App.state.pending).map(item => [item.key.replace(W, ''), item.value]));
  return { App, context, calls, pending, says: () => context.plan().lines.join(' '), closed: () => [...context.plan().closed] };
}

test('the defaults, said in sentences', () => {
  const p = page();
  assert.equal(p.says(), "Every evening from 21:00, up to 10 bots of each side raid Molten Core. On Saturdays from 21:00, up to 10 bots of each side raid Zul'Gurub. All day, groups of bots run dungeons, up to mythic at level 60. A level 60 bot does 3 a day at most.");
  assert.deepEqual(p.closed(), []);
  assert.equal(p.context.moved().length, 0);
});

test('the released content closes raids and difficulties as the module does: 3 Zul\'Gurub, 4 Molten Core', () => {
  const at = stage => page({ 'Ascension.CallboardCache.ReleaseStage': stage });
  assert.doesNotMatch(at(3).says(), /Molten/); assert.match(at(3).says(), /Gurub/); assert.deepEqual(at(3).closed(), ['MoltenCore']);
  assert.match(at(4).says(), /Molten/); assert.deepEqual(at(4).closed(), []);
  assert.match(at(2).says(), /No evening raids/);
  assert.match(at(1).says(), /up to heroic/); assert.match(at(0).says(), /normal dungeons/);
});

test('no bots, raids or dungeons off', () => {
  assert.equal(page({ 'AiPlayerbot.MaxRandomBots': 0 }).says(), 'This realm has no bots: no raid and no dungeon.');
  assert.match(page({ [`${W}RaidSim.Enable`]: 0 }).says(), /^No evening raids\./);
  assert.match(page({ [`${W}RaidSim.MoltenCoreBots`]: 0, [`${W}RaidSim.ZulGurubBots`]: 0 }).says(), /^No evening raids\./);
  assert.match(page({ [`${W}DungeonSim.Enable`]: 0 }).says(), /Bots run no dungeons/);
});

test('the highest difficulty writes the two item levels and gives the player\'s own back', () => {
  const p = page({ [`${W}DungeonSim.HeroicMinItemLevel`]: 50, [`${W}DungeonSim.MythicMinItemLevel`]: 60 });
  const pick = value => p.App.actions['raids-tier']({ dataset: { value } });
  pick('1'); assert.deepEqual(p.pending(), { 'DungeonSim.MythicMinItemLevel': '0' });
  pick('0'); assert.equal(p.pending()['DungeonSim.HeroicMinItemLevel'], '0'); assert.match(p.says(), /normal dungeons/);
  pick('2'); assert.deepEqual(p.pending(), {});
  // Saved off, then on again later.
  for (const item of p.App.state.conf.settings) if (item.key.endsWith('MinItemLevel') && item.key.includes('Dungeon')) item.value = '0';
  pick('2'); assert.deepEqual(p.pending(), { 'DungeonSim.HeroicMinItemLevel': '50', 'DungeonSim.MythicMinItemLevel': '60' });
});

test('back to the defaults: the installed module\'s, prepared only; a realm drops its own values of this page', async () => {
  const p = page({ [`${W}RaidSim.Hour`]: 19 }, { dist: { [`${W}DungeonSim.MythicMinItemLevel`]: '61' } });
  await p.App.actions['raids-reset']({ dataset: { page: 'bot-raids' } });
  assert.deepEqual(p.pending(), { 'RaidSim.Hour': '21', 'DungeonSim.MythicMinItemLevel': '61' }); assert.equal(p.calls.length, 0);
  const r = page({ [`${W}RaidSim.Hour`]: 19 }, { realm: 'living' });
  await r.App.actions['raids-reset']({ dataset: { page: 'bot-raids' } });
  assert.deepEqual(r.calls, [[[{ file: 'playerbots.conf', key: `${W}RaidSim.Hour`, reset: true }], 'living']]);
});

test('a value written by hand off the bar stays a number field; the day is a button', () => {
  const p = page({ [`${W}RaidSim.MinItemLevel`]: 70 });
  const html = p.context.view();
  assert.match(html, /\[AiPlayerbot\.CoaWorld\.RaidSim\.MinItemLevel\]<number>/);
  assert.match(html, /aria-pressed="true" class="on" data-action="raids-day" data-raid="ZulGurub" data-value="5"/);
  const { conf } = p.App.state, all = conf.settings;
  // A CoA Bots with the Zul'Gurub day only: one day.
  conf.settings = all.filter(item => !/Days$/.test(item.key));
  p.App.actions['raids-day']({ dataset: { raid: 'ZulGurub', value: '2' } });
  assert.deepEqual(p.pending(), { 'RaidSim.ZulGurubWeekday': '2' }); assert.match(p.says(), /On Wednesdays/);
  p.App.state.pending = {}; conf.settings = all;
  const day = (raid, value) => p.App.actions['raids-day']({ dataset: { raid, value } });
  day('ZulGurub', '2'); assert.deepEqual(p.pending(), { 'RaidSim.ZulGurubDays': '2,5' }); assert.match(p.says(), /Wed, Sat from 21:00/);
  day('ZulGurub', '2'); day('ZulGurub', '5'); assert.deepEqual(p.pending(), { 'RaidSim.ZulGurubDays': '5' }, 'the last evening stays');
});

test('an older CoA Bots: raids greyed with their version, dungeons still there', () => {
  const p = page();
  const { conf } = p.App.state;
  conf.upcoming = conf.settings.filter(item => item.needsDist && item.since); conf.settings = conf.settings.filter(item => !item.needsDist);
  assert.ok(p.context.shown(conf));
  assert.match(p.context.view(), /<later AiPlayerbot\.CoaWorld\.RaidSim\.Hour>/);
  assert.doesNotMatch(p.says(), /raid/i);
});

test('battlegrounds: the sentences follow the module (join, real, simulated), old and new CoA Bots', () => {
  const JOIN = 'AiPlayerbot.RandomBotJoinBG', AUTO = 'AiPlayerbot.RandomBotAutoJoinBG', SIM = `${W}BgSim.`;
  const base = { [JOIN]: 1, [AUTO]: 1, [`${AUTO}WSCount`]: 1, [`${AUTO}ABCount`]: 0, [`${AUTO}AkhenCount`]: 0, [`${AUTO}EYCount`]: 0, [`${AUTO}RatedArena2v2Count`]: 1, [`${AUTO}RatedArena3v3Count`]: 0, [`${SIM}EyeOfTheStormWeight`]: 0, [`${SIM}AkhenWeight`]: 0 };
  const says = values => [...page({ ...base, ...values }).context.battles()].join(' ');
  assert.equal(says({}), 'About 20 bots in battlegrounds and 4 in arenas at any time, when enough level 60 bots are online. When you queue, bots of your level join both sides. Bots play these among themselves, and you can join: 1\u00a0×\u00a02v2 arena, 1\u00a0×\u00a0Warsong Gulch. No simulated battlegrounds.');
  assert.match(says({ [`${AUTO}EYCount`]: 2, [`${AUTO}RatedArena3v3Count`]: 3 }), /About 80 bots in battlegrounds and 22 in arenas/);
  for (const off of [{ [`${SIM}ReplaceAutoJoin`]: 1 }, { [AUTO]: 0 }, { [JOIN]: 0 }]) assert.match(says(off), /no battleground and no arena among themselves/);
  assert.match(says({ [JOIN]: 0 }), /you wait for other players/);
  assert.match(says({ [JOIN]: 0, 'DungeonClear.BgQueueFill.Enable': 1 }), /logs in extra bots/);
  assert.match(says({ [`${SIM}Enable`]: 1, [`${SIM}AlteracWeight`]: 3, [`${SIM}MatchesPerDay`]: 20, [`${SIM}MinLevel`]: 20 }), /Warsong Gulch, Arathi Basin, Alterac Valley\. Up to 2 at the same time\. At most 20 a day\. Levels 20 to 60\./);
  assert.match(says({ 'AiPlayerbot.MaxRandomBots': 0 }), /no bots/);
  const p = page({ ...base, [`${SIM}Enable`]: 1 }), type = name => p.App.actions['battle-type']({ dataset: { key: `${SIM}${name}Weight` } });
  assert.doesNotMatch(p.context.battlesView(), /not in your/i);
  type('Warsong'); type('Arathi'); assert.deepEqual(p.pending(), { 'BgSim.WarsongWeight': '0' }, 'one type stays');
  type('Akhen'); type('Warsong'); assert.deepEqual(p.pending(), { 'BgSim.AkhenWeight': '1' });
  const old = page({ ...base, [`${SIM}Enable`]: 1 }); old.App.state.conf.settings = old.App.state.conf.settings.filter(item => !item.needsDist);
  assert.match(old.context.battles().at(-1), /Warsong Gulch, Arathi Basin\. Up to 2/); assert.match(old.context.battlesView(), /Not in your CoA Bots version yet/);
});

// 26/12: the page had its own help, still at 10 to 25 minutes when the catalog said 8 to 40: one text only, the catalog's.
test('the simulated battlegrounds have one help, and it follows CoA Bots 3.7', () => {
  assert.doesNotMatch(code, /minutes later/);
  for (const lang of ['en', 'fr', 'de', 'ru', 'zh']) assert.match(of(`${W}BgSim.Enable`).help[lang], /8\D{1,5}40/);
});

test('bounds: those of the installed CoA Bots (40 and more raiders since the raid evenings), typed or slid', () => {
  const wide = page().context.view(), old = page(); old.App.state.conf.settings = old.App.state.conf.settings.filter(item => !/RaidSim\.\w+Days$/.test(item.key));
  const bar = (html, key) => Number(new RegExp(`type="range"[^>]*max="(\\d+)"[^>]*data-raid-bar="[^"]*${key}"`).exec(html)[1]);
  assert.deepEqual(['MoltenCoreBots', 'ZulGurubBots', 'GroupsPerFaction'].map(key => bar(wide, key)), [80, 40, 40]);
  assert.deepEqual(['MoltenCoreBots', 'ZulGurubBots', 'GroupsPerFaction'].map(key => bar(old.context.view(), key)), [20, 10, 10]);
  assert.match(wide, /class="num-input" type="number" min="0" max="80"/);
});

test('the catalog has the module\'s defaults and never resets them with Classic', () => {
  assert.deepEqual(catalog.refused, []);
  const expected = { 'RaidSim.Enable': '1', 'RaidSim.Hour': '21', 'RaidSim.MoltenCoreBots': '10', 'RaidSim.ZulGurubBots': '10', 'RaidSim.ZulGurubWeekday': '5', 'RaidSim.MinItemLevel': '58', 'DungeonSim.Level60RunsPerDay': '3', 'DungeonSim.Level60AwayPercent': '12', 'DungeonSim.MaxBossesPerRun': '12', 'DungeonSim.XpPct': '100', 'DungeonSim.FactionIntervalSeconds': '600', 'DungeonSim.BotCooldownMinutes': '120' };
  const classic = catalog.packs.find(pack => pack.id === 'classic').changes;
  for (const [name, value] of Object.entries(expected)) {
    const setting = of(W + name);
    assert.equal(String(setting?.default), value, name); assert.equal(setting.when, 'reload'); assert.equal(Object.hasOwn(classic, W + name), false, name);
    for (const lang of ['en', 'fr', 'de', 'ru', 'zh']) assert.ok(setting.label[lang] && setting.help[lang], `${name} ${lang}`);
  }
});

test('a value prepared by a button of a page is written like a typed one (Bot chat, gear: refused at Save up to 0.6.4)', () => {
  assert.doesNotMatch(server, /App\.state\.pending\[\w+\] = value;/);
  assert.match(server, /function prepareValue\([\s\S]*?\{ file: setting\.file, key: setting\.key, value: String\(value\), kind: setting\.kind \}/);
});
