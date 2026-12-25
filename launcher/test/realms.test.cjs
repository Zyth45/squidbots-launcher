'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const realms = require('../src/realms.cjs');

// A repack with CoA Bots, without MySQL: enough for everything a realm does on files.
function repack({ knowsRealms = true, version = '2.6' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-realms-'));
  const configs = path.join(root, 'CoA-Bots', 'Core', 'configs');
  fs.mkdirSync(path.join(configs, 'modules'), { recursive: true });
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'Core', 'worldserver.exe'), '');
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'release.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'coa_common.py'), knowsRealms ? 'MYSQL_DATA_KNOWN = {"acore_characters_wildcard", "acore_characters_reborn", "acore_characters_dawnrise", "acore_characters_living"}\n' : 'MYSQL_DATA_KNOWN = {"acore_characters"}\n');
  fs.writeFileSync(path.join(configs, 'worldserver.conf'), [
    'RealmID = 1', 'WorldServerPort = 8085', 'Ra.Port = 3443', 'SOAP.Enabled = 1', 'Rate.XP.Kill = 1',
    'CharacterCreating.Disabled.ClassMask = 0', 'LogsDir = "C:/x/Core/Logs"',
    'CharacterDatabaseInfo = "127.0.0.1;3307;acore;secret;acore_characters"', '',
  ].join('\n'));
  fs.writeFileSync(path.join(configs, 'modules', 'playerbots.conf'), [
    'AiPlayerbot.MinRandomBots = 500', 'AiPlayerbot.MaxRandomBots = 500', 'AiPlayerbot.CommandServerPort = 8888',
    'AiPlayerbot.RandomBotAccountPrefix = "rndbot"', 'AiPlayerbot.CoaClassesOnly = 1',
    'PlayerbotsDatabaseInfo = "127.0.0.1;3307;acore;secret;acore_playerbots"', '',
  ].join('\n'));
  fs.writeFileSync(path.join(configs, 'modules', 'coa.conf'), 'CoA.ClassModel = "coa"\nCoA.GameModeMask = 0\n');
  fs.writeFileSync(path.join(configs, 'modules', 'mod-coa-challenges.conf'), 'CoAChallenges.GameModes.Realm = CoA\n');
  fs.writeFileSync(path.join(root, 'Settings.json'), '');
  return root;
}
const snapshot = folder => fs.readdirSync(folder, { recursive: true }).filter(name => fs.statSync(path.join(folder, name)).isFile()).sort().map(name => `${name}:${fs.readFileSync(path.join(folder, name), 'utf8')}`).join('\n');
const value = (file, key) => new RegExp(`^${key.replace(/\./g, '\\.')}\\s*=\\s*(.*)$`, 'm').exec(fs.readFileSync(file, 'utf8'))?.[1];
function realmFolder(root, key, saved) {
  const dir = path.join(root, 'Royaumes', key);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'realm.json'), JSON.stringify({ key, id: { wildcard: 2, reborn: 3, dawnrise: 4 }[key], name: key, worldPort: 8185, raPort: 3543, autostart: true, ...saved }));
  return dir;
}

test('without any realm, the server calls change nothing', async () => {
  const root = repack();
  const before = snapshot(root);
  await realms.stopAll(root);
  assert.deepStrictEqual(await realms.startMarked(root), []);
  const status = await realms.status(root, { live: false });
  assert.deepStrictEqual(status.realms.map(realm => realm.state), ['absent', 'absent', 'absent', 'absent']);
  assert.ok(!fs.existsSync(path.join(root, 'Royaumes')));
  assert.strictEqual(snapshot(root), before);
});

test('a realm reads the Lua scripts of CoA (ALE.ScriptPath made absolute), only when CoA has ALE', async () => {
  const root = repack();
  const dir = realmFolder(root, 'living');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  await realms.writeConfigs(root, 'living', saved);
  assert.ok(!fs.existsSync(path.join(dir, 'configs', 'modules', 'mod_ale.conf')));
  const ale = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'mod_ale.conf');
  fs.writeFileSync(`${ale}.dist`, 'ALE.Enabled = 0\nALE.ScriptPath = "lua_scripts"\n');
  await realms.writeConfigs(root, 'living', saved);
  const copy = path.join(dir, 'configs', 'modules', 'mod_ale.conf');
  const core = path.join(root, 'CoA-Bots', 'Core').replace(/\\/g, '/');
  assert.strictEqual(value(copy, 'ALE.ScriptPath'), `"${core}/lua_scripts"`);
  assert.strictEqual(value(copy, 'ALE.Enabled'), '0');
  fs.writeFileSync(ale, 'ALE.Enabled = 1\nALE.ScriptPath = "scripts/lua"\n');
  await realms.writeConfigs(root, 'living', saved);
  assert.strictEqual(value(copy, 'ALE.ScriptPath'), `"${core}/scripts/lua"`);
  assert.strictEqual(value(copy, 'ALE.Enabled'), '1');
  assert.strictEqual(fs.readFileSync(ale, 'utf8'), 'ALE.Enabled = 1\nALE.ScriptPath = "scripts/lua"\n');
});

test('Dawnrise on: the realm logs ALE at info (« Executed N Lua scripts »), never over a logger the player set', async () => {
  const root = repack();
  const dir = realmFolder(root, 'living');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  const ws = path.join(dir, 'configs', 'worldserver.conf');
  const ale = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'mod_ale.conf');
  fs.writeFileSync(ale, 'ALE.Enabled = 1\nALE.ScriptPath = "lua_scripts"\n');
  await realms.writeConfigs(root, 'living', saved);
  assert.strictEqual(value(ws, 'Logger.ALE'), undefined, 'ALE on without the Lua of Dawnrise: nothing added');
  const lua = path.join(root, 'CoA-Bots', 'Core', 'lua_scripts', 'dawnrise');
  fs.mkdirSync(lua, { recursive: true });
  fs.writeFileSync(path.join(lua, 'island.lua'), '-- island');
  await realms.writeConfigs(root, 'living', saved);
  assert.strictEqual(value(ws, 'Logger.ALE'), '4,Console ALELog');
  assert.strictEqual(value(ws, 'Appender.ALELog'), '2,4,0,ALE.log,w');
  // The player's own logger in CoA's worldserver.conf stays as it is.
  const coa = path.join(root, 'CoA-Bots', 'Core', 'configs', 'worldserver.conf');
  fs.appendFileSync(coa, 'Logger.ALE=5,Console\n');
  await realms.writeConfigs(root, 'living', saved);
  assert.strictEqual(value(ws, 'Logger.ALE'), '5,Console');
  assert.strictEqual(value(ws, 'Appender.ALELog'), undefined);
  // Dawnrise off (ALE off): nothing added.
  fs.writeFileSync(coa, fs.readFileSync(coa, 'utf8').replace('Logger.ALE=5,Console\n', ''));
  fs.writeFileSync(ale, 'ALE.Enabled = 0\nALE.ScriptPath = "lua_scripts"\n');
  await realms.writeConfigs(root, 'living', saved);
  assert.strictEqual(value(ws, 'Logger.ALE'), undefined);
});

test('a realm is offered only when the installed update tool knows its databases', async () => {
  const old = repack({ knowsRealms: false });
  assert.ok((await realms.status(old, { live: false })).realms.every(realm => realm.ready === false));
  await assert.rejects(realms.create(old, 'wildcard'), /newer CoA Bots/);
  assert.ok(!fs.existsSync(path.join(old, 'Royaumes')));
  const ready = repack();
  assert.ok((await realms.status(ready, { live: false })).realms.every(realm => realm.ready === true));
});

test('configs of a realm: CoA, then its own values, then what its mode imposes; CoA files untouched', async () => {
  const root = repack();
  const coa = snapshot(path.join(root, 'CoA-Bots'));
  const dir = realmFolder(root, 'wildcard');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'worldserver.conf': { 'Rate.XP.Kill': '3', 'CharacterCreating.Disabled.ClassMask': '0' }, 'playerbots.conf': { 'AiPlayerbot.MaxRandomBots': '150' } }));
  await realms.writeConfigs(root, 'wildcard', JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8')));
  const ws = path.join(dir, 'configs', 'worldserver.conf');
  const pb = path.join(dir, 'configs', 'modules', 'playerbots.conf');
  assert.strictEqual(value(ws, 'Rate.XP.Kill'), '3');
  assert.strictEqual(value(ws, 'CharacterCreating.Disabled.ClassMask'), '4294966783');
  assert.strictEqual(value(ws, 'RealmID'), '2');
  assert.strictEqual(value(ws, 'WorldServerPort'), '8185');
  assert.strictEqual(value(ws, 'Ra.Port'), '3543');
  assert.strictEqual(value(ws, 'SOAP.Enabled'), '0');
  assert.strictEqual(value(ws, 'CharacterDatabaseInfo'), '"127.0.0.1;3307;acore;secret;acore_characters_wildcard"');
  assert.strictEqual(value(ws, 'LogsDir'), '"Logs"');
  assert.strictEqual(value(pb, 'AiPlayerbot.MaxRandomBots'), '150');
  assert.strictEqual(value(pb, 'AiPlayerbot.MinRandomBots'), '500');
  assert.strictEqual(value(pb, 'AiPlayerbot.CommandServerPort'), '0');
  assert.strictEqual(value(pb, 'AiPlayerbot.RandomBotAccountPrefix'), '"rndwc"');
  assert.strictEqual(value(pb, 'PlayerbotsDatabaseInfo'), '"127.0.0.1;3307;acore;secret;acore_playerbots_wildcard"');
  assert.strictEqual(value(path.join(dir, 'configs', 'modules', 'coa.conf'), 'CoA.ClassModel'), '"hero"');
  assert.strictEqual(value(path.join(dir, 'configs', 'modules', 'coa.conf'), 'CoA.RandomBotAccountPrefix'), '"rndwc"');
  assert.strictEqual(value(path.join(dir, 'configs', 'modules', 'mod-coa-challenges.conf'), 'CoAChallenges.GameModes.Realm'), 'WildCard');
  assert.strictEqual(snapshot(path.join(root, 'CoA-Bots')), coa);
});

test('the settings page of a realm: origins, own values saved, mode values refused, back to CoA', async () => {
  const root = repack();
  realmFolder(root, 'reborn');
  const overview = { settings: [
    { file: 'worldserver.conf', key: 'Rate.XP.Kill', kind: 'float', value: '1' },
    { file: 'worldserver.conf', key: 'CharacterCreating.Disabled.ClassMask', kind: 'int', value: '0' },
    { file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', kind: 'int', value: '500' },
  ] };
  let page = await realms.settingsOf(root, 'reborn', overview);
  assert.deepStrictEqual(page.settings.map(setting => setting.origin), ['coa', 'mode', 'coa']);
  assert.strictEqual(page.settings[1].value, '4294965760');
  assert.strictEqual(page.realm.key, 'reborn');
  await assert.rejects(realms.saveSettings(root, 'reborn', [{ file: 'worldserver.conf', key: 'CharacterCreating.Disabled.ClassMask', value: '1' }]), /game mode/);
  await assert.rejects(realms.saveSettings(root, 'reborn', [{ file: 'worldserver.conf', key: 'RealmID', value: '1' }]), /refused/);
  await assert.rejects(realms.saveSettings(root, 'reborn', [{ file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: 'many' }]), /refused/);
  await realms.saveSettings(root, 'reborn', [{ file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '200' }]);
  page = await realms.settingsOf(root, 'reborn', overview);
  assert.deepStrictEqual(page.settings[2], { ...overview.settings[2], coaValue: '500', value: '200', origin: 'own' });
  await realms.saveSettings(root, 'reborn', [{ file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', reset: true }]);
  page = await realms.settingsOf(root, 'reborn', overview);
  assert.strictEqual(page.settings[2].origin, 'coa');
  assert.strictEqual(page.settings[2].value, '500');
});

test('realms never answer for an unknown key or path', async () => {
  const root = repack();
  await assert.rejects(realms.create(root, '../x'), /Unknown realm/);
  await assert.rejects(realms.saveSettings(root, 'wildcard', [{ file: 'worldserver.conf', key: 'Rate.XP.Kill', value: '2' }]), /Create the realm first/);
});

test('modules of a realm: as CoA, own on/off, back to CoA; what the mode has not is set and hidden', async () => {
  const root = repack();
  const modules = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules');
  fs.appendFileSync(path.join(modules, 'playerbots.conf'), 'AiPlayerbot.Enabled = 1\n');
  fs.writeFileSync(path.join(modules, 'mod_ahbot.conf'), 'AuctionHouseBot.Enable = true\n');
  fs.writeFileSync(path.join(modules, 'manastorm-endless.conf'), 'Manastorm.Enable = 1\n');
  fs.appendFileSync(path.join(modules, 'coa.conf'), 'CoA.RotationAssist.Enable = 1\n');
  fs.writeFileSync(path.join(modules, 'coa_custom_races.conf'), 'CoACustomRaces.Enable = 1\nCoACustomRaces.BotsEnable = 1\n');
  realmFolder(root, 'wildcard');
  const byId = list => Object.fromEntries(list.map(module => [module.id, `${module.origin}:${module.on ? 'on' : 'off'}`]));
  // The old mod-ah-bot-plus has no switch any more (user's decision, 09/11): only SquidBots-AH, on a core that has it.
  assert.deepStrictEqual(byId(await realms.modulesOf(root, 'wildcard')), { bots: 'coa:on', manastorm: 'coa:on', rotation: 'mode:off', multirace: 'mode:off' });
  await assert.rejects(realms.setModule(root, 'wildcard', 'ahbot', 'off'), /Unknown module/);
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'Core', 'worldserver.exe'), 'MZ...AiPlayerbot.CoaEconomy.AHBot.Enable...');
  fs.appendFileSync(path.join(modules, 'playerbots.conf'), 'AiPlayerbot.CoaEconomy.AHBot.Enable = 1\n');
  assert.strictEqual(byId(await realms.modulesOf(root, 'wildcard')).ahbot, 'coa:on');
  await realms.setModule(root, 'wildcard', 'ahbot', 'off');
  await realms.setModule(root, 'wildcard', 'bots', 'off');
  assert.deepStrictEqual(byId(await realms.modulesOf(root, 'wildcard')).ahbot, 'own:off');
  await assert.rejects(realms.setModule(root, 'wildcard', 'rotation', 'on'), /game mode/);
  const saved = JSON.parse(fs.readFileSync(path.join(root, 'Royaumes', 'wildcard', 'realm.json'), 'utf8'));
  await realms.writeConfigs(root, 'wildcard', saved);
  const conf = rel => path.join(root, 'Royaumes', 'wildcard', 'configs', 'modules', rel);
  assert.strictEqual(value(conf('playerbots.conf'), 'AiPlayerbot.CoaEconomy.AHBot.Enable'), '0');
  assert.strictEqual(value(conf('playerbots.conf'), 'AiPlayerbot.Enabled'), '0');
  assert.strictEqual(value(conf('coa.conf'), 'CoA.RotationAssist.Enable'), '0');
  assert.strictEqual(value(conf('coa_custom_races.conf'), 'CoACustomRaces.Enable'), '0');
  assert.strictEqual(value(path.join(modules, 'mod_ahbot.conf'), 'AuctionHouseBot.Enable'), 'true');
  await realms.setModule(root, 'wildcard', 'ahbot', 'coa');
  assert.strictEqual(byId(await realms.modulesOf(root, 'wildcard')).ahbot, 'coa:on');
});

test('Dawnrise is Free Pick: the Hero of Wildcard without the Wildcard mode, its own prefix and ports', async () => {
  const root = repack();
  const dir = realmFolder(root, 'dawnrise', { worldPort: 8385, raPort: 3743 });
  await realms.writeConfigs(root, 'dawnrise', JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8')));
  const ws = path.join(dir, 'configs', 'worldserver.conf');
  const coa = path.join(dir, 'configs', 'modules', 'coa.conf');
  const pb = path.join(dir, 'configs', 'modules', 'playerbots.conf');
  assert.strictEqual(value(ws, 'RealmID'), '4');
  assert.strictEqual(value(ws, 'WorldServerPort'), '8385');
  assert.strictEqual(value(ws, 'CharacterCreating.Disabled.ClassMask'), '4294966783');
  assert.strictEqual(value(ws, 'CharacterDatabaseInfo'), '"127.0.0.1;3307;acore;secret;acore_characters_dawnrise"');
  assert.strictEqual(value(coa, 'CoA.ClassModel'), '"hero"');
  assert.strictEqual(value(coa, 'CoA.GameModeMask'), '0');
  assert.strictEqual(value(coa, 'CoA.RealmType'), '"live seasonal"');
  assert.strictEqual(value(coa, 'CoA.RandomBotAccountPrefix'), '"rndfp"');
  assert.strictEqual(value(pb, 'AiPlayerbot.RandomBotAccountPrefix'), '"rndfp"');
  assert.strictEqual(value(pb, 'PlayerbotsDatabaseInfo'), '"127.0.0.1;3307;acore;secret;acore_playerbots_dawnrise"');
  // The CoA realm's challenge modes never reach Dawnrise: no mode is imposed on its characters.
  assert.strictEqual((value(path.join(dir, 'configs', 'modules', 'mod-coa-challenges.conf'), 'CoAChallenges.GameModes.Realm') || '').trim(), '');
});

test('Reborn has no Manastorm: off even without its .conf (the module is on by default)', async () => {
  const root = repack();
  const dir = realmFolder(root, 'reborn');
  await realms.writeConfigs(root, 'reborn', JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8')));
  assert.strictEqual(value(path.join(dir, 'configs', 'modules', 'manastorm-endless.conf'), 'Manastorm.Enable'), '0');
  assert.strictEqual(value(path.join(dir, 'configs', 'modules', 'coa.conf'), 'Ascension.Manastorm.Enable'), '0');
});

test('CoA left out of "Start all" only when asked and a realm starts with the server', async () => {
  const root = repack();
  assert.strictEqual(await realms.coaAutostart(root), true);
  await realms.setCoaAutostart(root, false);
  assert.strictEqual(await realms.skipCoaAtStart(root), false);
  realmFolder(root, 'wildcard', { autostart: true });
  assert.strictEqual(await realms.skipCoaAtStart(root), true);
  await realms.setCoaAutostart(root, true);
  assert.strictEqual(await realms.skipCoaAtStart(root), false);
});

test('no realm before CoA Bots 2.6: the tab stays hidden, nothing can be created', async () => {
  for (const version of ['2.0', '2.5']) {
    const root = repack({ version });
    const status = await realms.status(root, { live: false });
    assert.strictEqual(status.supported, false);
    assert.strictEqual(status.available, false);
    await assert.rejects(realms.create(root, 'wildcard'), /newer CoA Bots/);
  }
  const ready = await realms.status(repack({ version: '2.6' }), { live: false });
  assert.strictEqual(ready.available, true);
  assert.deepStrictEqual(['2.5', '2.6', '2.6-beta1', '2.10', ''].map(realms.versionReady), [false, true, true, true, false]);
});

test('a switched-off realm never starts, not even with the server', async () => {
  const root = repack();
  const dir = realmFolder(root, 'wildcard', { disabled: true, autostart: true });
  fs.mkdirSync(path.join(dir, 'configs'));
  fs.writeFileSync(path.join(dir, 'configs', 'worldserver.conf'), '');
  await assert.rejects(realms.start(root, 'wildcard'), /switched off/);
  assert.deepStrictEqual(await realms.startMarked(root), []);
  await realms.setCoaAutostart(root, false);
  assert.strictEqual(await realms.skipCoaAtStart(root), false);
  assert.strictEqual((await realms.status(root, { live: false })).realms[0].state, 'disabled');
});

test('start with the server: a realm waits its turn, and is left stopped when memory is too low', async () => {
  const root = repack();
  for (const key of ['wildcard', 'reborn', 'dawnrise']) {
    const dir = realmFolder(root, key, { autostart: true });
    fs.mkdirSync(path.join(dir, 'configs'));
    fs.writeFileSync(path.join(dir, 'configs', 'worldserver.conf'), '');
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'playerbots.conf': { 'AiPlayerbot.MaxRandomBots': '150' } }));
  }
  await realms.queueMarked(root);
  // The new living server is not created here: it stays absent.
  let list = (await realms.status(root, { live: false })).realms.filter(realm => realm.state !== 'absent');
  assert.deepStrictEqual(list.map(realm => `${realm.state}:${realm.after}`), ['queued:coa', 'queued:coa', 'queued:coa']);
  assert.strictEqual(list[0].firstStart, true);
  const failed = await realms.startMarked(root, { freeMb: () => 1000 });
  assert.deepStrictEqual(failed.map(item => item.error), ['memory', 'memory', 'memory']);
  list = (await realms.status(root, { live: false })).realms.filter(realm => realm.state !== 'absent');
  assert.deepStrictEqual(list.map(realm => realm.state), ['stopped', 'stopped', 'stopped']);
  assert.deepStrictEqual(list[0].skipped, { reason: 'memory', need: realms.neededMb(150), free: 1000 });
  assert.strictEqual(realms.neededMb(300), 5950);
  assert.strictEqual(realms.neededMb(1000), 7000);
});

test('bots in game of a realm come from its own status file, and only while it is fresh', () => {
  const root = repack();
  const logs = path.join(realmFolder(root, 'wildcard'), 'Logs');
  fs.mkdirSync(logs);
  fs.writeFileSync(path.join(logs, 'bot-status.json'), JSON.stringify({ at: Date.now() / 1000, bots: [{}, {}, {}] }));
  assert.strictEqual(realms.botsOnline(root, 'wildcard'), 3);
  fs.writeFileSync(path.join(logs, 'bot-status.json'), JSON.stringify({ at: Date.now() / 1000 - 3600, bots: [{}] }));
  assert.strictEqual(realms.botsOnline(root, 'wildcard'), null);
  assert.strictEqual(realms.botsOnline(root, 'reborn'), null);
});

test('home page figures: realms added up with CoA, or alone when CoA is stopped', () => {
  const live = require('../src/live.cjs');
  const wildcard = { key: 'wildcard', state: 'running', players: 2, online: 140, bots: 150, memory: 3e9, tick: 80, tickMean: 75 };
  const reborn = { key: 'reborn', state: 'running', players: 1, online: 100, bots: 150, memory: 2e9, tick: 60 };
  const off = { key: 'reborn', state: 'stopped', players: 9, memory: 9e9 };
  const coa = () => ({ running: true, players: 4, memory: 6e9, tick: 50, bots: { count: 300, inCombat: 5, target: 300 } });
  const both = live.withRealms(coa(), [wildcard, reborn]);
  assert.deepStrictEqual(both.realms, { count: 3, players: 7, bots: 540 });
  assert.strictEqual(both.memory, 11e9);
  assert.strictEqual(both.tick, 50);
  const alone = live.withRealms({ running: false }, [wildcard, off]);
  assert.strictEqual(alone.running, true);
  assert.strictEqual(alone.realmOnly, 'wildcard');
  assert.deepStrictEqual([alone.players, alone.bots.count, alone.bots.target, alone.memory, alone.tickMean], [2, 140, 150, 3e9, 75]);
  assert.strictEqual(alone.realms, null);
  assert.deepStrictEqual(live.withRealms({ running: false }, [off]), { running: false });
});

test('the bot tables shipped by CoA Bots are the ones a realm keeps in step with acore_playerbots', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-'));
  const dir = path.join(root, 'CoA-Bots', 'Database', 'playerbots', 'custom');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.sql'), 'CREATE TABLE IF NOT EXISTS `playerbots_coa_wcr_enchants` (id INT);\nCREATE TABLE IF NOT EXISTS playerbots_custom_strategy_bak_v21 LIKE x;');
  fs.writeFileSync(path.join(dir, 'b.sql'), "DELETE FROM playerbots_custom_strategy WHERE 1;\nINSERT INTO `playerbots_coa_wcr_builds` VALUES (1);\nUPDATE characters SET x=1;");
  assert.deepEqual(realms.shippedTables(root).sort(), ['playerbots_coa_wcr_builds', 'playerbots_coa_wcr_enchants', 'playerbots_custom_strategy']);
});

test('setKey keeps a CRLF config line by line', () => {
  const text = '# The database info\r\n#\r\nPlayerbotsDatabaseInfo = "127.0.0.1;3306;a;b;c"\r\nOther = 1\r\n';
  assert.strictEqual(realms.setKey(text, 'PlayerbotsDatabaseInfo', '"x"'), '# The database info\r\n#\r\nPlayerbotsDatabaseInfo = "x"\r\nOther = 1\r\n');
  assert.strictEqual(realms.setKey('A = 1\r\n', 'B', '2'), 'A = 1\r\nB = 2\r\n');
  assert.strictEqual(realms.setKey('A =\r\nB = 2\r\n', 'A', '1'), 'A = 1\r\nB = 2\r\n');
});

// From Nightlund's PR #2 on squidbots-launcher: a value with $ is written as is.
test('setKey keeps LF files LF, sets every line of the key and takes a value with $ as is', () => {
  assert.strictEqual(realms.setKey('A = 1\n', 'B', '2'), 'A = 1\nB = 2\n');
  assert.strictEqual(realms.setKey('  X.Y = 1\nZ = 0\nX.Y=3\n', 'X.Y', '$1'), 'X.Y = $1\nZ = 0\nX.Y = $1\n');
});

test('clearOffline: no realm running and CoA stopped sends nothing to MySQL', async () => {
  const root = repack();
  assert.deepEqual(await realms.clearOffline(root), []);
});

// A MySQL that answers like an empty server and records every statement.
function fakeMysql() {
  const statements = [];
  const dumps = [];
  return {
    statements, dumps,
    db: {
      sql: async (_root, query) => {
        statements.push(query);
        if (/^SELECT COUNT\(\*\) FROM acore_\w+\.active_arena_season/.test(query)) return '1';
        if (/^SELECT id, name FROM acore_auth\.realmlist/.test(query)) return '1\tConquest of Azeroth';
        if (/information_schema\.tables WHERE table_schema = 'acore_characters'/.test(query)) return 'characters\nupdates\nworldstates\nauctionhouse';
        if (/^SELECT COUNT\(\*\) FROM information_schema\.tables WHERE table_schema = 'acore_playerbots' AND table_name IN \('coa_bots_installed'/.test(query)) return '2';
        if (/information_schema\.tables/.test(query)) return 'playerbots_random_bots\nplayerbots_names\ncoa_world_server_first\ncoa_economy_market\nplayerbots_coa_soul\nplayerbots_custom_strategy\nplayerbots_coa_live_lines';
        if (/^SELECT host FROM mysql\.user/.test(query)) return 'localhost';
        return '';
      },
      copyDump: async (_root, args, target) => { dumps.push({ args, target }); },
    },
  };
}

test('the new living server: its own databases only, the launch mode imposed, its values written once', async () => {
  const root = repack();
  // The update tool of CoA Bots must know the realm databases (the Builder adds them; here a mock of coa_common.py).
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'coa_common.py'), 'MYSQL_DATA_KNOWN = {"acore_characters_living", "acore_playerbots_living"}\n');
  const coa = snapshot(path.join(root, 'CoA-Bots'));
  const mysql = fakeMysql();
  const saved = await realms.create(root, 'living', { name: 'Azeroth Reborn', db: mysql.db });
  assert.deepStrictEqual([saved.id, saved.name, saved.worldPort, saved.raPort], [5, 'Azeroth Reborn', 8485, 3843]);
  // Never a write in a database of the CoA realm or of another realm: only the living databases, its realm line and
  // the rights of its two databases.
  const writes = mysql.statements.filter(query => /^\s*(INSERT|REPLACE|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT)\b/i.test(query));
  assert.ok(writes.length > 0);
  for (const query of writes) {
    assert.ok(/acore_(characters|playerbots)_living\b/.test(query) || /^REPLACE INTO acore_auth\.realmlist .* SELECT 5,'Azeroth Reborn'/.test(query), query);
  }
  assert.ok(mysql.dumps.every(dump => /^acore_(characters|playerbots)_living$/.test(dump.target)));
  // The bot SQL files of the copy are marked as applied to it, in the update tool's list (3.1.5 « Duplicate column »).
  assert.ok(writes.some(query => /^INSERT IGNORE INTO acore_playerbots\.coa_bots_realm_sql \(file, db\) SELECT file, 'acore_playerbots_living' FROM acore_playerbots\.coa_bots_installed WHERE/.test(query)));
  // The per-realm state copied from CoA starts empty (server firsts, learned prices, souls, the players' strategies);
  // the data tables (names, live lines) stay.
  for (const table of ['playerbots_random_bots', 'coa_world_server_first', 'coa_economy_market', 'playerbots_coa_soul']) assert.ok(writes.includes(`TRUNCATE acore_playerbots_living.${table}`), table);
  assert.ok(writes.includes('DELETE FROM acore_playerbots_living.playerbots_custom_strategy WHERE owner <> 0'));
  assert.ok(!writes.some(query => /playerbots_names|playerbots_coa_live_lines/.test(query)));
  // The characters database is the schema of CoA's without its rows: no character, no auction.
  assert.ok(mysql.dumps.some(dump => dump.target === 'acore_characters_living' && dump.args.includes('--no-data')));
  assert.ok(!mysql.dumps.some(dump => dump.target === 'acore_characters_living' && dump.args.includes('auctionhouse')));
  // Its own values: Solo self-found, the Living pack, the server firsts and the launch curve of the economy.
  const own = JSON.parse(fs.readFileSync(path.join(root, 'Royaumes', 'living', 'settings.json'), 'utf8'));
  assert.strictEqual(own['playerbots.conf']['AiPlayerbot.CoaSelfFound'], '1');
  // Server firsts are no longer written (3.2.2, a 3.2.1 core can crash on them): the realm follows CoA (0).
  assert.strictEqual(own['playerbots.conf']['AiPlayerbot.CoaWorld.ServerFirst.Enable'], undefined);
  assert.strictEqual(own['playerbots.conf']['AiPlayerbot.CoaLive.Enable'], '1');
  assert.strictEqual(own['playerbots.conf']['AiPlayerbot.CoaEconomy.LaunchCurve.StartStockPercent'], '15');
  assert.strictEqual(own['mod_dungeon_clear.conf']['DungeonClear.SelfFound.MaxGroups'], '4');
  // The merged AH bot waits for mod-ah-bot-plus to leave the core.
  assert.strictEqual(own['playerbots.conf']['AiPlayerbot.CoaEconomy.AHBot.Enable'], undefined);
  assert.strictEqual(own['mod_ahbot.conf'], undefined);
  // Imposed by the mode, in its configs: the launch mode, the launch curve, its bot prefix.
  const pb = path.join(root, 'Royaumes', 'living', 'configs', 'modules', 'playerbots.conf');
  assert.strictEqual(value(pb, 'AiPlayerbot.CoaFreshStart.Enable'), '1');
  assert.strictEqual(value(pb, 'AiPlayerbot.CoaEconomy.LaunchCurve.Enable'), '1');
  assert.strictEqual(value(pb, 'AiPlayerbot.RandomBotAccountPrefix'), '"rndlv"');
  // The old AH bot stays off there while mod-ah-bot-plus is in the core (no epics on day 1).
  assert.strictEqual(value(path.join(root, 'Royaumes', 'living', 'configs', 'modules', 'mod_ahbot.conf'), 'AuctionHouseBot.Enable'), '0');
  // CoA's own files are untouched.
  assert.strictEqual(snapshot(path.join(root, 'CoA-Bots')), coa);
});

// Pilote, 25/12: the rerolls delete characters of bots for good. The switch on the card of CoA writes the shared file: no
// other realm may follow it. What a realm shows is what its world reads.
for (const ready of [false, true]) test(`rerolls: CoA's switch never reaches another realm (Squid World ${ready ? 'on' : 'off'} from the start)`, async t => {
  const REROLLS = 'AiPlayerbot.CoaWorld.Population.Rerolls', file = 'playerbots.conf';
  const shipped = realms.READY.rerolls;
  t.after(() => { realms.READY.rerolls = shipped; });
  realms.READY.rerolls = ready;
  const root = repack();
  const main = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', file);
  const base = fs.readFileSync(main, 'utf8');
  const coa = value => fs.writeFileSync(main, `${base}${REROLLS} = ${value}\n`);
  coa('1'); // the player turned it on for CoA
  fs.writeFileSync(`${main}.dist`, `${REROLLS} = -1\n`);
  const inWorld = key => value(path.join(root, 'Royaumes', key, 'configs', 'modules', file), REROLLS);
  const shown = async key => (await realms.settingsOf(root, key, { settings: [{ file, key: REROLLS, kind: 'choice', value: '1' }] })).settings[0];
  const inSearch = async key => (await realms.indexOf(root, key, [{ file, key: REROLLS, kind: 'int', value: '1' }]))[0].value;
  const own = key => JSON.parse(fs.readFileSync(path.join(root, 'Royaumes', key, 'settings.json'), 'utf8'))[file]?.[REROLLS];
  const change = (key, item) => realms.saveSettings(root, key, [{ file, key: REROLLS, ...item }]);
  const squid = ready ? '1' : '-1';
  for (const [key, expected] of [['living', squid], ['wildcard', '-1']]) {
    await realms.create(root, key, { db: fakeMysql().db });
    assert.deepStrictEqual([inWorld(key), (await shown(key)).value, await inSearch(key)], [expected, expected, expected], key);
    assert.strictEqual((await shown(key)).origin, undefined, 'no « as CoA » on this one');
  }
  // On, then off again on the card of CoA: the others do not move.
  for (const coaValue of ['0', '1']) { coa(coaValue); for (const [key, expected] of [['living', squid], ['wildcard', '-1']]) assert.strictEqual((await shown(key)).value, expected, `${key}, CoA ${coaValue}`); }
  // The player's own choice on a realm stays, read after read.
  for (const key of ['living', 'wildcard']) for (const mine of ['1', '0']) {
    await change(key, { value: mine });
    await realms.status(root, { live: false });
    assert.deepStrictEqual([own(key), (await shown(key)).value], [mine, mine], key);
  }
  // Its value taken away: off, never CoA's 1, and never on again by itself.
  for (const key of ['living', 'wildcard']) { await change(key, { reset: true }); await realms.status(root, { live: false }); assert.strictEqual((await shown(key)).value, '-1', key); }
  // Its world made again: still off (« rerolls-3.7 » is done), not on as at the first creation.
  const folder = path.join(root, 'Royaumes', 'living'), moved = JSON.parse(fs.readFileSync(path.join(folder, 'realm.json'), 'utf8')).moved;
  assert.ok(moved.includes('rerolls-3.7'), 'chosen by the player: final');
  fs.rmSync(path.join(folder, 'realm.json')); fs.rmSync(path.join(folder, 'configs'), { recursive: true });
  await realms.create(root, 'living', { db: fakeMysql().db, keep: { moved } });
  assert.strictEqual(inWorld('living'), '-1');
  // The same with a 0 the player set: it stays.
  await change('living', { value: '0' });
  fs.rmSync(path.join(folder, 'realm.json')); fs.rmSync(path.join(folder, 'configs'), { recursive: true });
  await realms.create(root, 'living', { db: fakeMysql().db, keep: { moved } });
  assert.deepStrictEqual([own('living'), inWorld('living')], ['0', '0']);
  // Turned on by hand in the realm's own files, with CoA on too: the realm's own choice.
  const conf = path.join(root, 'Royaumes', 'wildcard', 'configs', 'modules', file);
  await realms.writeConfigs(root, 'wildcard', JSON.parse(fs.readFileSync(path.join(root, 'Royaumes', 'wildcard', 'realm.json'), 'utf8')));
  fs.writeFileSync(conf, fs.readFileSync(conf, 'utf8').replace(`${REROLLS} = -1`, `${REROLLS} = 1`));
  await realms.takeHandEdits(root, 'wildcard');
  assert.strictEqual(own('wildcard'), '1');
});

test('rerolls: a new Squid World, as this version ships', async () => {
  const REROLLS = 'AiPlayerbot.CoaWorld.Population.Rerolls';
  const root = repack();
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf.dist'), `${REROLLS} = -1\n`);
  await realms.create(root, 'living', { db: fakeMysql().db });
  assert.strictEqual(value(path.join(root, 'Royaumes', 'living', 'configs', 'modules', 'playerbots.conf'), REROLLS), realms.READY.rerolls ? '1' : '-1');
});

// Review, 25/12: a -1 the player chose looks like the shipped -1; the move to 1 must not run over it, neither at the
// update nor after « Reinstall completely », which made a new realm.json without the list of moves.
test('rerolls: « Default (off) » chosen by the player stays off, at the next version and after a complete reinstall', async t => {
  const REROLLS = 'AiPlayerbot.CoaWorld.Population.Rerolls', file = 'playerbots.conf';
  const shipped = realms.READY.rerolls;
  t.after(() => { realms.READY.rerolls = shipped; });
  const make = async () => { const root = repack(); fs.writeFileSync(path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', `${file}.dist`), `${REROLLS} = -1\n`); return { root, made: await realms.create(root, 'living', { db: fakeMysql().db }) }; };
  const read = (root, name) => JSON.parse(fs.readFileSync(path.join(root, 'Royaumes', 'living', name), 'utf8'));
  const list = { index: [{ file, key: REROLLS, kind: 'int' }] };
  for (const [chosen, after] of [[undefined, '1'], ['-1', '-1'], ['0', '0'], ['reset', '-1']]) {
    realms.READY.rerolls = false;
    const { root } = await make();
    if (chosen) await realms.saveSettings(root, 'living', [{ file, key: REROLLS, ...(chosen === 'reset' ? { reset: true } : { value: chosen }) }], list);
    // Another setting saved meanwhile does not count as that choice.
    else await realms.saveSettings(root, 'living', [{ file, key: 'AiPlayerbot.CoaLive.Chat.Enable', value: '0' }], list);
    realms.READY.rerolls = true;
    await realms.status(root, { live: false });
    const world = async at => { await realms.writeConfigs(at, 'living', read(at, 'realm.json')); return value(path.join(at, 'Royaumes', 'living', 'configs', 'modules', file), REROLLS); };
    assert.strictEqual(await world(root), after, `chosen ${chosen}`);
    // Reinstalled: the values and the list of moves come together, so no move runs again.
    const own = read(root, 'settings.json');
    own[file] = { ...own[file], 'AiPlayerbot.CoaEconomy.LaunchCurve.LaunchPremiumPercent': '100', 'AiPlayerbot.CoaWorld.BgSim.Enable': '0' };
    delete own[file]['AiPlayerbot.CoaSelfFoundMaxLevel'];
    fs.writeFileSync(path.join(root, 'Royaumes', 'living', 'settings.json'), JSON.stringify(own));
    const fresh = await make();
    await realms.carryRealm(root, fresh.root, 'living', fresh.made);
    await realms.status(fresh.root, { live: false });
    assert.deepStrictEqual(read(fresh.root, 'settings.json'), own, `reinstalled, chosen ${chosen}`);
    assert.deepStrictEqual(read(fresh.root, 'realm.json').moved, read(root, 'realm.json').moved);
    assert.strictEqual(await world(fresh.root), after, `reinstalled, chosen ${chosen}`);
    assert.deepStrictEqual(read(fresh.root, 'settings.json'), own, `after a start, chosen ${chosen}`);
  }
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8'), /realms\.carryRealm\(old, target, key, made\)/);
});

// Review, 25/12: a 0 written by hand in the realm's file, then the version that turns the rerolls on, before any start.
test('rerolls: a value written by hand in the realm file and not taken yet is read before any move, and by a reinstall', async t => {
  const REROLLS = 'AiPlayerbot.CoaWorld.Population.Rerolls', BG = 'AiPlayerbot.CoaWorld.BgSim.Enable', file = 'playerbots.conf';
  const shipped = realms.READY.rerolls;
  t.after(() => { realms.READY.rerolls = shipped; });
  const make = async () => { const root = repack(); fs.writeFileSync(path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', `${file}.dist`), `${REROLLS} = -1\n`); return { root, made: await realms.create(root, 'living', { db: fakeMysql().db }) }; };
  const at = (root, ...name) => path.join(root, 'Royaumes', 'living', ...name);
  const read = (root, name) => JSON.parse(fs.readFileSync(at(root, name), 'utf8'));
  const world = root => value(at(root, 'configs', 'modules', file), REROLLS);
  const byHand = async (key, to) => {
    realms.READY.rerolls = false;
    const { root } = await make();
    const conf = at(root, 'configs', 'modules', file), text = fs.readFileSync(conf, 'utf8');
    const line = new RegExp(`^${key.replaceAll('.', '\\.')} = .*$`, 'm');
    assert.match(text, line);
    fs.writeFileSync(conf, text.replace(line, `${key} = ${to}`));
    assert.ok(!(read(root, 'realm.json').moved || []).includes('rerolls-3.7'));
    return root;
  };
  // The page is looked at first, or the realm is started at once: the 0 stays both ways.
  for (const look of [true, false]) {
    const root = await byHand(REROLLS, '0');
    realms.READY.rerolls = true;
    if (look) { await realms.status(root, { live: false }); assert.strictEqual(read(root, 'settings.json')[file][REROLLS], '0'); }
    const hand = await realms.writeConfigs(root, 'living', read(root, 'realm.json'));
    assert.deepStrictEqual([world(root), hand.refused], ['0', []], `looked ${look}`);
    assert.match(fs.readFileSync(path.join(root, 'logs', 'launcher-realms.log'), 'utf8'), /kept in living, changed by hand: .*Rerolls = 0/);
  }
  // Taken by a start of the version that leaves them off: the move is marked done, so the next one keeps it off.
  for (const to of ['0', '1']) {
    const root = await byHand(REROLLS, to);
    await realms.writeConfigs(root, 'living', read(root, 'realm.json'));
    assert.ok(read(root, 'realm.json').moved.includes('rerolls-3.7'), to);
    realms.READY.rerolls = true;
    await realms.status(root, { live: false });
    assert.strictEqual(read(root, 'settings.json')[file][REROLLS], to);
  }
  // Another key by hand is not that choice: Squid World gets its 1.
  const other = await byHand(BG, '0');
  realms.READY.rerolls = true;
  await realms.writeConfigs(other, 'living', read(other, 'realm.json'));
  assert.deepStrictEqual([world(other), value(at(other, 'configs', 'modules', file), BG)], ['1', '0']);
  // Reinstalled before any start: the value by hand comes along, and the old folder is not touched.
  for (const [key, to, rerolls] of [[REROLLS, '0', '0'], [BG, '0', '1']]) {
    const root = await byHand(key, to), before = snapshot(root);
    realms.READY.rerolls = true;
    const fresh = await make();
    await realms.carryRealm(root, fresh.root, 'living', fresh.made);
    assert.strictEqual(snapshot(root), before);
    await realms.writeConfigs(fresh.root, 'living', read(fresh.root, 'realm.json'));
    assert.deepStrictEqual([world(fresh.root), value(at(fresh.root, 'configs', 'modules', file), key)], [rerolls, to], key);
  }
});

test('rerolls: a realm never offers « As CoA » for them, only « Remove »', async () => {
  const REROLLS = 'AiPlayerbot.CoaWorld.Population.Rerolls', file = 'playerbots.conf';
  const root = repack();
  const main = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', file);
  fs.appendFileSync(main, `${REROLLS} = 1\n`);
  fs.writeFileSync(`${main}.dist`, `${REROLLS} = -1\n`);
  await realms.create(root, 'wildcard', { db: fakeMysql().db });
  await realms.saveSettings(root, 'wildcard', [{ file, key: REROLLS, value: '0' }], { index: [{ file, key: REROLLS, kind: 'int' }] });
  const page = await realms.settingsOf(root, 'wildcard', { settings: [] });
  assert.deepStrictEqual(page.own.find(item => item.key === REROLLS), { file, key: REROLLS, value: '0', coaValue: null });
  const row = (await realms.indexOf(root, 'wildcard', [{ file, key: REROLLS, kind: 'int', value: '1' }]))[0];
  assert.deepStrictEqual([row.value, row.origin], ['0', undefined]);
});

test('SquidBots-AH: the new living server takes the merged AH bot, and a realm switches it in playerbots.conf', async () => {
  const root = repack();
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'coa_common.py'), 'MYSQL_DATA_KNOWN = {"acore_characters_living", "acore_playerbots_living"}\n');
  // A core without mod-ah-bot-plus: the merged bot's key, not AHBot_WorldScript.
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'Core', 'worldserver.exe'), 'MZ...AiPlayerbot.CoaEconomy.AHBot.Enable...');
  const modules = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules');
  fs.writeFileSync(path.join(modules, 'mod_ahbot.conf'), 'AuctionHouseBot.Enable = false\n');
  await realms.create(root, 'living', { name: 'Azeroth Reborn', db: fakeMysql().db });
  const own = JSON.parse(fs.readFileSync(path.join(root, 'Royaumes', 'living', 'settings.json'), 'utf8'));
  assert.strictEqual(own['playerbots.conf']['AiPlayerbot.CoaEconomy.AHBot.Enable'], '1');
  assert.strictEqual(own['mod_ahbot.conf']['AuctionHouseBot.Enable'], '1');
  // Nothing forced to 0 any more: that master key also drives the merged bot.
  assert.strictEqual(value(path.join(root, 'Royaumes', 'living', 'configs', 'modules', 'mod_ahbot.conf'), 'AuctionHouseBot.Enable'), '1');
  // A realm's AH module: its switch in playerbots.conf, the master key of mod_ahbot.conf on with it, CoA's files untouched.
  realmFolder(root, 'wildcard');
  await realms.setModule(root, 'wildcard', 'ahbot', 'on');
  const wild = JSON.parse(fs.readFileSync(path.join(root, 'Royaumes', 'wildcard', 'settings.json'), 'utf8'));
  assert.strictEqual(wild['playerbots.conf']['AiPlayerbot.CoaEconomy.AHBot.Enable'], '1');
  assert.strictEqual(wild['mod_ahbot.conf']['AuctionHouseBot.Enable'], 'true');
  await realms.setModule(root, 'wildcard', 'ahbot', 'coa');
  const back = JSON.parse(fs.readFileSync(path.join(root, 'Royaumes', 'wildcard', 'settings.json'), 'utf8'));
  assert.strictEqual(back['playerbots.conf']?.['AiPlayerbot.CoaEconomy.AHBot.Enable'], undefined);
  assert.strictEqual(back['mod_ahbot.conf']?.['AuctionHouseBot.Enable'], undefined);
  assert.strictEqual(value(path.join(modules, 'mod_ahbot.conf'), 'AuctionHouseBot.Enable'), 'false');
});

test('the new living server is only offered when the update tool of CoA Bots knows its databases', async () => {
  const root = repack();
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'coa_common.py'), 'MYSQL_DATA_KNOWN = {"acore_characters_wildcard", "acore_characters_reborn", "acore_characters_dawnrise"}\n');
  const status = await realms.status(root, { live: false });
  assert.strictEqual(status.realms.find(realm => realm.key === 'living').ready, false);
  await assert.rejects(realms.create(root, 'living', { db: fakeMysql().db }), /newer CoA Bots/);
});

test('the Living World realm opens like a new server: its own values at creation (Pilote, 11/11)', () => {
  const own = realms.livingOwn()['playerbots.conf'];
  for (const [key, value] of Object.entries({ 'AiPlayerbot.CoaFreshStart.Enable': '1', 'AiPlayerbot.CoaEconomy.LaunchCurve.Enable': '1', 'AiPlayerbot.CoaSelfFound': '1', 'AiPlayerbot.CoaSelfFoundMaxLevel': '80', 'AiPlayerbot.CoaLive.Chat.Enable': '1', 'AiPlayerbot.LootNeedRollLevel': '2', 'AiPlayerbot.CoaWorld.BgSim.Enable': '1' })) assert.strictEqual(own[key], value, key);
  // The economy of a new Squid World (user's go, 13/11, values of Economie): gold is rare.
  for (const [key, value] of Object.entries({ BotStartGoldPercent: '0', PriceScalePercent: '60', 'LaunchCurve.LaunchPremiumPercent': '0', 'Artisans.LearnRareRecipes.Enable': '1', 'Artisans.MaterialsOnDelivery': '1' })) assert.strictEqual(own[`AiPlayerbot.CoaEconomy.${key}`], value, key);
  assert.strictEqual(own['AiPlayerbot.CoaEconomy.BotLevelGold'].split(',').length, 15);
  assert.strictEqual(own['AiPlayerbot.CoaWorld.ServerFirst.Enable'], undefined);
  // Guild officers answer players looking for a guild: Squid World at creation only, never through the pack (Pilote, 13/11).
  assert.strictEqual(own['AiPlayerbot.CoaWorld.Guilds.AnswerAsk'], '1');
  assert.ok(!Object.hasOwn(require('../src/catalog.cjs').packs.find(pack => pack.id === 'living').changes, 'AiPlayerbot.CoaWorld.Guilds.AnswerAsk'));
  assert.ok(own['AiPlayerbot.CoaEconomy.BotLevelGold'].startsWith('10:5000,15:10000,'));
  for (const key of ['LaunchCurve.UnitPriceCapGold', 'LaunchCurve.UnitPriceCapUntilLevel']) assert.ok(!Object.hasOwn(own, `AiPlayerbot.CoaEconomy.${key}`), key);
  // Events stay in a GM's hands, as on any realm.
  for (const key of ['Invasions.Auto', 'ResourceRush.Auto', 'CapitalRaid.Auto']) assert.ok(!Object.hasOwn(own, `AiPlayerbot.CoaWorld.${key}`), key);
});

test('a realm stopped by the launcher is not a crash; one that ends alone is', () => {
  assert.equal(realms.stoppedOnPurpose('nosuchrealm'), false);
});

test('how a world ended: a GM\'s clean stop is not a crash (exit code first, then the console log)', async () => {
  assert.equal(realms.endKind({ code: 0 }), 'shutdown');
  assert.equal(realms.endKind({ code: 2 }), 'restart');
  assert.equal(realms.endKind({ code: 1 }), 'crash');
  assert.equal(realms.endKind({ code: null }), 'crash'); // killed
  assert.equal(realms.endKind({ code: 3221225477 }), 'crash'); // access violation
  // No exit code known: the last lines of the console log.
  assert.equal(realms.endKind({ log: 'World: saving\r\nHalting process...\r\n\r\n' }), 'shutdown');
  assert.equal(realms.endKind({ log: 'Halting process...\n' + 'boot line\n'.repeat(20) }), 'crash');
  assert.equal(realms.endKind({ log: '' }), 'crash');
  // A realm: its exit code wins over its log.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'realm-end-'));
  fs.mkdirSync(path.join(dir, 'Royaumes', 'living', 'Logs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Royaumes', 'living', 'Logs', 'world-console.log'), 'Halting process...\n');
  assert.equal(await realms.realmEnd(dir, 'living'), 'shutdown');
  fs.writeFileSync(path.join(dir, 'Royaumes', 'living', 'Logs', '.exit.json'), JSON.stringify({ code: 2 }));
  assert.equal(await realms.realmEnd(dir, 'living'), 'restart');
  fs.writeFileSync(path.join(dir, 'Royaumes', 'living', 'Logs', '.exit.json'), JSON.stringify({ code: null }));
  assert.equal(await realms.realmEnd(dir, 'living'), 'crash');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the CoA world: its exit code from the repack supervisor log, when recent', () => {
  const now = new Date(2026, 10, 11, 23, 0, 0).getTime();
  const log = 'started\nWORLD_EXIT code=1 at=2026-11-11T20:00:00\nWORLD_EXIT code=2 at=2026-11-11T22:58:30\n';
  assert.equal(realms.lastWorldExit(log, now), 2);
  assert.equal(realms.endKind({ code: realms.lastWorldExit(log, now) }), 'restart');
  assert.equal(realms.lastWorldExit('WORLD_EXIT code=0 at=2026-11-11T22:00:00\n', now), undefined); // too old: the log decides
  assert.equal(realms.lastWorldExit('', now), undefined);
});

test('a realm never takes the data folder of CoA: AiPlayerbot.CoaDataDir imposed empty (its own Logs/squidbot)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'realm-datadir-'));
  for (const key of ['living', 'wildcard', 'reborn', 'dawnrise']) {
    const out = await realms.imposedNow(root, key, { id: 5, worldPort: 8559, raPort: 3909 });
    assert.equal(out['playerbots.conf']['AiPlayerbot.CoaDataDir'], '""', key);
  }
});

test('the Settings count of the living server leaves out its starting values, and counts what the player changed', () => {
  const own = JSON.parse(JSON.stringify(realms.livingOwn()));
  assert.ok(Object.values(own).reduce((sum, keys) => sum + Object.keys(keys).length, 0) > 50);
  assert.strictEqual(realms.changedCount('living', own), 0);
  own['playerbots.conf']['AiPlayerbot.CoaLive.Chat.Enable'] = '0';
  own['worldserver.conf'] = { ...own['worldserver.conf'], 'Rate.XP.Kill': '3' };
  assert.strictEqual(realms.changedCount('living', own), 2);
  assert.strictEqual(realms.changedCount('reborn', { 'worldserver.conf': { 'Rate.XP.Kill': '3' } }), 1);
});

test('a setting saved for a running realm is written in its configs at once, so ".reload config" reads it', async () => {
  const net = require('node:net');
  const server = net.createServer().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const root = repack();
    const dir = realmFolder(root, 'reborn', { worldPort: server.address().port });
    const result = await realms.saveSettings(root, 'reborn', [{ file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '200' }]);
    assert.strictEqual(result.running, true);
    assert.strictEqual(value(path.join(dir, 'configs', 'modules', 'playerbots.conf'), 'AiPlayerbot.MaxRandomBots'), '200');
  } finally { server.close(); }
});

test('New bots: the auctions of the realm\'s bots go with them, players\' auctions stay, a player\'s bid is mailed back', () => {
  const text = realms.auctionPurgeSql('living');
  // Only the realm's own databases, one transaction, and the auction house bot by default.
  // Its database selected first: the multi-table DELETEs fail without one (seen on a real MySQL, 13/11).
  assert.match(text, /^USE acore_characters_living;\nSTART TRANSACTION;/);
  // The counts read once each: a temporary table cannot be opened twice in one query (real MySQL, 13/11).
  assert.match(text, /COMMIT;\nSET @purged = .*;\nSELECT COUNT\(\*\), COALESCE\(SUM\(lastbid\), 0\) INTO @refunds, @refunded FROM acore_characters_living\.purge_refund;\nSELECT @purged, @refunds, @refunded;$/);
  assert.ok(!/acore_characters\./.test(text), 'the CoA realm is never touched');
  assert.match(text, /acore_characters_living\.auctionhouse/);
  assert.match(text, /oa\.username LIKE 'RNDLV%' OR oa\.username = 'AHBOT'/);
  // Sellers that no longer exist (an earlier purge) are cleaned too.
  assert.match(text, /o\.guid IS NULL OR oa\.id IS NULL/);
  // The refund: only a player's bid (not a bot, not the house), as an auction mail from its house with the bid.
  assert.match(text, /ba\.username NOT LIKE 'RNDLV%' AND ba\.username <> 'AHBOT'/);
  assert.match(text, /INSERT INTO acore_characters_living\.mail .* SELECT @base \+ ROW_NUMBER\(\) OVER \(ORDER BY id\), 2, 62, 0, houseid, buyguid/);
  assert.match(text, /':4:'/);
  // Unticked: the auction house bot keeps its auctions.
  assert.ok(!/'AHBOT'(?! AND)/.test(realms.auctionPurgeSql('living', { house: false }).split('purge_refund')[0]));
  assert.throws(() => realms.auctionPurgeSql('coa'));
});

test('reset the world: an extra realm only (never CoA), its name typed again, saved whole first, then made new; a copy can be put back', async () => {
  const root = repack();
  const dir = realmFolder(root, 'living', { id: 5, name: 'Malfurion', worldPort: 65511, raPort: 65512, autostart: false });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'playerbots.conf': { 'AiPlayerbot.CoaEconomy.LaunchCurve.Enable': '1' } }));
  fs.writeFileSync(path.join(dir, '.state.json'), '{}');
  fs.mkdirSync(path.join(dir, 'Logs', 'squidbot'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Logs', 'squidbot', 'events.jsonl'), 'old world\n');
  fs.writeFileSync(path.join(dir, 'Logs', 'bot-status.json'), '{}');
  const queries = [];
  const loaded = [];
  const dbs = new Set(['acore_characters_living', 'acore_playerbots_living']);
  let createFails = false;
  let arenaRows = '1';
  const io = {
    sql: async (_root, query) => {
      queries.push(query);
      const shown = /^SHOW DATABASES LIKE '(\w+)'$/.exec(query);
      if (shown) return dbs.has(shown[1]) ? shown[1] : '';
      const dropped = /^DROP DATABASE IF EXISTS (\w+)$/.exec(query);
      if (dropped) dbs.delete(dropped[1]);
      if (/SELECT c\.name, c\.level/.test(query)) return 'Squid World\t12\nSquid Alt\t3';
      if (/SELECT \(SELECT COUNT/.test(query)) return '3234\t21\t2293\t2\t140';
      if (/^SELECT COUNT\(\*\) FROM acore_\w+\.active_arena_season/.test(query)) return arenaRows;
      return '';
    },
    dumpTo: async (_root, database, file) => fs.writeFileSync(file, `-- ${database}\n`),
    loadFrom: async (_root, file) => { loaded.push(path.basename(file)); dbs.add(path.basename(file, '.sql')); },
    create: async (r, key, { name }) => {
      if (createFails) throw new Error('This realm needs a newer CoA Bots.');
      for (const database of ['acore_characters_living', 'acore_playerbots_living']) dbs.add(database);
      fs.writeFileSync(path.join(r, 'Royaumes', key, 'realm.json'), JSON.stringify({ key, id: 5, name, worldPort: 65511, raPort: 65512, autostart: true, created: 'new' }));
    },
  };
  // Never the CoA realm nor another realm.
  await assert.rejects(realms.resetWorld(root, 'coa', { confirmName: 'Conquest of Azeroth', io }), /Only an extra realm/);
  assert.deepEqual([...realms.RESETTABLE].sort(), ['dawnrise', 'living', 'reborn', 'wildcard']);
  const preview = await realms.worldPreview(root, 'living', { io });
  assert.deepStrictEqual(preview, { players: [{ name: 'Squid World', level: 12 }, { name: 'Squid Alt', level: 3 }], bots: 3234, guilds: 21, auctions: 2293, mails: 2, achievements: 140 });
  // The name must be typed again.
  await assert.rejects(realms.resetWorld(root, 'living', { confirmName: 'Malfu', io }), /The name typed is not Malfurion/);
  assert.ok(!queries.some(query => /DROP/.test(query)), 'nothing dropped without the name');
  // CoA's characters database without the rows the world needs to start (after a broken reset, user's bench 24/11):
  // a new world made from it would not start, so nothing is reset.
  arenaRows = '0';
  await assert.rejects(realms.resetWorld(root, 'living', { confirmName: 'Malfurion', io }), /active_arena_season/);
  assert.ok(!queries.some(query => /DROP/.test(query)), 'nothing dropped from an empty source');
  arenaRows = '1';
  const done = await realms.resetWorld(root, 'living', { confirmName: ' malfurion ', io, now: new Date(2026, 10, 13, 1, 2, 3) });
  // Saved whole first: both databases and the folder, with what was erased.
  assert.strictEqual(path.basename(done.backup), 'living-reset-20261113-010203');
  assert.deepStrictEqual(fs.readdirSync(done.backup).sort(), ['Royaumes', 'acore_characters_living.sql', 'acore_playerbots_living.sql', 'backup.json']);
  assert.ok(fs.existsSync(path.join(done.backup, 'Royaumes', 'living', 'Logs', 'squidbot', 'events.jsonl')));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(done.backup, 'backup.json'), 'utf8')).preview.players.length, 2);
  // Then only the realm's own databases dropped, its characters count cleared, its state files gone, made new.
  const drops = queries.filter(query => /DROP DATABASE/.test(query));
  assert.deepStrictEqual(drops, ['DROP DATABASE IF EXISTS acore_characters_living', 'DROP DATABASE IF EXISTS acore_playerbots_living']);
  assert.ok(queries.includes('DELETE FROM acore_auth.realmcharacters WHERE realmid = 5'));
  assert.ok(!queries.filter(query => !/^SELECT COUNT\(\*\) FROM acore_characters\.active_arena_season$/.test(query)).some(query => /acore_characters\b(?!_)|acore_playerbots\b(?!_)/.test(query.replace(/acore_characters_living|acore_playerbots_living/g, ''))), 'the CoA databases are never touched (only read: its startup rows)');
  for (const rel of ['.state.json', path.join('Logs', 'bot-status.json'), path.join('Logs', 'squidbot')]) assert.ok(!fs.existsSync(path.join(dir, rel)), rel);
  // Its settings and its choice to start with the server stay.
  assert.ok(fs.existsSync(path.join(dir, 'settings.json')));
  const fresh = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  assert.deepStrictEqual([fresh.name, fresh.created, fresh.autostart], ['Malfurion', 'new', false]);
  // The saved copy is listed, and put back (the realm as it is now saved first).
  const list = await realms.realmBackups(root, 'living');
  assert.deepStrictEqual(list.map(item => [item.id, item.players]), [['living-reset-20261113-010203', 2]]);
  await assert.rejects(realms.restoreRealm(root, 'living', '..\evil', { io }), /Unknown backup/);
  const back = await realms.restoreRealm(root, 'living', list[0].id, { io, now: new Date(2026, 10, 13, 2, 0, 0) });
  assert.deepStrictEqual(loaded, ['acore_characters_living.sql', 'acore_playerbots_living.sql']);
  assert.strictEqual(path.basename(back.before), 'living-before-restore-20261113-020000');
  assert.ok(fs.existsSync(path.join(dir, 'Logs', 'squidbot', 'events.jsonl')), 'the folder of the copy is back');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8')).created, undefined);
  // A reset stopped half-way (the new realm could not be made): no database left, and Restore still puts the copy back.
  createFails = true;
  await assert.rejects(realms.resetWorld(root, 'living', { confirmName: 'Malfurion', io, now: new Date(2026, 10, 13, 3, 0, 0) }), /newer CoA Bots/);
  assert.strictEqual(dbs.size, 0);
  loaded.length = 0;
  const again = await realms.restoreRealm(root, 'living', 'living-reset-20261113-030000', { io, now: new Date(2026, 10, 13, 3, 5, 0) });
  assert.deepStrictEqual(loaded, ['acore_characters_living.sql', 'acore_playerbots_living.sql']);
  assert.deepStrictEqual(fs.readdirSync(again.before).sort(), ['Royaumes', 'backup.json'], 'nothing to save but the folder');
});

// 13/11: a creation stopped by « Unknown database 'acore_playerbots' » left an empty acore_playerbots_living (and a
// half-made acore_characters_living), which then stopped the bot installer. What this call made is dropped again.
test('a realm creation that fails half-way drops the databases it made, never one that was there before', async () => {
  const root = repack();
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'coa_common.py'), 'MYSQL_DATA_KNOWN = {"acore_characters_living", "acore_playerbots_living"}\n');
  const mysql = fakeMysql();
  mysql.db.copyDump = async (_root, args) => { if (args.includes('acore_playerbots')) throw new Error("mysqldump: Got error: 1049: Unknown database 'acore_playerbots'"); };
  await assert.rejects(realms.create(root, 'living', { db: mysql.db }), /Unknown database/);
  const drops = mysql.statements.filter(query => /^DROP DATABASE/.test(query));
  assert.deepEqual(drops, ['DROP DATABASE IF EXISTS acore_characters_living', 'DROP DATABASE IF EXISTS acore_playerbots_living']);
  // The characters database was already there: only the bots database made by this call goes.
  const again = fakeMysql();
  const sql = again.db.sql;
  again.db.sql = async (r, query) => (/SHOW DATABASES LIKE 'acore_characters_living'/.test(query) ? 'acore_characters_living' : sql(r, query));
  again.db.copyDump = mysql.db.copyDump;
  await assert.rejects(realms.create(root, 'living', { db: again.db }), /Unknown database/);
  assert.deepEqual(again.statements.filter(query => /^DROP DATABASE/.test(query)), ['DROP DATABASE IF EXISTS acore_playerbots_living']);
});

test('reset the world of CoA: name typed again, saved, structure kept, database made again, bot state emptied, its players offline', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-reset-'));
  const fsp = fs.promises;
  const calls = [];
  let seedRows = 'INSERT INTO `updates` VALUES (1);\nINSERT INTO `active_arena_season` VALUES (8,1);\n';
  const io = (structure = 'CREATE TABLE `characters` (guid int);') => ({
    sql: async (_root, query) => { calls.push(`sql ${query}`); if (/^SELECT COUNT\(\*\) FROM/.test(query)) return '1'; if (/table_schema = 'acore_characters'/.test(query)) return 'characters\nupdates\nupdates_include\nactive_arena_season\nworldstates\nmail_server_template'; if (/information_schema/.test(query)) return 'playerbots_random_bots\nplayerbots_coa_trust\nai_playerbot_texts'; if (/SELECT c\.name/.test(query)) return 'Thrall\t60'; if (/SELECT \(SELECT/.test(query)) return '1000\t3\t40\t12\t900'; return ''; },
    dumpArgs: async (_root, args, file) => { calls.push(`dump ${args.join(' ')}`); await fsp.writeFile(file, args.includes('--no-data') ? structure : seedRows); },
    loadFrom: async (_root, file) => { calls.push(`load ${path.basename(file)}`); },
  });
  const backup = async () => { calls.push('backup'); return 'saved.sql.gz'; };
  await assert.rejects(realms.resetCoa(root, { confirmName: 'Other', realmName: 'My Realm - CoA', backup, io: io() }), /name typed is not My Realm/);
  assert.equal(calls.length, 0);
  // No structure saved: nothing is dropped.
  await assert.rejects(realms.resetCoa(root, { confirmName: 'my realm', realmName: 'My Realm - CoA', backup, io: io('') }), /could not be saved/);
  assert.ok(!calls.some(call => /DROP/.test(call)));
  // The rows the world needs to start not saved (active_arena_season, user's bench 24/11): nothing is dropped either.
  calls.length = 0;
  const good = seedRows;
  seedRows = 'INSERT INTO `updates` VALUES (1);\n';
  await assert.rejects(realms.resetCoa(root, { confirmName: 'my realm', realmName: 'My Realm - CoA', backup, io: io() }), /active_arena_season/);
  assert.ok(!calls.some(call => /DROP/.test(call)));
  seedRows = good;
  calls.length = 0;
  // SquidBot's state of the old world (Core\Logs): moved into the reset's folder, the rest of the logs stays.
  await fsp.mkdir(path.join(root, 'Core', 'Logs', 'squidbot'), { recursive: true });
  await fsp.writeFile(path.join(root, 'Core', 'Logs', 'squidbot', 'events.jsonl'), '{}\n');
  await fsp.writeFile(path.join(root, 'Core', 'Logs', 'bot-status.json'), '{}');
  await fsp.writeFile(path.join(root, 'Core', 'Logs', 'Server.log'), 'log');
  const done = await realms.resetCoa(root, { confirmName: ' my realm ', realmName: 'My Realm - CoA', backup, io: io() });
  assert.deepEqual(done.moved, ['Core/Logs/squidbot', 'Core/Logs/bot-status.json']);
  assert.ok(!fs.existsSync(path.join(root, 'Core', 'Logs', 'squidbot')) && !fs.existsSync(path.join(root, 'Core', 'Logs', 'bot-status.json')));
  assert.ok(fs.existsSync(path.join(root, 'Core', 'Logs', 'Server.log')));
  assert.ok(fs.existsSync(path.join(done.structure, 'old-state', 'Core', 'Logs', 'squidbot', 'events.jsonl')));
  // Only the accounts with a character on CoA go offline, before the database is dropped (18/12): not a player on another realm.
  const offline = calls.findIndex(call => /SET a\.online = 0/.test(call) && /SELECT DISTINCT account FROM acore_characters\.characters/.test(call));
  assert.ok(offline >= 0 && offline < calls.findIndex(call => /^sql DROP/.test(call)));
  assert.ok(!calls.some(call => /UPDATE acore_auth\.account SET online = 0/.test(call)));
  const order = calls.map(call => call.split(' ').slice(0, 2).join(' '));
  assert.ok(order.indexOf('backup') < order.findIndex(call => call === 'sql DROP'));
  assert.ok(order.findIndex(call => call === 'sql DROP') < order.indexOf('load acore_characters-structure.sql'));
  assert.ok(order.indexOf('load acore_characters-structure.sql') < order.indexOf('load acore_characters-seed.sql'));
  assert.deepEqual(done.emptied, ['playerbots_random_bots', 'playerbots_coa_trust']);
  assert.ok(calls.includes('sql TRUNCATE TABLE acore_playerbots.playerbots_random_bots'));
  assert.ok(!calls.some(call => /ai_playerbot_texts/.test(call) && /TRUNCATE/.test(call)));
  assert.ok(calls.some(call => /realmcharacters SET numchars = 0 WHERE realmid = 1/.test(call)));
  assert.match(await fsp.readFile(path.join(done.structure, 'acore_characters-seed.sql'), 'utf8'), /^USE `acore_characters`;/);
  assert.deepEqual(done.preview.players, [{ name: 'Thrall', level: 60 }]);
  // Restore of that server backup: SquidBot's old state comes back, the new world's is dropped; another backup: nothing.
  await fsp.mkdir(path.join(root, 'Core', 'Logs', 'squidbot'), { recursive: true });
  await fsp.writeFile(path.join(root, 'Core', 'Logs', 'squidbot', 'new.jsonl'), 'new');
  assert.equal(await realms.restoreCoaState(root, 'other.sql.gz'), null);
  const back = await realms.restoreCoaState(root, 'saved.sql.gz');
  assert.deepEqual(back.put, ['Core/Logs/squidbot', 'Core/Logs/bot-status.json']);
  assert.ok(fs.existsSync(path.join(root, 'Core', 'Logs', 'squidbot', 'events.jsonl')) && !fs.existsSync(path.join(root, 'Core', 'Logs', 'squidbot', 'new.jsonl')));
  assert.deepEqual([realms.sellerOf('AuctionHouseBot.GUIDs = 1234'), realms.sellerOf('AuctionHouseBot.GUIDs = "0"'), realms.sellerOf('')], ['1234', '0', undefined]);
});

// e2e bench 24/11: a reset of the world makes the realm again (create). Without the migrations already done, the forced
// one (Auto-gear at level 60 off) ran again over the player's Self-gear 1-59; the start with the server is kept too.
test('a realm made again by a reset keeps its start with the server and its migrations: the choices of the player stay', async () => {
  for (const keep of [null, { autostart: false, moved: ['launch-premium-0', 'bgsim-3.2', 'at60-off-3.2.2', 'serverfirst-off-3.2.2', 'classic-pack-3.1', 'classic-pack-3.1.6'] }]) {
    const root = repack();
    fs.writeFileSync(path.join(root, 'CoA-Bots', 'coa_common.py'), 'MYSQL_DATA_KNOWN = {"acore_characters_living", "acore_playerbots_living"}\n');
    const dir = path.join(root, 'Royaumes', 'living');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'playerbots.conf': { 'AiPlayerbot.CoaSelfFound': '1', 'AiPlayerbot.CoaSelfFoundMaxLevel': '59', 'AiPlayerbot.MinRandomBots': '200', 'AiPlayerbot.MaxRandomBots': '200' } }));
    await realms.create(root, 'living', { name: 'Malfurion', db: fakeMysql().db, keep });
    await realms.status(root, { live: false }).catch(() => null);
    const own = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))['playerbots.conf'];
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
    if (keep) {
      assert.equal(own['AiPlayerbot.CoaSelfFoundMaxLevel'], '59', 'Self-gear 1-59 stays');
      assert.equal(saved.autostart, false);
      assert.ok(saved.moved.includes('at60-off-3.2.2'));
    } else assert.equal(own['AiPlayerbot.CoaSelfFoundMaxLevel'], '80', 'a realm made new gets the migration');
    assert.equal(own['AiPlayerbot.MaxRandomBots'], '200', 'the population stays');
  }
});

test('worldsRunning: a realm whose world process is alive counts (Dawnrise waits for every realm), a stopped one not', async () => {
  const root = repack();
  assert.deepStrictEqual(await realms.worldsRunning(root), []);
  const dir = realmFolder(root, 'reborn', { name: 'Bronzebeard', worldPort: 1 });
  assert.deepStrictEqual(await realms.worldsRunning(root), []);
  fs.writeFileSync(path.join(dir, '.state.json'), JSON.stringify({ pid: process.pid }));
  assert.deepStrictEqual(await realms.worldsRunning(root), ['Bronzebeard']);
});

test('a world that ends by itself is followed as running while it saves, so its end is seen', () => {
  let state = null;
  const seen = ['stopped', 'starting', 'running', 'starting', 'stopped', 'starting', 'running', 'stopping', 'stopped'].map(now => (state = realms.followed(state, now)));
  assert.deepEqual(seen, ['stopped', 'starting', 'running', 'running', 'stopped', 'starting', 'running', 'stopping', 'stopped']);
});

// 0.6.3 (user 18/12): a file of Royaumes\<key>\configs changed by hand stays at the next start.
test('a key changed by hand in a realm\'s configs becomes its own value; the rest follows CoA; the launcher\'s keys stay its own', async () => {
  const root = repack();
  const dir = realmFolder(root, 'wildcard');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  const coa = path.join(root, 'CoA-Bots', 'Core', 'configs');
  fs.writeFileSync(path.join(coa, 'modules', 'ethereal_bazaar.conf'), '# Ethereal Bazaar\nEtherealBazaar.Enable = 1\nEtherealBazaar.TokenRate = 10\n');
  const bazaar = path.join(dir, 'configs', 'modules', 'ethereal_bazaar.conf');
  const own = () => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  // First start after the update to 0.6.3: a folder without the record is kept aside, nothing is taken.
  fs.mkdirSync(path.join(dir, 'configs', 'modules'), { recursive: true });
  fs.writeFileSync(bazaar, 'EtherealBazaar.Enable = 0\n');
  const first = await realms.writeConfigs(root, 'wildcard', saved);
  assert.strictEqual(first.first, true);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'configs-before-0.6.3', 'modules', 'ethereal_bazaar.conf'), 'utf8'), 'EtherealBazaar.Enable = 0\n');
  assert.strictEqual(value(bazaar, 'EtherealBazaar.Enable'), '1');
  assert.ok(fs.existsSync(path.join(dir, realms.CONFIGS_REF)));
  // Changed by hand: kept, now and at every start, in settings.json.
  fs.writeFileSync(bazaar, fs.readFileSync(bazaar, 'utf8').replace('EtherealBazaar.TokenRate = 10', 'EtherealBazaar.TokenRate = 25'));
  const ws = path.join(dir, 'configs', 'worldserver.conf');
  // A key the launcher sets for this realm (its database) changed by hand: not taken, written again, told in the log.
  fs.writeFileSync(ws, fs.readFileSync(ws, 'utf8').replace(/^CharacterDatabaseInfo.*$/m, 'CharacterDatabaseInfo = "x;1;a;b;acore_characters"') + 'Rate.Drop.Item.Poor = 2\n');
  // A file added by hand: its keys are the player's.
  fs.writeFileSync(path.join(dir, 'configs', 'modules', 'my_module.conf'), 'MyModule.Enable = 1\n');
  const second = await realms.writeConfigs(root, 'wildcard', saved);
  assert.deepStrictEqual(second.taken.sort(), ['ethereal_bazaar.conf EtherealBazaar.TokenRate = 25', 'my_module.conf MyModule.Enable = 1', 'worldserver.conf Rate.Drop.Item.Poor = 2']);
  assert.deepStrictEqual(second.refused, ['worldserver.conf CharacterDatabaseInfo']);
  assert.strictEqual(value(bazaar, 'EtherealBazaar.TokenRate'), '25');
  assert.match(value(ws, 'CharacterDatabaseInfo'), /acore_characters_wildcard"$/);
  assert.strictEqual(own()['ethereal_bazaar.conf']['EtherealBazaar.TokenRate'], '25');
  assert.match(fs.readFileSync(path.join(root, 'logs', 'launcher-realms.log'), 'utf8'), /set by the launcher.*CharacterDatabaseInfo/);
  // A default of CoA changed later: the key not edited follows, the edited one stays.
  fs.writeFileSync(path.join(coa, 'modules', 'ethereal_bazaar.conf'), 'EtherealBazaar.Enable = 0\nEtherealBazaar.TokenRate = 12\n');
  const third = await realms.writeConfigs(root, 'wildcard', saved);
  assert.deepStrictEqual(third.taken, []);
  assert.strictEqual(value(bazaar, 'EtherealBazaar.Enable'), '0');
  assert.strictEqual(value(bazaar, 'EtherealBazaar.TokenRate'), '25');
  // A line commented out or removed by hand is not a value: nothing taken, it follows CoA.
  fs.writeFileSync(bazaar, '# EtherealBazaar.Enable = 0\nEtherealBazaar.TokenRate = 25\n');
  const fourth = await realms.writeConfigs(root, 'wildcard', saved);
  assert.deepStrictEqual(fourth.taken, []);
  assert.strictEqual(value(bazaar, 'EtherealBazaar.Enable'), '0');
  // CoA's own files are never touched.
  assert.strictEqual(fs.readFileSync(path.join(coa, 'modules', 'ethereal_bazaar.conf'), 'utf8'), 'EtherealBazaar.Enable = 0\nEtherealBazaar.TokenRate = 12\n');
});

test('a key of a module file the settings page does not know (EtherealBazaar.*) changed by hand: taken, in settings.json, written again at every start', async () => {
  const root = repack();
  const dir = realmFolder(root, 'living');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'ethereal_bazaar.conf'), 'EtherealBazaar.Enable = 1\nEtherealBazaar.RotationMinHours = 3\n');
  await realms.writeConfigs(root, 'living', saved);
  await realms.writeConfigs(root, 'living', saved);
  const bazaar = path.join(dir, 'configs', 'modules', 'ethereal_bazaar.conf');
  fs.writeFileSync(bazaar, fs.readFileSync(bazaar, 'utf8').replace('RotationMinHours = 3', 'RotationMinHours = 5'));
  const taken = await realms.writeConfigs(root, 'living', saved);
  assert.deepStrictEqual(taken.taken, ['ethereal_bazaar.conf EtherealBazaar.RotationMinHours = 5']);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))['ethereal_bazaar.conf']['EtherealBazaar.RotationMinHours'], '5');
  for (let i = 0; i < 2; i++) { await realms.writeConfigs(root, 'living', saved); assert.strictEqual(value(bazaar, 'EtherealBazaar.RotationMinHours'), '5'); }
  // Put back by hand to CoA's value: no longer pinned, it follows CoA's next default.
  fs.writeFileSync(bazaar, fs.readFileSync(bazaar, 'utf8').replace('RotationMinHours = 5', 'RotationMinHours = 3'));
  const back = await realms.writeConfigs(root, 'living', saved);
  assert.deepStrictEqual([back.taken, back.back], [[], ['ethereal_bazaar.conf EtherealBazaar.RotationMinHours']]);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))['ethereal_bazaar.conf']?.['EtherealBazaar.RotationMinHours'], undefined);
  fs.writeFileSync(path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'ethereal_bazaar.conf'), 'EtherealBazaar.Enable = 1\nEtherealBazaar.RotationMinHours = 4\n');
  await realms.writeConfigs(root, 'living', saved);
  assert.strictEqual(value(bazaar, 'EtherealBazaar.RotationMinHours'), '4');
});

test('a start stopped half-way (error after the copy of CoA) leaves the realm\'s own values intact at the next start', async () => {
  const root = repack();
  const dir = realmFolder(root, 'wildcard');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'playerbots.conf': { 'AiPlayerbot.MinRandomBots': '20', 'AiPlayerbot.MaxRandomBots': '20' } }));
  await realms.writeConfigs(root, 'wildcard', saved);
  const before = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
  // The copy of CoA made, then an error (CharacterDatabaseInfo unreadable): the folder holds CoA's values only.
  const ws = path.join(root, 'CoA-Bots', 'Core', 'configs', 'worldserver.conf');
  const good = fs.readFileSync(ws, 'utf8');
  fs.writeFileSync(ws, good.replace(/^CharacterDatabaseInfo.*$/m, ''));
  await assert.rejects(realms.writeConfigs(root, 'wildcard', saved), /CharacterDatabaseInfo/);
  assert.strictEqual(value(path.join(dir, 'configs', 'modules', 'playerbots.conf'), 'AiPlayerbot.MaxRandomBots'), '500');
  fs.writeFileSync(ws, good);
  const next = await realms.writeConfigs(root, 'wildcard', saved);
  assert.deepStrictEqual([next.taken, next.back], [[], []]);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), before);
  assert.strictEqual(value(path.join(dir, 'configs', 'modules', 'playerbots.conf'), 'AiPlayerbot.MaxRandomBots'), '20');
});

test('a value changed in the realm\'s Settings after an edit by hand of the same key: the page wins', async () => {
  const root = repack();
  const dir = realmFolder(root, 'wildcard');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'playerbots.conf': { 'AiPlayerbot.MaxRandomBots': '20' } }));
  await realms.writeConfigs(root, 'wildcard', saved);
  const bots = path.join(dir, 'configs', 'modules', 'playerbots.conf');
  fs.writeFileSync(bots, fs.readFileSync(bots, 'utf8').replace('AiPlayerbot.MaxRandomBots = 20', 'AiPlayerbot.MaxRandomBots = 40'));
  // Then the page (settings.json) sets 60, the realm still stopped.
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'playerbots.conf': { 'AiPlayerbot.MaxRandomBots': '60' } }));
  const done = await realms.writeConfigs(root, 'wildcard', saved);
  assert.deepStrictEqual(done.taken, []);
  assert.strictEqual(value(bots, 'AiPlayerbot.MaxRandomBots'), '60');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))['playerbots.conf']['AiPlayerbot.MaxRandomBots'], '60');
});

test('0 random bots is a real choice: kept by the realm settings, its configs and its status; empty or invalid falls back', async () => {
  const root = repack();
  const dir = realmFolder(root, 'reborn');
  await realms.saveSettings(root, 'reborn', [{ file: 'playerbots.conf', key: 'AiPlayerbot.MinRandomBots', value: '0' }, { file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '0' }]);
  const own = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))['playerbots.conf'];
  assert.deepStrictEqual([own['AiPlayerbot.MinRandomBots'], own['AiPlayerbot.MaxRandomBots']], ['0', '0']);
  await realms.writeConfigs(root, 'reborn', JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8')));
  const pb = path.join(dir, 'configs', 'modules', 'playerbots.conf');
  assert.strictEqual(value(pb, 'AiPlayerbot.MinRandomBots'), '0');
  assert.strictEqual(value(pb, 'AiPlayerbot.MaxRandomBots'), '0');
  assert.strictEqual((await realms.status(root, { live: false })).realms.find(realm => realm.key === 'reborn').bots, 0);
  // A realm with no value of its own reads CoA's: 0 there is 0 too, not "unknown".
  const other = repack();
  const otherDir = realmFolder(other, 'wildcard');
  await realms.writeConfigs(other, 'wildcard', JSON.parse(fs.readFileSync(path.join(otherDir, 'realm.json'), 'utf8')));
  fs.rmSync(path.join(otherDir, 'settings.json'), { force: true });
  const coaConf = path.join(other, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf');
  fs.writeFileSync(coaConf, fs.readFileSync(coaConf, 'utf8').replace(/= 500/g, '= 0'));
  assert.strictEqual((await realms.status(other, { live: false })).realms.find(realm => realm.key === 'wildcard').bots, 0);
});

test('the wizard reads the bot count as it is: 0 stays 0, empty or invalid gives 500, and 0 is offered', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'wizard.js'), 'utf8');
  const fn = /function wizardBotCount\(text\) \{[\s\S]*?\n\}/.exec(source)[0];
  const wizardBotCount = new Function(`${fn}; return wizardBotCount;`)();
  assert.strictEqual(wizardBotCount('0'), 0);
  assert.strictEqual(wizardBotCount(' 0 '), 0);
  assert.strictEqual(wizardBotCount('750'), 750);
  for (const bad of ['', '  ', 'many', '-5', '1.5', undefined, null]) assert.strictEqual(wizardBotCount(bad), 500, String(bad));
  assert.match(source, /bots: wizardBotCount\(value\('AiPlayerbot\.MaxRandomBots'\)\)/);
  assert.match(source, /new Set\(\[0, 100, 250, 500/);
});

test('the config folder of each realm is built by the launcher: CoA reads CoA-Bots\\Core\\configs, a realm its own configs', () => {
  const root = path.join('D:', 'srv');
  assert.strictEqual(realms.configsFolder(root, 'coa'), path.join(root, 'CoA-Bots', 'Core', 'configs'));
  for (const key of ['wildcard', 'reborn', 'dawnrise', 'living']) assert.strictEqual(realms.configsFolder(root, key), path.join(root, 'Royaumes', key, 'configs'));
  for (const bad of ['', '..', '../..', 'C:\\Windows', '__proto__', 'constructor', 'toString', 'unknown', null, undefined]) assert.strictEqual(realms.configsFolder(root, bad), null, String(bad));
  assert.strictEqual(realms.configsFolder('', 'coa'), null);
});

test('Dungeon Clear on Wildcard, Reborn and Dawnrise (0.6.3): off by default, free to switch on, kept; CoA and Living unchanged', async () => {
  const root = repack();
  const coa = path.join(root, 'CoA-Bots', 'Core', 'configs');
  fs.mkdirSync(path.join(coa, 'modules'), { recursive: true });
  fs.writeFileSync(path.join(coa, 'modules', 'mod_dungeon_clear.conf'), '# Dungeon Clear\nDungeonClear.Enable = 1\n');
  const coaBefore = snapshot(path.join(root, 'CoA-Bots'));
  const overview = { settings: [{ file: 'mod_dungeon_clear.conf', key: 'DungeonClear.Enable', kind: 'bool', value: '1' }] };
  const conf = key => path.join(root, 'Royaumes', key, 'configs', 'modules', 'mod_dungeon_clear.conf');
  for (const key of ['wildcard', 'reborn', 'dawnrise']) {
    const saved = JSON.parse(fs.readFileSync(path.join(realmFolder(root, key), 'realm.json'), 'utf8'));
    // A new realm, or one made before 0.6.3 with no value of its own: 0, never on by surprise.
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(conf(key), 'DungeonClear.Enable'), '0', key);
    let page = await realms.settingsOf(root, key, overview);
    assert.deepStrictEqual([page.settings[0].origin, page.settings[0].value, page.settings[0].experimental], ['own', '0', true], key);
    // Switched on in the realm's Settings: kept at every start (Stop/Start), and after the update marks are read again.
    await realms.saveSettings(root, key, [{ file: 'mod_dungeon_clear.conf', key: 'DungeonClear.Enable', value: '1' }]);
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(conf(key), 'DungeonClear.Enable'), '1', key);
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(conf(key), 'DungeonClear.Enable'), '1', key);
    // Off again by the page, then on BY HAND in the realm's configs: taken, never written back to 0.
    await realms.saveSettings(root, key, [{ file: 'mod_dungeon_clear.conf', key: 'DungeonClear.Enable', value: '0' }]);
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(conf(key), 'DungeonClear.Enable'), '0', key);
    fs.writeFileSync(conf(key), fs.readFileSync(conf(key), 'utf8').replace(/^DungeonClear\.Enable = 0$/m, 'DungeonClear.Enable = 1'));
    const hand = await realms.writeConfigs(root, key, saved);
    assert.deepStrictEqual(hand.refused, [], key);
    assert.strictEqual(value(conf(key), 'DungeonClear.Enable'), '1', key);
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(conf(key), 'DungeonClear.Enable'), '1', key);
    page = await realms.settingsOf(root, key, overview);
    assert.notStrictEqual(page.settings[0].origin, 'mode', key);
  }
  // The CoA realm's files are never touched.
  assert.strictEqual(snapshot(path.join(root, 'CoA-Bots')), coaBefore);
  // Living imposes nothing on it: it follows CoA (on), as before 0.6.3.
  assert.strictEqual(realms.MODES.living.keys['mod_dungeon_clear.conf'], undefined);
  assert.deepStrictEqual(Object.keys(realms.MODES).filter(key => realms.MODES[key].keys['mod_dungeon_clear.conf']), []);
});

test('a Living realm with Dungeon Clear on (it follows CoA) keeps it on after the update to 0.6.3', async () => {
  const root = repack();
  const coa = path.join(root, 'CoA-Bots', 'Core', 'configs');
  fs.mkdirSync(path.join(coa, 'modules'), { recursive: true });
  fs.writeFileSync(path.join(coa, 'modules', 'mod_dungeon_clear.conf'), '# Dungeon Clear\nDungeonClear.Enable = 1\n');
  const dir = realmFolder(root, 'living', { id: 5 });
  // As 0.6.2 left it: no value of its own, no record of the written configs, the folder with 1 (CoA's value).
  fs.mkdirSync(path.join(dir, 'configs', 'modules'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'configs', 'modules', 'mod_dungeon_clear.conf'), 'DungeonClear.Enable = 1\n');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  const conf = path.join(dir, 'configs', 'modules', 'mod_dungeon_clear.conf');
  for (let start = 0; start < 2; start++) {
    await realms.writeConfigs(root, 'living', saved);
    assert.strictEqual(value(conf, 'DungeonClear.Enable'), '1');
  }
  const own = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.strictEqual(own['mod_dungeon_clear.conf']?.['DungeonClear.Enable'], undefined);
});

// 0.6.4 (user 21/12: « le plus simple possible et le plus lisible possible »): a realm's page searches the keys of its
// files with its values, changes them as its own, lists its own values and puts one back to CoA's in one click.
test('a realm\'s own values: keys of its files on its page, its own list, and back to CoA in one click (A-B-C-D)', async () => {
  const root = repack();
  const dir = realmFolder(root, 'reborn');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  const coaConf = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'coa.conf');
  const realmConf = path.join(dir, 'configs', 'modules', 'coa.conf');
  const setCoa = (k, v) => fs.writeFileSync(coaConf, fs.readFileSync(coaConf, 'utf8').replace(new RegExp(`^${k.replace(/\./g, '\\.')}.*$`, 'm'), `${k} = ${v}`));
  fs.appendFileSync(coaConf, 'CoA.CreatureScaling.World.Health = 1.0\nCoA.Other.Raw = 5\n');
  const index = [
    { file: 'coa.conf', key: 'CoA.Other.Raw', value: '5', kind: 'int', locked: '' },
    { file: 'coa.conf', key: 'CoA.ClassModel', value: 'coa', kind: 'quoted', locked: '' },
    { file: 'worldserver.conf', key: 'LogsDir', value: 'C:/x/Core/Logs', kind: 'quoted', locked: '' },
    { file: 'worldserver.conf', key: 'CharacterDatabaseInfo', value: '', kind: 'quoted', locked: 'secret' },
    { file: 'authserver.conf', key: 'LoginDatabaseInfo', value: '', kind: 'quoted', locked: 'secret' },
  ];
  await realms.writeConfigs(root, 'reborn', saved);
  // A: a key changed on CoA's page reaches the realm.
  setCoa('CoA.Other.Raw', '7');
  await realms.writeConfigs(root, 'reborn', saved);
  assert.strictEqual(value(realmConf, 'CoA.Other.Raw'), '7');
  // B: changed by hand in the realm's file: its own value; C: CoA changes later, the realm keeps it.
  fs.writeFileSync(realmConf, fs.readFileSync(realmConf, 'utf8').replace('CoA.Other.Raw = 7', 'CoA.Other.Raw = 9'));
  await realms.writeConfigs(root, 'reborn', saved);
  setCoa('CoA.Other.Raw', '11');
  await realms.writeConfigs(root, 'reborn', saved);
  assert.strictEqual(value(realmConf, 'CoA.Other.Raw'), '9');
  // It shows on the realm's page: in the search (its value, CoA's beside) and in its own list.
  const coaIndex = index.map(entry => (entry.key === 'CoA.Other.Raw' ? { ...entry, value: '11' } : entry));
  const found = await realms.indexOf(root, 'reborn', coaIndex);
  const raw = found.find(entry => entry.key === 'CoA.Other.Raw');
  assert.deepStrictEqual([raw.value, raw.coaValue, raw.origin], ['9', '11', 'own']);
  assert.strictEqual(found.find(entry => entry.key === 'CoA.ClassModel').origin, 'mode');
  assert.strictEqual(found.find(entry => entry.key === 'LogsDir').locked, 'launcher');
  assert.strictEqual(found.find(entry => entry.key === 'CharacterDatabaseInfo').locked, 'secret');
  assert.ok(!found.some(entry => entry.file === 'authserver.conf'), 'a file the realm does not copy is not shown');
  const own = await realms.ownList(root, 'reborn', JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')), {});
  assert.deepStrictEqual(own.find(item => item.key === 'CoA.Other.Raw'), { file: 'coa.conf', key: 'CoA.Other.Raw', value: '9', coaValue: '11' });
  // D: an explained setting set on the realm's page stays when CoA changes (as before).
  await realms.saveSettings(root, 'reborn', [{ file: 'coa.conf', key: 'CoA.CreatureScaling.World.Health', value: '2' }]);
  setCoa('CoA.CreatureScaling.World.Health', '3');
  await realms.writeConfigs(root, 'reborn', saved);
  assert.strictEqual(value(realmConf, 'CoA.CreatureScaling.World.Health'), '2');
  // A key of the files changed on the realm's page: its own; the keys the launcher, the repack or the mode write: refused.
  await realms.saveSettings(root, 'reborn', [{ file: 'coa.conf', key: 'CoA.Other.Raw', value: '13' }], { index: found });
  await assert.rejects(realms.saveSettings(root, 'reborn', [{ file: 'worldserver.conf', key: 'LogsDir', value: '"D:/x"' }], { index: found }), /written by the launcher/);
  await assert.rejects(realms.saveSettings(root, 'reborn', [{ file: 'coa.conf', key: 'CoA.ClassModel', value: 'coa' }], { index: found }), /game mode/);
  await assert.rejects(realms.saveSettings(root, 'reborn', [{ file: 'coa.conf', key: 'CoA.Nothing', value: '1' }], { index: found }), /Unknown setting/);
  await realms.writeConfigs(root, 'reborn', saved);
  assert.strictEqual(value(realmConf, 'CoA.Other.Raw'), '13');
  // Back to CoA's value in one click (the button of the list and of the row): it follows CoA again, now and later.
  await realms.saveSettings(root, 'reborn', [{ file: 'coa.conf', key: 'CoA.Other.Raw', reset: true }, { file: 'coa.conf', key: 'CoA.CreatureScaling.World.Health', reset: true }]);
  await realms.writeConfigs(root, 'reborn', saved);
  assert.strictEqual(value(realmConf, 'CoA.Other.Raw'), '11');
  assert.strictEqual(value(realmConf, 'CoA.CreatureScaling.World.Health'), '3');
  setCoa('CoA.Other.Raw', '15');
  const again = await realms.writeConfigs(root, 'reborn', saved);
  assert.deepStrictEqual(again.taken, []);
  assert.strictEqual(value(realmConf, 'CoA.Other.Raw'), '15');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))['coa.conf']?.['CoA.Other.Raw'], undefined);
});

// User 21/12 (« Et ça pour chaque type de realm »): the same on every realm type the launcher makes, its imposed keys locked.
for (const key of Object.keys(realms.MODES)) {
  test(`${key}: keys of its files on its page, its own list, back to CoA, its imposed keys locked`, async () => {
    const root = repack();
    const dir = realmFolder(root, key, { id: realms.MODES[key].id });
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
    fs.appendFileSync(path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf'), 'AiPlayerbot.RandomBotGuildCount = 20\n');
    await realms.writeConfigs(root, key, saved);
    const lock = await realms.imposedNow(root, key, saved);
    // One key the mode imposes, present in CoA's files (written there if needed), and one free key.
    const [lockFile, lockKeys] = Object.entries(realms.MODES[key].keys).find(([file]) => file !== 'mod_dungeon_clear.conf');
    const lockKey = Object.keys(lockKeys)[0];
    const coaFile = path.join(root, 'CoA-Bots', 'Core', 'configs', lockFile === 'worldserver.conf' ? '' : 'modules', lockFile);
    if (!new RegExp(`^${lockKey.replace(/\./g, '\\.')}\\s*=`, 'm').test(fs.readFileSync(coaFile, 'utf8').toString())) fs.appendFileSync(coaFile, `${lockKey} = 0\n`);
    const index = [
      { file: 'playerbots.conf', key: 'AiPlayerbot.RandomBotGuildCount', value: '20', kind: 'int', locked: '' },
      { file: lockFile, key: lockKey, value: '0', kind: 'text', locked: '' },
      { file: 'worldserver.conf', key: 'WorldServerPort', value: '8085', kind: 'int', locked: '' },
    ];
    const found = await realms.indexOf(root, key, index);
    const imposedRow = found.find(entry => entry.key === lockKey);
    assert.strictEqual(imposedRow.origin, 'mode', `${lockKey} shown locked`);
    assert.strictEqual(imposedRow.value.replace(/^"(.*)"$/, "$1"), String(lock[lockFile][lockKey]).replace(/^"(.*)"$/, "$1"));
    assert.strictEqual(found.find(entry => entry.key === 'WorldServerPort').origin, 'mode', 'its own port is locked');
    await assert.rejects(realms.saveSettings(root, key, [{ file: lockFile, key: lockKey, value: '1' }], { index: found }), /game mode/);
    // A free key: its own value, in its list, then back to CoA's in one click.
    assert.strictEqual(found.find(entry => entry.key === 'AiPlayerbot.RandomBotGuildCount').origin, 'coa');
    await realms.saveSettings(root, key, [{ file: 'playerbots.conf', key: 'AiPlayerbot.RandomBotGuildCount', value: '23' }], { index: found });
    await realms.writeConfigs(root, key, saved);
    const realmBots = path.join(dir, 'configs', 'modules', 'playerbots.conf');
    assert.strictEqual(value(realmBots, 'AiPlayerbot.RandomBotGuildCount'), '23');
    const ownNow = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    const list = await realms.ownList(root, key, ownNow, lock);
    assert.deepStrictEqual(list.find(item => item.key === 'AiPlayerbot.RandomBotGuildCount'), { file: 'playerbots.conf', key: 'AiPlayerbot.RandomBotGuildCount', value: '23', coaValue: '20' });
    assert.ok(!list.some(item => lock[item.file]?.[item.key] !== undefined), 'an imposed key is never in the list');
    await realms.saveSettings(root, key, [{ file: 'playerbots.conf', key: 'AiPlayerbot.RandomBotGuildCount', reset: true }]);
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(realmBots, 'AiPlayerbot.RandomBotGuildCount'), '20');
    assert.strictEqual(value(path.join(dir, 'configs', lockFile === 'worldserver.conf' ? '' : 'modules', lockFile), lockKey), String(lock[lockFile][lockKey]));
  });
}

test('the settings of CoA Bots 3.6.1 on a realm: a list of names is its own, kept at every start, out of bounds refused', async () => {
  const root = repack();
  const dir = realmFolder(root, 'living', { id: 5 });
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
  const file = 'playerbots.conf', key = 'AiPlayerbot.CoaWorld.SimExcludeGuilds', level = 'AiPlayerbot.CoaWorld.LfgBotLevelWindow';
  fs.appendFileSync(path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', file), `${key} = "CoA Guild"\n${level} = 0\n`);
  const typed = 'My Guild, Kel\'Thuzad\'s Own';
  await realms.saveSettings(root, 'living', [{ file, key, value: typed }, { file, key: level, value: '-1' }]);
  await assert.rejects(realms.saveSettings(root, 'living', [{ file, key: level, value: '81' }]), /from -1 to 80/);
  for (let start = 0; start < 2; start++) {
    await realms.writeConfigs(root, 'living', saved);
    const conf = path.join(dir, 'configs', 'modules', file);
    assert.strictEqual(value(conf, key), `"${typed}"`);
    assert.strictEqual(value(conf, level), '-1');
  }
});

test('the bots\' language of the home page (German) reaches every type of realm; a realm\'s own language is kept', async () => {
  const root = repack();
  const conf = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf');
  const KEY = 'AiPlayerbot.BotTextLocale';
  const pick = lang => fs.writeFileSync(conf, `${fs.readFileSync(conf, 'utf8').replace(/^AiPlayerbot\.BotTextLocale.*\n?/m, '').replace(/\n*$/, '\n')}${KEY} = ${lang}\n`);
  for (const key of ['wildcard', 'reborn', 'dawnrise', 'living']) {
    const dir = realmFolder(root, key);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'realm.json'), 'utf8'));
    const copy = path.join(dir, 'configs', 'modules', 'playerbots.conf');
    pick(-1);
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(copy, KEY), '-1', key);
    pick(3);
    // Two starts in a row: the choice stays.
    await realms.writeConfigs(root, key, saved);
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(copy, KEY), '3', key);
    // French set by hand in this realm's own file: kept when the home page changes the language after it.
    fs.writeFileSync(copy, fs.readFileSync(copy, 'utf8').replace(`${KEY} = 3`, `${KEY} = 2`));
    await realms.writeConfigs(root, key, saved);
    pick(0);
    await realms.writeConfigs(root, key, saved);
    assert.strictEqual(value(copy, KEY), '2', key);
    assert.strictEqual(value(conf, KEY), '0', key);
  }
});
