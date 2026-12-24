'use strict';
// The setup wizard (audit 23/12): it writes only what the player changed (B2), and a failure is told as one (B1).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', name), 'utf8');

function wizard(values, api = {}) {
  const html = {}, element = { open: true, classList: { contains: () => true }, addEventListener() {}, removeEventListener() {} };
  const context = {
    App: { state: { pending: {}, server: { bots: { installed: true }, canPurgeBots: true }, conf: { recipes: [], settings: Object.entries(values).map(([key, value]) => ({ key, value, file: 'x.conf', kind: 'int' })) } }, actions: {}, api },
    t: (key, text, vars = {}) => text.replace(/\{(\w+)\}/g, (_, k) => vars[k]), esc: String, loc: String, icon: name => `<${name}>`, toast() {}, isNew: () => false, markSeen() {},
    translateError: String, realmTitle: String, realmList: () => [], createdRealms: () => [], loadConf: async () => {}, guard: work => work(),
    dialog: { header: () => '', open() {}, close() { html.closed = true; } }, $: selector => (selector === '#dialog-body' ? html : element), $$: () => [], document: { addEventListener() {} }, REALMS_INFO: {},
  };
  context.worldRunning ??= () => false;
  vm.createContext(context);
  vm.runInContext(`${read('wizard.js')}\nObject.assign(this, { wizardStart, wizardChanges, wizardApply });`, context);
  const w = context.App.state.wizard = context.wizardStart();
  return { context, w, html, changes: () => Object.fromEntries(context.wizardChanges(w).map(item => [item.key, item.value])) };
}
const OWN = {
  'Rate.XP.Kill': '1', 'Rate.XP.Quest': '3', 'Rate.XP.Explore': '1', 'AiPlayerbot.MinRandomBots': '300', 'AiPlayerbot.MaxRandomBots': '500', 'DurabilityLoss.OnDeath': '5', 'DurabilityLoss.OnSpiritResurrect': '10',
  'CoA.UnlockAllVanity': '1', 'CoA.UnlockLocalAppearanceCatalog': '1', 'CoA.AutoCollectAppearances': '0', 'CoA.LearnOwnedCompanions': '0', 'AiPlayerbot.CoaRulesetForBots': '1', 'AiPlayerbot.CoaRulesetHighRiskPct': '20', 'AiPlayerbot.CoaRulesetWarModePct': '10',
  'AiPlayerbot.RandomBotJoinBG': '1', 'AiPlayerbot.RandomBotAutoJoinBG': '0', 'AiPlayerbot.RandomBotAutoJoinBGWSCount': '2', 'AiPlayerbot.RandomBotAutoJoinBGABCount': '1', 'AiPlayerbot.RandomBotAutoJoinBGRatedArena2v2Count': '1', 'AiPlayerbot.RandomBotAutoJoinBGRatedArena3v3Count': '1', 'AiPlayerbot.BotTextLocale': '3',
};

test('the wizard changes nothing when the player changes nothing, whatever values are in the files', () => {
  assert.deepEqual(wizard(OWN).changes(), {});
});

test('the wizard writes the settings of the choices the player made, and only those', () => {
  const one = wizard(OWN);
  one.w.xp = 2;
  assert.deepEqual(one.changes(), { 'Rate.XP.Kill': '2', 'Rate.XP.Quest': '2', 'Rate.XP.Explore': '2' });
  const bots = wizard(OWN);
  bots.w.bots = 1000;
  assert.deepEqual(bots.changes(), { 'AiPlayerbot.MinRandomBots': '1000', 'AiPlayerbot.MaxRandomBots': '1000' });
  // Battlegrounds started by the bots, arenas left to the players: the shared switch goes on, so the arena counts go to 0.
  const bg = wizard(OWN);
  bg.w.bgMode = 'auto';
  assert.deepEqual(bg.changes(), { 'AiPlayerbot.RandomBotAutoJoinBG': '1', 'AiPlayerbot.RandomBotAutoJoinBGWSCount': '1', 'AiPlayerbot.RandomBotAutoJoinBGRatedArena2v2Count': '0', 'AiPlayerbot.RandomBotAutoJoinBGRatedArena3v3Count': '0' });
  one.w.xp = 1;
  assert.deepEqual(one.changes(), {}, 'a choice put back as it was');
});

test('a failure of the wizard is told as one, and trying again does only what is left', async () => {
  const calls = [];
  let broken = true;
  const { context, w, html } = wizard(OWN, {
    saveServerSettings: async () => { calls.push('save'); },
    startService: async () => { calls.push('start'); if (broken) throw new Error('port in use'); return {}; },
  });
  w.xp = 2;
  await context.wizardApply();
  assert.equal(w.failed, true);
  assert.match(html.innerHTML, /The setup stopped before the end[\s\S]*port in use[\s\S]*data-action="wiz-retry"/);
  assert.doesNotMatch(html.innerHTML, /Your world is ready/);
  broken = false;
  await context.App.actions['wiz-retry']();
  assert.deepEqual(calls, ['save', 'start', 'start']);
  assert.match(html.innerHTML, /Your world is ready/);
  assert.doesNotMatch(html.innerHTML, /wiz-retry/);
});
