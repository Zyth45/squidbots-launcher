'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const CATALOG = require('../src/catalog.cjs');
const { ServerConfig } = require('../src/server-config.cjs');

const FIXTURE = path.join(__dirname, 'fixtures', 'repack');
const GROUPS = [{ id: 'lw-test', icon: 'globe', label: 'Test group' }];

test('the living world manifest shipped with the launcher is valid and makes its own section', () => {
  assert.deepEqual(CATALOG.refused, []);
  // Classic: every shown option back to its default; Living server: announced, not preparable yet.
  const classic = CATALOG.packs.find(pack => pack.id === 'classic');
  assert.deepEqual(classic.changes, Object.fromEntries(CATALOG.settings.filter(setting => setting.living && !setting.notClassic).map(setting => [setting.key, setting.default])));
  // The bags of the bots: in the Living pack (kept), never reset by Classic.
  assert.ok(!Object.hasOwn(classic.changes, 'AiPlayerbot.RefreshClearsInventory'));
  assert.equal(CATALOG.packs.find(pack => pack.id === 'living').changes['AiPlayerbot.RefreshClearsInventory'], '0');
  // Living server (user's decision, 08/11): every shown switch of the manifest on, bags kept, no surname, Need on upgrades.
  const livingPack = CATALOG.packs.find(pack => pack.id === 'living');
  assert.equal(livingPack.soon, undefined);
  // Need on epics only stays off (user's decision, 09/11: "a blue really better, Need possible"): Need on a real upgrade instead.
  // The performance switches are technical, not game features: left out until the A/B bench (Pilote, 09/11). Pursuit stop and
  // Telegraph made the dungeon runs worse on the bench (Pilote, 09/11): the pack turns on only the combat options benched. Off-tank out too (two bot tanks fight over a monster). Real
  // battlegrounds of bots kept, no simulated ones (user, 09/11: "BGs are comfort and keep the world alive without players").
  const switches = CATALOG.settings.filter(setting => setting.living && setting.kind === 'bool' && !['lw-performance', 'lw-diagnostics'].includes(setting.group) && !['AiPlayerbot.CoaCombat.CallOfTheGrave.Enable', 'AiPlayerbot.CoaReachPathGuard.Enable', 'AiPlayerbot.CoaCombat.MoltenCore.GeddonBomb.Enable', 'AiPlayerbot.CoaCombat.ZulGurub.HakkarSons.Enable', 'AiPlayerbot.CoaCombat.AreaSpellsHoldIdle.Enable', 'AiPlayerbot.CoaCombat.SelfAreaSpells.Enable', 'AiPlayerbot.CoaWorld.ServerFirst.Enable', 'AiPlayerbot.CoaEconomy.BotItemRecovery', 'AiPlayerbot.CoaCombat.LootNeedEpicOnly', 'AiPlayerbot.CoaCombat.PursuitStop.Enable', 'AiPlayerbot.CoaCombat.Telegraph.Enable', 'AiPlayerbot.CoaCombat.OffTank.Enable', 'AiPlayerbot.CoaCombat.CounterHold.Enable', 'AiPlayerbot.CoaCombat.QuietWay.Enable', 'AiPlayerbot.CoaCombat.FightCues.Enable', 'AiPlayerbot.CoaCombat.KillFirst.Enable', 'AiPlayerbot.CoaCombat.BossPools.Enable', 'AiPlayerbot.CoaCombat.KillOrder.Enable', 'AiPlayerbot.CoaCombat.BuruEggs.Enable', 'AiPlayerbot.CoaCombat.Basalthane.Enable', 'AiPlayerbot.CoaCombat.Greench.Enable', 'AiPlayerbot.CoaCombat.WorldBossShrines.Enable', 'AiPlayerbot.CoaCombat.Manastorm.Enable', 'AiPlayerbot.CoaCombat.PvpReaction.Enable', 'AiPlayerbot.CoaWorld.BgSim.Enable', 'AiPlayerbot.CoaWorld.BgSim.ReplaceAutoJoin', 'AiPlayerbot.CoaEconomy.LaunchCurve.Enable', 'AiPlayerbot.CoaWorld.CapitalRaid.Auto', 'AiPlayerbot.CoaWorld.Invasions.Auto', 'AiPlayerbot.CoaFreshStart.Enable', 'AiPlayerbot.CoaLive.LegacyChat', 'AiPlayerbot.CoaWorld.ResourceRush.Auto', 'AiPlayerbot.CoaLive.Sessions.Enable', 'AiPlayerbot.CoaWorld.Guilds.AnswerAsk', 'AiPlayerbot.CoaLive.FarMaps.Allow', 'AiPlayerbot.CoaEconomy.Professions.KeepOnHigherCap', 'AiPlayerbot.CoaLive.NecromancerMinionsNeedPlayer', 'AiPlayerbot.CoaSummonRecheck'].includes(setting.key));
  // NecromancerMinionsNeedPlayer (3.5.2) spares the server, as the performance switches: the pack leaves it to the player. CoaSummonRecheck (3.5.2) is a fix, on by itself.
  // CallOfTheGrave and CoaReachPathGuard (3.7): shipped off again, the pack writes 0. GeddonBomb and HakkarSons (3.7): not seen in game yet, as the module ships them.
  // CounterHold, Manastorm and PvpReaction (3.7): shipped off by the module; the pack leaves them, as OffTank.
  // QuietWay to WorldBossShrines (3.7): off until the bench of Dungeon Clear; those it turns on leave this list and join the pack.
  // BotItemRecovery (3.7) on fills the database with the random bots' sold items: the pack leaves it off.
  // Far maps (3.3.1, SquidBot 25/11): a switch the user turns on himself, off by default like before; the pack does not open Outland and Northrend.
  // The diagnostics (3.2: .squidbots why, the BotLoot.log lines) are tools for a bench, not game features: never in the pack.
  assert.ok(!Object.keys(livingPack.changes).some(key => CATALOG.settings.find(setting => setting.key === key)?.group === 'lw-diagnostics'));
  // Only the performance switches the bench validated (user's decision, 10/11): slower idle checks, upkeep spread.
  assert.deepEqual(Object.keys(livingPack.changes).filter(key => CATALOG.settings.find(setting => setting.key === key)?.group === 'lw-performance').sort(), ['AiPlayerbot.CoaLive.MaintenanceSpread', 'AiPlayerbot.CoaWorld.SlowIdleTriggers']);
  assert.deepEqual(switches.filter(setting => livingPack.changes[setting.key] !== '1').map(setting => setting.key), []);
  assert.deepEqual([livingPack.changes['AiPlayerbot.CoaBotSurname'], livingPack.changes['AiPlayerbot.RefreshClearsInventory'], livingPack.changes['AiPlayerbot.LootNeedRollLevel']], ['0', '0', '2']);
  assert.deepEqual([livingPack.changes['AiPlayerbot.CoaCombat.LootNeedEpicOnly'], livingPack.changes['AiPlayerbot.CoaCombat.LootNeedMinUpgradePct']], ['0', '10']);
  assert.ok(!Object.keys(livingPack.changes).some(key => CATALOG.hidden.includes(key)));
  // The density needs the bots' online rotation, a key of the main catalog: the pack turns it on, Classic never.
  assert.equal(livingPack.changes['AiPlayerbot.EnablePeriodicOnlineOffline'], '0');
  assert.ok(!Object.hasOwn(CATALOG.packs.find(pack => pack.id === 'classic').changes, 'AiPlayerbot.EnablePeriodicOnlineOffline'));
  // The data files of the dashboard are driven by the dashboard: hidden.
  for (const key of ['AiPlayerbot.CoaWorld.Events.Enable', 'AiPlayerbot.CoaEconomy.DataFile.Enable', 'AiPlayerbot.CoaLive.DataFile.Enable']) assert.ok(CATALOG.hidden.includes(key), key);
  assert.ok(CATALOG.build(require('../src/data/server-settings.json'), { groups: GROUPS, options: [{ key: 'Living.A', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 0, label: 'x' }], packs: [{ id: 'classic', title: 'x', changes: { 'Living.A': 1 } }] }).refused.some(line => line.startsWith('pack classic:')));
  // SquidBots-AH (mod-ah-bot-plus out of the 3.0 core): shown with its options, in the Living pack; the launch curve
  // is for a new realm only (like Server first), so the pack leaves it.
  for (const part of ['AHBot', 'Filter', 'Buyer', 'Market', 'Rarity']) {
    const key = `AiPlayerbot.CoaEconomy.${part}.Enable`;
    assert.ok(!CATALOG.hidden.includes(key) && CATALOG.settings.some(setting => setting.key === key), key);
    assert.equal(livingPack.changes[key], '1', key);
  }
  assert.ok(!Object.hasOwn(livingPack.changes, 'AiPlayerbot.CoaEconomy.LaunchCurve.Enable'));
  // Bots selling and buying by themselves are not an AH bot: shown, in the Living pack, out of Classic.
  for (const key of ['AiPlayerbot.CoaEconomy.RpgSell.Enable', 'AiPlayerbot.CoaEconomy.BotAuctions.Enable']) {
    assert.ok(!CATALOG.hidden.includes(key) && CATALOG.settings.some(setting => setting.key === key), key);
    assert.equal(CATALOG.packs.find(pack => pack.id === 'living').changes[key], '1');
    assert.ok(!Object.hasOwn(CATALOG.packs.find(pack => pack.id === 'classic').changes, key));
  }
  assert.ok(!CATALOG.hidden.includes('AiPlayerbot.CoaEconomy.LaunchCurve.Enable') && !CATALOG.hidden.includes('AiPlayerbot.CoaEconomy.Rarity.Enable'));
  // Shown one day: the hidden options must then be valid too (their rules included).
  const manifest = require('../src/data/living-world.json');
  const shown = CATALOG.build(require('../src/data/server-settings.json'), { ...manifest, options: manifest.options.map(({ hidden, ...option }) => option) });
  assert.deepEqual([shown.refused, shown.hidden], [[], []]);
  assert.deepEqual(shown.settings.find(setting => setting.key === 'AiPlayerbot.CoaEconomy.Filter.Enable').offWhen, { key: 'AiPlayerbot.CoaEconomy.AHBot.Enable', values: ['0'] });
  assert.deepEqual(CATALOG.settings.find(setting => setting.key === 'AiPlayerbot.CoaEconomy.Filter.Enable').offWhen, { key: 'AiPlayerbot.CoaEconomy.AHBot.Enable', values: ['0'] });
  const living = CATALOG.settings.filter(setting => setting.living);
  assert.ok(living.length >= 1);
  assert.ok(living.every(setting => setting.default !== undefined && setting.label.en));
  // Every switch of the shipped manifest is off by default, unless named in onByDefault.
  const allowed = require('../src/data/living-world.json').onByDefault || [];
  for (const key of allowed) {
    const setting = living.find(item => item.key === key);
    const master = setting && CATALOG.settings.find(item => item.key === setting.offWhen?.key);
    assert.ok(master && master.default === '0' && setting.offWhen.values.includes('0') && !setting.hideOff, `${key}: idleWhen on a master off by default`);
  }
  // onInCore: on in the core's own code, shown on with no master (Molten Core, 3.0).
  const inCore = require('../src/data/living-world.json').onInCore || [];
  assert.ok(inCore.includes('AiPlayerbot.CoaCombat.MoltenCore.Enable'));
  const shipped = require('../src/data/living-world.json').options;
  for (const key of inCore) assert.equal(String(shipped.find(item => item.key === key)?.default), '1', key);
  assert.deepEqual(living.filter(setting => /(^|.)Enabled?$/i.test(setting.key) && setting.default !== '0' && !allowed.includes(setting.key) && !inCore.includes(setting.key)).map(setting => setting.key), []);
  const section = CATALOG.sections.find(item => item.id === 'living');
  // Every tab of the manifest is in one section: Living world, or Bots for Group combat (after Dungeon Clear).
  const bots = CATALOG.sections.find(item => item.id === 'bots');
  assert.ok(section && living.every(setting => section.groups.includes(setting.group) !== bots.groups.includes(setting.group)));
  assert.equal(bots.groups[bots.groups.indexOf('dungeonclear') + 1], 'lw-combat');
  assert.ok(!section.groups.includes('lw-combat'));
  // A group with an unknown section is left out, and its options with it.
  const odd = CATALOG.build(require('../src/data/server-settings.json'), { groups: [{ id: 'lw-odd', label: 'Odd', section: 'tools' }, { id: 'lw-b', label: 'B', section: 'bots' }], options: [{ key: 'Living.Odd', file: 'mod_living.conf', group: 'lw-odd', type: 'bool', default: 0, label: 'x' }, { key: 'Living.B', file: 'mod_living.conf', group: 'lw-b', type: 'bool', default: 0, label: 'x' }] });
  assert.deepEqual([odd.groups.some(group => group.id === 'lw-odd'), odd.refused], [false, ['Living.Odd: group lw-odd']]);
  assert.ok(odd.sections.find(item => item.id === 'bots').groups.includes('lw-b'));
  assert.ok(!odd.sections.some(item => item.id === 'living'));
});

// 3.7: AreaSpellsHoldIdle works through CoaAoeNoIdlePull, which the settings do not show: hidden, it still greys it.
test('the area spells held near idle enemies are greyed while the guard they need is off', () => {
  assert.deepEqual(CATALOG.settings.find(setting => setting.key === 'AiPlayerbot.CoaCombat.AreaSpellsHoldIdle.Enable').offWhen, { key: 'AiPlayerbot.CoaAoeNoIdlePull', values: ['0'] });
  assert.ok(CATALOG.hidden.includes('AiPlayerbot.CoaAoeNoIdlePull'));
});

test('a manifest option is turned into a setting; a malformed one is refused, never guessed', () => {
  const built = CATALOG.build(require('../src/data/server-settings.json'), {
    groups: GROUPS,
    onByDefault: ['Living.City.Enable', 'Living.City.Market.Enable', 'Living.City.Bells.Enable', 'Living.City.Lamps.Enable'],
    options: [
      { key: 'Living.Invasions.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 0, label: 'Invasions', help: 'Off by default.' },
      { key: 'Living.Invasions.Rate', file: 'mod_living.conf', group: 'lw-test', type: 'int', default: 5, min: 1, max: 60, when: 'reload', label: { en: 'Rate', fr: 'Fréquence' } },
      { key: 'Living.NoDefault', file: 'mod_living.conf', group: 'lw-test', type: 'int', label: 'x' },
      { key: 'Living.OutOfBounds', file: 'mod_living.conf', group: 'lw-test', type: 'int', default: 99, max: 10, label: 'x' },
      { key: 'Living.NoGroup', file: 'mod_living.conf', group: 'nope', type: 'bool', default: 0, label: 'x' },
      { key: 'Living.BadType', file: 'mod_living.conf', group: 'lw-test', type: 'list', default: 0, label: 'x' },
      { key: 'Living.BadChoice', file: 'mod_living.conf', group: 'lw-test', type: 'choice', default: 3, choices: [{ value: 1, label: 'One' }], label: 'x' },
      { key: 'AiPlayerbot.RandomBotTalk', file: 'playerbots.conf', group: 'lw-test', type: 'bool', default: 0, label: 'Taken' },
      // A new feature ships off: a switch on by default is refused unless named in onByDefault.
      { key: 'Living.Pvp.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: true, label: 'x' },
      { key: 'Living.Social.Enabled', file: 'mod_living.conf', group: 'lw-test', type: 'int', default: 1, label: 'x' },
      { key: 'Living.Travel.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: false, label: 'Travellers' },
      { key: 'Living.City.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 0, label: 'City life' },
      // On by default under a master off by default: accepted, greyed while the master is off.
      { key: 'Living.City.Market.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 1, idleWhen: { key: 'Living.City.Enable', values: [0] }, label: 'Market' },
      // In onByDefault but with no master, or under a master on by default: refused.
      { key: 'Living.City.Bells.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 1, label: 'Bells' },
      { key: 'Living.City.Lamps.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 1, idleWhen: { key: 'Living.Invasions.Enable', values: [1] }, label: 'Lamps' },
    ],
  });
  const enable = built.settings.find(setting => setting.key === 'Living.Invasions.Enable');
  assert.deepEqual({ kind: enable.kind, default: enable.default, when: enable.when, label: enable.label }, { kind: 'bool', default: '0', when: 'restart', label: { en: 'Invasions' } });
  const rate = built.settings.find(setting => setting.key === 'Living.Invasions.Rate');
  assert.deepEqual([rate.min, rate.max, rate.when, rate.label.fr], [1, 60, 'reload', 'Fréquence']);
  assert.equal(built.refused.length, 10);
  assert.ok(built.refused.some(line => line.startsWith('Living.City.Bells.Enable: onByDefault needs idleWhen')));
  assert.ok(built.refused.some(line => line.startsWith('Living.City.Lamps.Enable: onByDefault needs idleWhen')));
  assert.deepEqual(built.settings.find(setting => setting.key === 'Living.City.Market.Enable').offWhen, { key: 'Living.City.Enable', values: ['0'] });
  assert.ok(built.refused.some(line => line.startsWith('Living.Pvp.Enable: a new feature ships off')));
  assert.ok(built.refused.some(line => line.startsWith('Living.Social.Enabled: a new feature ships off')));
  assert.equal(built.settings.find(setting => setting.key === 'Living.Travel.Enable').default, '0');
  assert.equal(built.settings.find(setting => setting.key === 'Living.City.Enable').default, '0');
  assert.equal(built.settings.filter(setting => setting.key === 'AiPlayerbot.RandomBotTalk').length, 1);
  assert.ok(built.groups.some(group => group.id === 'lw-test'));
});

test('a slider is an int with min and max, its default and marks on a step; anything else is refused', () => {
  const base = { file: 'mod_living.conf', group: 'lw-test', type: 'int', min: 50, max: 150, label: 'x' };
  const built = CATALOG.build(require('../src/data/server-settings.json'), {
    groups: GROUPS,
    options: [
      { ...base, key: 'Living.Scale', default: 100, slider: { step: 5, marks: [50, 100, 150], unit: '%' } },
      { ...base, key: 'Living.OffStep', default: 102, slider: { step: 5 } },
      { ...base, key: 'Living.BadMark', default: 100, slider: { step: 5, marks: [160] } },
      { ...base, key: 'Living.NoMax', default: 100, max: undefined, slider: { step: 5 } },
      { ...base, key: 'Living.Float', type: 'float', default: 100, slider: { step: 5 } },
      { ...base, key: 'Living.NoStep', default: 100, slider: { marks: [100] } },
    ],
  });
  assert.deepEqual(built.settings.find(setting => setting.key === 'Living.Scale').slider, { step: 5, marks: [50, 100, 150], unit: '%' });
  assert.deepEqual(built.refused.map(line => line.split(':')[0]).sort(), ['Living.BadMark', 'Living.Float', 'Living.NoMax', 'Living.NoStep', 'Living.OffStep']);
  // The auction house price scale of CoA Economy 3.1: a bar from 50 to 150 %, 60 by default for every realm (user, 13/11), out of the Living server pack.
  const scale = CATALOG.settings.find(setting => setting.key === 'AiPlayerbot.CoaEconomy.PriceScalePercent');
  assert.deepEqual([scale.default, scale.min, scale.max, scale.when, scale.slider.step], ['60', 50, 150, 'reload', 5]);
  assert.ok(!Object.hasOwn(CATALOG.packs.find(pack => pack.id === 'living').changes, scale.key));
});

test('a living world option shows the player\'s value or its default, writes nothing until changed, and keeps its bounds', async () => {
  const root = await tempDir();
  await fsp.cp(FIXTURE, root, { recursive: true });
  const conf = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'mod_living.conf');
  const before = '# Living world\r\nLiving.Invasions.Enable = 1\r\n';
  await fsp.writeFile(conf, before);
  const built = CATALOG.build({ ...require('../src/data/server-settings.json'), settings: [] }, {
    groups: GROUPS,
    options: [
      { key: 'Living.Invasions.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 0, label: 'Invasions' },
      { key: 'Living.Invasions.Rate', file: 'mod_living.conf', group: 'lw-test', type: 'int', default: 5, min: 1, max: 60, label: 'Rate' },
    ],
  });
  CATALOG.settings.push(...built.settings);
  try {
    const config = new ServerConfig(root);
    const settings = (await config.overview()).settings;
    assert.equal(settings.find(item => item.key === 'Living.Invasions.Enable').value, '1');
    assert.equal(settings.find(item => item.key === 'Living.Invasions.Rate').value, '5');
    assert.equal(await fsp.readFile(conf, 'utf8'), before);
    await assert.rejects(config.save([{ file: 'mod_living.conf', key: 'Living.Invasions.Rate', value: '61' }]), /from 1 to 60/);
    assert.equal(await fsp.readFile(conf, 'utf8'), before);
    await config.save([{ file: 'mod_living.conf', key: 'Living.Invasions.Rate', value: '10' }]);
    const after = await fsp.readFile(conf, 'utf8');
    assert.ok(after.startsWith(before));
    assert.equal(after.match(/^Living\.Invasions\.Rate = 10\r?$/gm).length, 1);
    assert.match(after, /^Living\.Invasions\.Enable = 1\r?$/m);
  } finally {
    CATALOG.settings.splice(CATALOG.settings.length - built.settings.length);
  }
});

test('bot surname: the player\'s 0/1 is kept, 2 is a new choice, and the list shows only with it', async () => {
  const root = await tempDir();
  await fsp.cp(FIXTURE, root, { recursive: true });
  const bots = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf');
  const before = await fsp.readFile(bots, 'utf8');
  assert.match(before, /^AiPlayerbot\.CoaBotSurname = 0\r?$/m);
  const config = new ServerConfig(root);
  const settings = (await config.overview()).settings;
  const surname = settings.find(item => item.key === 'AiPlayerbot.CoaBotSurname');
  assert.equal(surname.value, '0');
  assert.deepEqual(surname.choices.map(choice => choice.value), ['0', '1', '2']);
  const list = settings.find(item => item.key === 'AiPlayerbot.CoaBotSurnameList');
  assert.equal(list.value, '');
  assert.deepEqual([list.offWhen, list.hideOff], [{ key: 'AiPlayerbot.CoaBotSurname', values: ['0', '1'] }, true]);
  // Identify: on by default since 3.0 (SquidBot), greyed (no effect) while the surname is not "Bot".
  const identify = settings.find(item => item.key === 'AiPlayerbot.CoaBotIdentify');
  assert.deepEqual([identify.value, identify.when, identify.offWhen, identify.hideOff], ['1', 'reload', { key: 'AiPlayerbot.CoaBotSurname', values: ['0', '2'] }, undefined]);
  assert.equal(await fsp.readFile(bots, 'utf8'), before);
  await config.save([{ file: 'playerbots.conf', key: 'AiPlayerbot.CoaBotSurname', value: '2' }, { file: 'playerbots.conf', key: 'AiPlayerbot.CoaBotSurnameList', value: 'Ashford, Brightwood' }]);
  const after = await fsp.readFile(bots, 'utf8');
  assert.match(after, /^AiPlayerbot\.CoaBotSurname = 2\r?$/m);
  assert.equal(after.match(/^AiPlayerbot\.CoaBotSurnameList = "Ashford, Brightwood"\r?$/gm).length, 1);
  assert.equal(after.replace(/^AiPlayerbot\.CoaBotSurnameList = .*\r?\n/m, '').replace('AiPlayerbot.CoaBotSurname = 2', 'AiPlayerbot.CoaBotSurname = 0'), before);
});

test('onlyWhen must name a bool or choice setting and some of its values', () => {
  const built = CATALOG.build({ ...require('../src/data/server-settings.json'), settings: [] }, {
    groups: GROUPS,
    options: [
      { key: 'Living.Mode', file: 'mod_living.conf', group: 'lw-test', type: 'choice', default: 0, choices: [{ value: 0, label: 'A' }, { value: 1, label: 'B' }], label: 'Mode' },
      { key: 'Living.Rate', file: 'mod_living.conf', group: 'lw-test', type: 'int', default: 1, label: 'Rate' },
      { key: 'Living.Good', file: 'mod_living.conf', group: 'lw-test', type: 'text', default: '', onlyWhen: { key: 'Living.Mode', values: [1] }, label: 'x' },
      { key: 'Living.NotChoice', file: 'mod_living.conf', group: 'lw-test', type: 'text', default: '', onlyWhen: { key: 'Living.Rate', values: [1] }, label: 'x' },
      { key: 'Living.BadValue', file: 'mod_living.conf', group: 'lw-test', type: 'text', default: '', onlyWhen: { key: 'Living.Mode', values: [5] }, label: 'x' },
      { key: 'Living.Idle', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 0, idleWhen: { key: 'Living.Mode', values: [0] }, label: 'x' },
      { key: 'Living.TwoRules', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 0, onlyWhen: { key: 'Living.Mode', values: [1] }, idleWhen: { key: 'Living.Mode', values: [0] }, label: 'x' },
    ],
  });
  assert.deepEqual(built.settings.find(item => item.key === 'Living.Good').offWhen, { key: 'Living.Mode', values: ['0'] });
  assert.deepEqual(built.settings.find(item => item.key === 'Living.Idle').offWhen, { key: 'Living.Mode', values: ['0'] });
  assert.deepEqual(built.refused.map(line => line.split(':')[0]).sort(), ['Living.BadValue', 'Living.NotChoice', 'Living.TwoRules']);
});

test('a pack names options of the manifest with fitting values; a wrong one is refused whole', () => {
  const built = CATALOG.build({ ...require('../src/data/server-settings.json'), settings: [] }, {
    groups: GROUPS,
    options: [
      { key: 'Living.Invasions.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 0, label: 'Invasions' },
      { key: 'Living.Invasions.Rate', file: 'mod_living.conf', group: 'lw-test', type: 'int', default: 5, min: 1, max: 60, label: 'Rate' },
    ],
    packs: [
      { id: 'living', title: 'Living world', summary: 'Recommended.', changes: { 'Living.Invasions.Enable': true, 'Living.Invasions.Rate': 20 } },
      { id: 'too-fast', title: 'x', changes: { 'Living.Invasions.Rate': 99 } },
      { id: 'foreign', title: 'x', changes: { 'AiPlayerbot.MaxRandomBots': 500 } },
      { id: 'empty', title: 'x', changes: {} },
    ],
  });
  // Classic comes first, made by the launcher: every option back to its default.
  assert.deepEqual(built.packs[0].changes, { 'Living.Invasions.Enable': '0', 'Living.Invasions.Rate': '5' });
  assert.deepEqual(built.packs.slice(1), [{ id: 'living', title: { en: 'Living world' }, summary: { en: 'Recommended.' }, changes: { 'Living.Invasions.Enable': '1', 'Living.Invasions.Rate': '20' } }]);
  assert.deepEqual(built.refused.map(line => line.split(':')[0]).sort(), ['pack empty', 'pack foreign', 'pack too-fast']);
});

test('a pack is only offered: nothing is written until saved, and the values it replaced are kept to go back', async () => {
  const root = await tempDir();
  await fsp.cp(FIXTURE, root, { recursive: true });
  const conf = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'mod_living.conf');
  await fsp.writeFile(conf, 'Living.Invasions.Rate = 7\r\n');
  const built = CATALOG.build({ ...require('../src/data/server-settings.json'), settings: [] }, {
    groups: GROUPS,
    options: [
      { key: 'Living.Invasions.Enable', file: 'mod_living.conf', group: 'lw-test', type: 'bool', default: 0, label: 'Invasions' },
      { key: 'Living.Invasions.Rate', file: 'mod_living.conf', group: 'lw-test', type: 'int', default: 5, min: 1, max: 60, label: 'Rate' },
    ],
    packs: [{ id: 'test-pack', title: 'Living world', changes: { 'Living.Invasions.Enable': 1, 'Living.Invasions.Rate': 20 } }],
  });
  CATALOG.settings.push(...built.settings);
  const added = built.packs.filter(pack => !pack.builtin);
  CATALOG.packs.push(...added);
  try {
    const config = new ServerConfig(root);
    const overview = await config.overview();
    assert.ok(overview.packs.some(pack => pack.id === 'test-pack'));
    assert.equal(overview.packs[0].id, 'classic');
    assert.ok(overview.packs.some(pack => pack.id === 'living'));
    assert.deepEqual(overview.packUndo, {});
    assert.equal(await fsp.readFile(conf, 'utf8'), 'Living.Invasions.Rate = 7\r\n');
    // The player saves the pack; the interface then hands the values it replaced.
    await config.save([{ file: 'mod_living.conf', key: 'Living.Invasions.Enable', value: '1' }, { file: 'mod_living.conf', key: 'Living.Invasions.Rate', value: '20' }]);
    const previous = [{ file: 'mod_living.conf', key: 'Living.Invasions.Enable', value: '0' }, { file: 'mod_living.conf', key: 'Living.Invasions.Rate', value: '7' }, { file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '1' }];
    await config.rememberPack('coa', 'test-pack', previous);
    // Saved again: the values of before stay those of the first time.
    await config.rememberPack('coa', 'test-pack', [{ file: 'mod_living.conf', key: 'Living.Invasions.Rate', value: '20' }]);
    const undo = (await config.overview()).packUndo.coa;
    assert.equal(undo.id, 'test-pack');
    assert.deepEqual(undo.previous, previous.slice(0, 2));
    await assert.rejects(config.rememberPack('coa', 'nope', previous), /Unknown pack/);
    await config.forgetPack('coa');
    assert.deepEqual((await config.overview()).packUndo, {});
  } finally {
    CATALOG.settings.splice(CATALOG.settings.length - built.settings.length);
    CATALOG.packs.splice(CATALOG.packs.length - added.length);
  }
});

test('the Living pack never applies by itself: the player\'s online rotation stays as it is until the pack is chosen and saved', async () => {
  const root = await tempDir();
  await fsp.cp(FIXTURE, root, { recursive: true });
  const bots = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf');
  const before = await fsp.readFile(bots, 'utf8');
  assert.match(before, /^AiPlayerbot\.EnablePeriodicOnlineOffline = 0\r?$/m);
  const config = new ServerConfig(root);
  const overview = await config.overview();
  assert.equal(overview.packs.find(pack => pack.id === 'living').changes['AiPlayerbot.EnablePeriodicOnlineOffline'], '0');
  assert.equal(overview.settings.find(setting => setting.key === 'AiPlayerbot.EnablePeriodicOnlineOffline').value, '0');
  assert.deepEqual(overview.packUndo, {});
  assert.equal(await fsp.readFile(bots, 'utf8'), before);
});

test('the aura interval of unseen bots (3.5.2): only values the core accepts, read at the next start', () => {
  const setting = CATALOG.settings.find(item => item.key === 'UnseenBots.AuraTargetInterval');
  assert.deepEqual([setting.file, setting.kind, setting.default], ['worldserver.conf', 'choice', '2500']);
  // worldserver.conf is made again from its template at every start: .reload config would not see the change.
  assert.equal(setting.when, 'restart');
  assert.equal(CATALOG.settings.find(item => item.key === 'Aura.OwnerFastPath').when, 'restart');
  assert.ok(setting.choices.every(({ value }) => value === '0' || (Number(value) >= 500 && Number(value) <= 5000)));
});

test('the settings of CoA Bots 3.6.1: shown only when the installed bots know them, the player\'s names kept as typed', async () => {
  const root = await tempDir();
  await fsp.cp(FIXTURE, root, { recursive: true });
  const bots = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf');
  const guilds = 'AiPlayerbot.CoaWorld.SimExcludeGuilds', names = 'AiPlayerbot.CoaWorld.SimExcludeBots', level = 'AiPlayerbot.CoaWorld.LfgBotLevelWindow';
  const config = new ServerConfig(root);
  const shown = async () => Object.fromEntries((await config.overview()).settings.filter(item => [guilds, names, level].includes(item.key)).map(item => [item.key, item.value]));
  // Bots older than 3.6.1 would ignore them: not shown.
  assert.deepEqual(await shown(), {});
  await fsp.appendFile(`${bots}.dist`, `\n${level} = 0\n${guilds} = ""\n${names} = ""\n`);
  assert.deepEqual(await shown(), { [guilds]: '', [names]: '', [level]: '0' });
  // Spaces and apostrophes of a guild name are kept.
  const typed = 'My Guild, Kel\'Thuzad\'s Own';
  await config.save([{ file: 'playerbots.conf', key: guilds, value: typed }, { file: 'playerbots.conf', key: level, value: '-1' }]);
  const text = await fsp.readFile(bots, 'utf8');
  assert.ok(text.includes(`${guilds} = "${typed}"`));
  assert.match(text, /^AiPlayerbot\.CoaWorld\.LfgBotLevelWindow = -1\r?$/m);
  assert.deepEqual(await shown(), { [guilds]: typed, [names]: '', [level]: '-1' });
  await assert.rejects(config.save([{ file: 'playerbots.conf', key: level, value: '81' }]), /from -1 to 80/);
  await assert.rejects(config.save([{ file: 'playerbots.conf', key: level, value: '-2' }]), /from -1 to 80/);
  // No ready-made set of values ever touches the player's lists.
  for (const pack of CATALOG.packs) assert.ok(!Object.hasOwn(pack.changes, guilds) && !Object.hasOwn(pack.changes, names), pack.id);
});

// This version turns the rerolls on for Squid World (accepted on a real realm): what ships, not a value set by the test.
test('rerolls on from the start: Squid World only, new or updated; a choice of the player stays, also when its world is made again', async () => {
  const realms = require('../src/realms.cjs');
  const fs = require('node:fs');
  const REROLLS = 'AiPlayerbot.CoaWorld.Population.Rerolls', file = 'playerbots.conf';
  assert.equal(realms.READY.rerolls, true);
  assert.match(JSON.stringify(require('../src/data/whats-new.json')[0]), /on from the start on Squid World/);
  const make = async (key, value, moved) => {
    const root = await tempDir();
    const dir = path.join(root, 'Royaumes', key), modules = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules');
    await fsp.mkdir(path.join(dir, 'configs'), { recursive: true });
    await fsp.mkdir(modules, { recursive: true });
    await fsp.writeFile(path.join(dir, 'configs', 'worldserver.conf'), '');
    await fsp.writeFile(path.join(modules, file), `${REROLLS} = -1\n`);
    await fsp.writeFile(path.join(modules, `${file}.dist`), `${REROLLS} = -1\n`);
    await fsp.writeFile(path.join(dir, 'realm.json'), JSON.stringify({ key, id: 5, name: 'R', worldPort: 1, raPort: 2, ...(moved ? { moved } : {}) }));
    await fsp.writeFile(path.join(dir, 'settings.json'), JSON.stringify(value === undefined ? {} : { [file]: { [REROLLS]: value } }));
    await realms.status(root, { live: false });
    return { root, own: () => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))[file]?.[REROLLS] };
  };
  // Updated from a launcher that did not know them (nothing) or held them off (-1).
  assert.equal((await make('living', undefined)).own(), '1');
  assert.equal((await make('living', '-1')).own(), '1');
  // Turned off, or on, by the player: as it is.
  assert.equal((await make('living', '0')).own(), '0');
  assert.equal((await make('living', '1')).own(), '1');
  // Back to off after the move: not turned on a second time.
  assert.equal((await make('living', '-1', ['rerolls-3.7'])).own(), '-1');
  for (const key of ['wildcard', 'reborn']) assert.notEqual((await make(key, undefined)).own(), '1', key);
  assert.equal(realms.livingOwn({ rerolls: realms.READY.rerolls })[file][REROLLS], '1', 'a new Squid World');
});
