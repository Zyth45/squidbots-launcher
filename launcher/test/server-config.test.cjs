'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const { ServerConfig } = require('../src/server-config.cjs');

const FIXTURE = path.join(__dirname, 'fixtures', 'repack');

async function copyRepack() {
  const root = await tempDir();
  await fsp.cp(FIXTURE, root, { recursive: true });
  return root;
}

test('settings files of a repack with CoA Bots are found, templates first', async () => {
  const config = new ServerConfig(await copyRepack());
  const files = await config.files();
  const world = files.find(file => file.id === 'worldserver.conf');
  assert.equal(world.path, 'Settings/worldserver.conf.template');
  assert.equal(world.dist, 'Core/configs/worldserver.conf.dist');
  assert.equal(files.find(file => file.id === 'playerbots.conf').scope, 'bots');
  const overview = await config.overview();
  const bots = overview.settings.find(setting => setting.key === 'AiPlayerbot.MaxRandomBots');
  assert.match(bots.value, /^\d+$/);
  assert.equal(overview.settings.find(setting => setting.key === 'AiPlayerbot.BroadcastWorldChannelName')?.value.includes('"'), false);
  assert.ok(overview.recipes.some(recipe => recipe.id === 'coa-recommended'));
  // Bloodmage Eternal (Pilote, 13/11): tank in normal dungeons only on new installs; the recommended preset rewrites
  // neither its exclusion nor its dungeon limit.
  const recommended = overview.recipes.find(recipe => recipe.id === 'coa-recommended');
  for (const key of ['AiPlayerbot.CoaExcludedSpecializations', 'AiPlayerbot.CoaTankNormalDungeonOnly']) assert.ok(!Object.hasOwn(recommended.changes, key), key);
});

test('details: documentation from the .dist, secrets never sent, managed keys locked', async () => {
  const config = new ServerConfig(await copyRepack());
  const world = await config.details('worldserver.conf');
  const kill = world.entries.find(entry => entry.key === 'Rate.XP.Kill');
  assert.match(kill.description, /Experience rates/);
  assert.equal(kill.default, '1');
  const login = world.entries.find(entry => entry.key === 'LoginDatabaseInfo');
  assert.equal(login.value, '');
  assert.equal(login.locked, 'secret');
  assert.match(world.entries.find(entry => entry.key === 'MapUpdate.Threads').locked, /CoA Bots/);
  const bots = await config.details('playerbots.conf');
  const secret = bots.entries.find(entry => entry.key === 'PlayerbotsDatabaseInfo');
  assert.equal(secret.value, '');
  assert.equal(JSON.stringify(bots).includes('FIXTURE-SECRET'), false);
  assert.match(bots.entries.find(entry => entry.key === 'AiPlayerbot.RandomBotAutologin').description, /randombot/i);
});

test('save changes one value in place, keeps a backup and records the change', async () => {
  const root = await copyRepack();
  const config = new ServerConfig(root);
  const file = path.join(root, 'CoA-Bots/Core/configs/modules/playerbots.conf');
  const before = fs.readFileSync(file, 'utf8');
  const result = await config.save([
    { file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '42' },
    { file: 'playerbots.conf', key: 'AiPlayerbot.BroadcastWorldChannelName', value: 'Ascension' },
  ]);
  assert.deepEqual(result.written, ['playerbots.conf']);
  const after = fs.readFileSync(file, 'utf8');
  assert.match(after, /^AiPlayerbot\.MaxRandomBots = 42$/m);
  assert.match(after, /^AiPlayerbot\.BroadcastWorldChannelName = "Ascension"$/m);
  assert.equal(after.split('\n').length, before.split('\n').length, 'no line added or removed');
  const backup = path.join(root, '.coa-launcher/config-backups', result.backup, 'CoA-Bots/Core/configs/modules/playerbots.conf');
  assert.equal(fs.readFileSync(backup, 'utf8'), before);
  const recorded = JSON.parse(fs.readFileSync(path.join(root, '.coa-launcher/config-changes.json'), 'utf8'));
  assert.equal(recorded['playerbots.conf|AiPlayerbot.MaxRandomBots'], '42');

  await config.restore(result.backup);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('invalid, secret and managed values are refused and nothing is written', async () => {
  const root = await copyRepack();
  const config = new ServerConfig(root);
  const file = path.join(root, 'CoA-Bots/Core/configs/modules/playerbots.conf');
  const before = fs.readFileSync(file, 'utf8');
  for (const change of [
    { file: 'playerbots.conf', key: 'AiPlayerbot.Enabled', value: 'yes' },
    { file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '10\nAiPlayerbot.Enabled = 0' },
    { file: 'playerbots.conf', key: 'PlayerbotsDatabaseInfo', value: 'x' },
    { file: 'worldserver.conf', key: 'MapUpdate.Threads', value: '4' },
    { file: '../../evil.conf', key: 'A', value: '1' },
  ]) {
    await assert.rejects(config.save([{ file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '12' }, change]));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('recorded changes are carried to an upgraded repack', async () => {
  const oldRoot = await copyRepack();
  const newRoot = await copyRepack();
  await new ServerConfig(oldRoot).save([{ file: 'worldserver.conf', key: 'Rate.XP.Kill', value: '3' }, { file: 'playerbots.conf', key: 'AiPlayerbot.BroadcastWorldChannelName', value: 'Monde' }]);
  const result = await new ServerConfig(oldRoot).carryTo(newRoot);
  assert.deepEqual(result.applied.sort(), ['AiPlayerbot.BroadcastWorldChannelName', 'Rate.XP.Kill']);
  assert.match(fs.readFileSync(path.join(newRoot, 'Settings/worldserver.conf.template'), 'utf8'), /^Rate\.XP\.Kill\s*=\s*3$/m);
  assert.match(fs.readFileSync(path.join(newRoot, 'CoA-Bots/Core/configs/modules/playerbots.conf'), 'utf8'), /^AiPlayerbot\.BroadcastWorldChannelName = "Monde"$/m);
});

test('a recorded change the file no longer holds is never carried nor exported (audit 18/11)', async () => {
  const oldRoot = await copyRepack();
  const newRoot = await copyRepack();
  const bots = path.join(oldRoot, 'CoA-Bots/Core/configs/modules/playerbots.conf');
  await new ServerConfig(oldRoot).save([{ file: 'playerbots.conf', key: 'AiPlayerbot.RandomBotAutologin', value: '0' }, { file: 'worldserver.conf', key: 'Rate.XP.Kill', value: '3' }]);
  // The file put back by hand (or a backup, an update): the record says 0, the file says 1 again.
  fs.writeFileSync(bots, fs.readFileSync(bots, 'utf8').replace(/^AiPlayerbot\.RandomBotAutologin = 0$/m, 'AiPlayerbot.RandomBotAutologin = 1'));
  const recorded = await new ServerConfig(oldRoot).recorded();
  assert.deepEqual(recorded.find(item => item.key === 'AiPlayerbot.RandomBotAutologin')?.value, '1');
  const profile = await new ServerConfig(oldRoot).profile();
  assert.ok(!profile.some(item => item.key === 'AiPlayerbot.RandomBotAutologin' && item.value === '0'));
  await new ServerConfig(oldRoot).carryTo(newRoot);
  assert.match(fs.readFileSync(path.join(newRoot, 'CoA-Bots/Core/configs/modules/playerbots.conf'), 'utf8'), /^AiPlayerbot\.RandomBotAutologin = 1$/m);
  assert.match(fs.readFileSync(path.join(newRoot, 'Settings/worldserver.conf.template'), 'utf8'), /^Rate\.XP\.Kill\s*=\s*3$/m);
});

test('a reinstall carries the values changed by hand, never a shipped default nor a path of the old folder', async () => {
  const oldRoot = await copyRepack();
  const newRoot = await copyRepack();
  const bots = 'CoA-Bots/Core/configs/modules/playerbots.conf';
  const edit = (root, relative, from, to) => { const file = path.join(root, relative); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(from, to)); };
  edit(oldRoot, bots, /^AiPlayerbot\.RandomBotAutologin = 1$/m, 'AiPlayerbot.RandomBotAutologin = 0');
  edit(oldRoot, 'Settings/worldserver.conf.template', /^Rate\.XP\.Kill\s*=\s*1$/m, 'Rate.XP.Kill = 5');
  edit(oldRoot, 'Settings/worldserver.conf.template', /^LogsDir = "@LOGS@"$/m, `LogsDir = "${oldRoot.split(path.sep).join('/')}/Logs"`);
  // A default the new version changed: the old file still has the old default, the new one keeps its own.
  edit(newRoot, bots, /^AiPlayerbot\.AddClassAccountPoolSize = 50$/m, 'AiPlayerbot.AddClassAccountPoolSize = 60');
  edit(newRoot, `${bots}.dist`, /^AiPlayerbot\.AddClassAccountPoolSize = 50$/m, 'AiPlayerbot.AddClassAccountPoolSize = 60');
  const other = await new ServerConfig(oldRoot).carryEdits(newRoot);
  assert.ok(other.applied.includes('AiPlayerbot.RandomBotAutologin'));
  assert.ok(!other.applied.includes('Rate.XP.Kill'), 'templates only between installs of the same release');
  const same = await new ServerConfig(oldRoot).carryEdits(newRoot, { sameRelease: true });
  assert.deepEqual(same.applied, ['Rate.XP.Kill']);
  const ws = fs.readFileSync(path.join(newRoot, 'Settings/worldserver.conf.template'), 'utf8');
  assert.match(ws, /^Rate\.XP\.Kill\s*=\s*5$/m);
  assert.match(ws, /^LogsDir = "@LOGS@"$/m);
  const pb = fs.readFileSync(path.join(newRoot, bots), 'utf8');
  assert.match(pb, /^AiPlayerbot\.RandomBotAutologin = 0$/m);
  assert.match(pb, /^AiPlayerbot\.AddClassAccountPoolSize = 60$/m);
  assert.ok(!fs.existsSync(path.join(newRoot, '.coa-launcher/config-changes.json')), 'hand edits are not recorded as launcher changes');
});

test('a newer setting absent from the file shows its default, and its line is written only when changed', async () => {
  const root = await copyRepack();
  const file = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf');
  const before = await fsp.readFile(file, 'utf8');
  const config = new ServerConfig(root);
  const overview = await config.overview();
  const percent = overview.settings.find(setting => setting.key === 'AiPlayerbot.RandomBotTransmogPercent');
  assert.equal(percent.value, '50');
  assert.deepEqual(percent.offWhen, { key: 'CoA.CollectionsForBots', values: ['2'] });
  assert.equal(await fsp.readFile(file, 'utf8'), before);
  await config.save([{ file: 'playerbots.conf', key: 'AiPlayerbot.RandomBotTransmogPercent', value: '30' }, { file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '77' }]);
  const after = await fsp.readFile(file, 'utf8');
  assert.equal(after.match(/^AiPlayerbot\.RandomBotTransmogPercent = 30$/gm).length, 1);
  assert.equal(after.includes('RandomBotTransmogCosmeticSets'), false);
  await config.save([{ file: 'playerbots.conf', key: 'AiPlayerbot.RandomBotTransmogPercent', value: '40' }]);
  assert.equal((await fsp.readFile(file, 'utf8')).match(/RandomBotTransmogPercent/g).length, 1);
  await assert.rejects(config.save([{ file: 'playerbots.conf', key: 'AiPlayerbot.NotInTheCatalog', value: '1' }]), /Not found/);
});

test('instances per hour: the value of worldserver.conf is shown, and only a change of the player writes it', async () => {
  const root = await copyRepack();
  const file = path.join(root, 'Settings', 'worldserver.conf.template');
  const before = await fsp.readFile(file, 'utf8');
  const config = new ServerConfig(root);
  const setting = (await config.overview()).settings.find(item => item.key === 'AccountInstancesPerHour');
  assert.equal(setting.value, '5');
  assert.equal(setting.absent, undefined);
  assert.equal(await fsp.readFile(file, 'utf8'), before);
  await config.save([{ file: 'worldserver.conf', key: 'AccountInstancesPerHour', value: '30' }]);
  const after = await fsp.readFile(file, 'utf8');
  assert.equal(after.match(/^AccountInstancesPerHour = 30$/gm).length, 1);
  assert.equal(after.replace('AccountInstancesPerHour = 30', 'AccountInstancesPerHour = 5'), before);
});

test('the 2.9.5 switches: shown at their default when an older conf lacks them, written only when changed', async () => {
  const root = await copyRepack();
  const dw = path.join(root, 'Core', 'configs', 'modules', 'destiny_weaver.conf');
  await fsp.mkdir(path.dirname(dw), { recursive: true });
  const dwBefore = 'DestinyWeaver.Scaling.DungeonIds = "36,43"\r\n';
  await fsp.writeFile(dw, dwBefore);
  const bots = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'playerbots.conf');
  const botsBefore = await fsp.readFile(bots, 'utf8');
  const coa = path.join(root, 'Settings', 'coa.conf.template');
  const coaBefore = 'CoA.MaxRidingFromStart = 1\r\n';
  await fsp.writeFile(coa, coaBefore);
  const config = new ServerConfig(root);
  const settings = (await config.overview()).settings;
  for (const key of ['DestinyWeaver.Scaling.LfgOnly', 'AiPlayerbot.AutoPickTalentsAltBots', 'CoA.LegacyMountFlight']) {
    const setting = settings.find(item => item.key === key);
    assert.equal(setting.value, '0', key);
  }
  assert.equal(settings.find(item => item.key === 'CoA.DayNightSpeed').value, '1');
  assert.equal(settings.find(item => item.key === 'AiPlayerbot.LootNeedRollLevel').value, '1');
  assert.equal(await fsp.readFile(dw, 'utf8'), dwBefore);
  assert.equal(await fsp.readFile(bots, 'utf8'), botsBefore);
  await config.save([{ file: 'destiny_weaver.conf', key: 'DestinyWeaver.Scaling.LfgOnly', value: '1' }]);
  const after = await fsp.readFile(dw, 'utf8');
  assert.ok(after.startsWith(dwBefore));
  assert.equal(after.match(/^DestinyWeaver\.Scaling\.LfgOnly = 1\r?$/gm).length, 1);
  assert.equal(await fsp.readFile(bots, 'utf8'), botsBefore);
  assert.equal(await fsp.readFile(coa, 'utf8'), coaBefore);
  await config.save([{ file: 'playerbots.conf', key: 'AiPlayerbot.LootNeedRollLevel', value: '2' }]);
  const botsAfter = await fsp.readFile(bots, 'utf8');
  assert.equal(botsAfter, botsBefore.replace('AiPlayerbot.LootNeedRollLevel = 1', 'AiPlayerbot.LootNeedRollLevel = 2'));
  assert.equal(botsAfter.match(/^AiPlayerbot\.LootNeedRollLevel = 2\r?$/gm).length, 1);
});

test('3.2.2: the battleground results kept, once per server; a value set by the player is never undone', async () => {
  const KEY = /^Battleground\.StoreStatistics\.Enable = (\d)\r?$/m;
  const template = root => path.join(root, 'Settings', 'worldserver.conf.template');
  // 0 from the .dist: turned on once, only this line, a copy kept and logged.
  const root = await copyRepack();
  const before = await fsp.readFile(template(root), 'utf8');
  const config = new ServerConfig(root);
  assert.equal(await config.storeStatisticsOnce(), true);
  const after = await fsp.readFile(template(root), 'utf8');
  assert.equal(after, before.replace('Battleground.StoreStatistics.Enable = 0', 'Battleground.StoreStatistics.Enable = 1'));
  assert.match(await fsp.readFile(path.join(root, 'logs', 'launcher-config.log'), 'utf8'), /StoreStatistics\.Enable 0 -> 1/);
  assert.ok(!Object.hasOwn((await config.recorded()).reduce((all, item) => ({ ...all, [item.key]: 1 }), {}), 'Battleground.StoreStatistics.Enable'));
  // The player turns it off again: it stays off.
  await config.save([{ file: 'worldserver.conf', key: 'Battleground.StoreStatistics.Enable', value: '0' }]);
  assert.equal(await config.storeStatisticsOnce(), false);
  assert.equal(KEY.exec(await fsp.readFile(template(root), 'utf8'))[1], '0');
  // Carried to a new folder with the player's 0 and the marker: not undone there either.
  const next = await copyRepack();
  await config.carryTo(next);
  assert.equal(await new ServerConfig(next).storeStatisticsOnce(), false);
  assert.equal(KEY.exec(await fsp.readFile(template(next), 'utf8'))[1], '0');
  // A 0 the player chose through the launcher before this update is kept, and marked.
  const chosen = await copyRepack();
  await new ServerConfig(chosen).save([{ file: 'worldserver.conf', key: 'Battleground.StoreStatistics.Enable', value: '1' }]);
  await new ServerConfig(chosen).save([{ file: 'worldserver.conf', key: 'Battleground.StoreStatistics.Enable', value: '0' }]);
  assert.equal(await new ServerConfig(chosen).storeStatisticsOnce(), false);
  assert.equal(KEY.exec(await fsp.readFile(template(chosen), 'utf8'))[1], '0');
  assert.ok(JSON.parse(await fsp.readFile(path.join(chosen, '.coa-launcher', 'once.json'), 'utf8'))['bg-store-statistics-3.2.2']);
});

test('a UTF-8 BOM is removed from the .conf files only, bytes after it unchanged, a copy kept and logged', async () => {
  const root = await copyRepack();
  const file = path.join(root, 'Core', 'configs', 'modules', 'bom-test.conf');
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const body = Buffer.from('Some.Key = "été"\r\nOther = 1\r\n', 'utf8');
  await fsp.writeFile(file, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), body]));
  const config = new ServerConfig(root);
  assert.deepEqual(await config.removeBoms(), ['Core/configs/modules/bom-test.conf']);
  assert.ok((await fsp.readFile(file)).equals(body));
  const backups = await fsp.readdir(path.join(root, '.coa-launcher', 'config-backups'));
  const kept = await fsp.readFile(path.join(root, '.coa-launcher', 'config-backups', backups[0], 'Core', 'configs', 'modules', 'bom-test.conf'));
  assert.equal(kept[0], 0xEF);
  assert.match(await fsp.readFile(path.join(root, 'logs', 'launcher-config.log'), 'utf8'), /BOM removed.*bom-test\.conf/);
  assert.deepEqual(await config.removeBoms(), []);
});

test('the old "llm" group (BotMinds.*) shows only when the installed .dist knows its keys; the file is left as it is', async () => {
  const root = await copyRepack();
  const file = path.join(root, 'CoA-Bots', 'Core', 'configs', 'modules', 'mod_bot_minds.conf');
  const text = 'BotMinds.Enable = 1\nBotMinds.Model = "old"\n';
  await fsp.writeFile(file, text);
  const config = new ServerConfig(root);
  const llm = async () => (await config.overview()).settings.filter(setting => setting.group === 'llm').map(setting => setting.key);
  assert.deepEqual(await llm(), []);
  await fsp.writeFile(`${file}.dist`, 'BotMinds.Enable = 0\n');
  assert.deepEqual(await llm(), ['BotMinds.Enable']);
  assert.equal(await fsp.readFile(file, 'utf8'), text);
});

// Discord report (05/12): a new server (Base 3.4.2) has a Settings\coa.conf.template of 43 keys out of 259. The 11
// catalogued CoA.* settings it lacks (creature difficulty, Callboard cache, collections for bots) are shown at the
// value the core takes without them (its own default, not the .dist: CreatureScaling.Enable is 1 there, 0 in the
// core), and a change adds its line to the template (manage.py and coa_bots.py copy it on at every start).
test('CoA.* settings absent from a new template are shown at the core default and added when changed', async () => {
  const root = await tempDir();
  await fsp.mkdir(path.join(root, 'Settings'), { recursive: true });
  await fsp.mkdir(path.join(root, 'Core', 'configs', 'modules'), { recursive: true });
  await fsp.writeFile(path.join(root, 'Settings', 'coa.conf.template'), 'HighRisk.Losses = 0\n');
  await fsp.writeFile(path.join(root, 'Core', 'configs', 'modules', 'coa.conf'), 'HighRisk.Losses = 0\n');
  await fsp.writeFile(path.join(root, 'Core', 'configs', 'modules', 'coa.conf.dist'), 'HighRisk.Losses = 0\nCoA.CreatureScaling.Enable = 1\n');
  const config = new ServerConfig(root);
  const overview = await config.overview();
  const shown = key => overview.settings.find(setting => setting.key === key)?.value;
  for (const key of ['CoA.CreatureScaling.Enable', 'CoA.CreatureScaling.World.Health', 'CoA.CreatureScaling.Dungeon.Health', 'CoA.CreatureScaling.Raid.Health', 'CoA.CreatureScaling.World.Damage', 'CoA.CreatureScaling.Dungeon.Damage', 'CoA.CreatureScaling.Raid.Damage', 'Ascension.CallboardCache.CachePoints', 'Ascension.CallboardCache.GoldMin', 'Ascension.CallboardCache.GoldMax', 'CoA.CollectionsForBots']) assert.ok(shown(key) !== undefined, key);
  assert.equal(shown('CoA.CreatureScaling.Enable'), '0');
  assert.equal(shown('HighRisk.Losses'), '0');
  await config.save([{ file: 'coa.conf', key: 'CoA.CreatureScaling.Enable', value: '1' }, { file: 'coa.conf', key: 'CoA.CreatureScaling.Dungeon.Health', value: '3.1' }]);
  const template = fs.readFileSync(path.join(root, 'Settings', 'coa.conf.template'), 'utf8');
  assert.match(template, /^CoA\.CreatureScaling\.Enable = 1$/m);
  assert.match(template, /^CoA\.CreatureScaling\.Dungeon\.Health = 3\.1$/m);
  assert.match(template, /^HighRisk\.Losses = 0$/m);
  assert.equal((await config.overview()).settings.find(setting => setting.key === 'CoA.CreatureScaling.Enable').value, '1');
  await assert.rejects(config.save([{ file: 'coa.conf', key: 'CoA.NoSuchKey', value: '1' }]), /Not found/);
});

// 0.6.2: coa_bots.py copies a module file of the repack over the bot server's only when that one starts with « # Copied
// from ». Until 0.6.1 the launcher wrote the repack's only: with the bots, the change had no effect.
test('a module file the bot server keeps as its own is the one read and written, the repack\'s follows', async () => {
  const root = await copyRepack();
  const bots = path.join(root, 'CoA-Bots/Core/configs/modules/mod_dungeon_clear.conf');
  const core = path.join(root, 'Core/configs/modules/mod_dungeon_clear.conf');
  const text = value => `[worldserver]\r\n# fill\r\nDungeonClear.BgQueueFill.Enable = ${value}\r\n`;
  await fsp.mkdir(path.dirname(bots), { recursive: true });
  await fsp.mkdir(path.dirname(core), { recursive: true });
  await fsp.writeFile(bots, text(1));
  await fsp.writeFile(core, text(0));
  const config = new ServerConfig(root);
  const shown = async () => (await config.overview()).settings.find(setting => setting.key === 'DungeonClear.BgQueueFill.Enable').value;
  const change = value => config.save([{ file: 'mod_dungeon_clear.conf', key: 'DungeonClear.BgQueueFill.Enable', value }]);
  assert.equal(await shown(), '1', 'the value the bot server reads');
  await change('0');
  const saved = await change('1');
  assert.deepEqual(saved.written, ['mod_dungeon_clear.conf']);
  assert.equal(fs.readFileSync(bots, 'utf8'), text(1));
  assert.equal(fs.readFileSync(core, 'utf8'), text(1));
  await config.restore(saved.backup);
  assert.equal(fs.readFileSync(bots, 'utf8'), text(0));
  assert.equal(fs.readFileSync(core, 'utf8'), text(0));
  // A setting the file has no line for yet: one line in each.
  await config.save([{ file: 'mod_dungeon_clear.conf', key: 'DungeonClear.DungeonQueueFill.Enable', value: '1' }]);
  for (const file of [bots, core]) assert.equal(fs.readFileSync(file, 'utf8').match(/DungeonQueueFill\.Enable = 1/g).length, 1);
});

test('a module file copied from the repack at every start is edited at its source only', async () => {
  const root = await copyRepack();
  const bots = path.join(root, 'CoA-Bots/Core/configs/modules/mod_dungeon_clear.conf');
  const core = path.join(root, 'Core/configs/modules/mod_dungeon_clear.conf');
  const copied = '# Copied from the repack\'s Core\\configs\\modules by CoA-Bots\\coa_bots.py at every start.\nDungeonClear.BgQueueFill.Enable = 0\n';
  await fsp.mkdir(path.dirname(bots), { recursive: true });
  await fsp.mkdir(path.dirname(core), { recursive: true });
  await fsp.writeFile(bots, copied);
  await fsp.writeFile(core, 'DungeonClear.BgQueueFill.Enable = 0\n');
  await new ServerConfig(root).save([{ file: 'mod_dungeon_clear.conf', key: 'DungeonClear.BgQueueFill.Enable', value: '1' }]);
  assert.equal(fs.readFileSync(core, 'utf8'), 'DungeonClear.BgQueueFill.Enable = 1\n');
  assert.equal(fs.readFileSync(bots, 'utf8'), copied);
});
