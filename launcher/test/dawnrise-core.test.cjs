'use strict';
// 0.6.1: CoA Bots 3.5.1 has Dawnrise Island in its core (mod-azzar-faire, spawns from 13000000). The launcher never
// switches the component there, never runs its SQL, and once takes out what the component left.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dawnrise = require('../src/dawnrise.cjs');
const SPAWNS = require('../src/data/dawnrise-spawns.json');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dawnrise-core-'));
function write(root, files) { for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); } }
const server = (version, extra = {}) => {
  const root = tmp();
  write(root, {
    'CoA-Bots/release.json': `﻿${JSON.stringify({ version })}`,
    'CoA-Bots/Core/configs/modules/mod_ale.conf': '[worldserver]\nALE.Enabled = 1\n',
    'CoA-Bots/Core/lua_scripts/dawnrise/azzar-duck-hunt.lua': '-- duck',
    [`${dawnrise.MODULE_DIR}/VERSION`]: '1.0.1\n',
    [`${dawnrise.MODULE_DIR}/sql/world/dawnrise-install.sql`]: 'USE acore_world;\nINSERT island;\n',
    [`${dawnrise.MODULE_DIR}/sql/world/dawnrise-uninstall.sql`]: 'USE acore_world;\nDELETE island;\n',
    [`${dawnrise.MODULE_DIR}/sql/characters/dawnrise-evacuate.sql`]: 'USE acore_characters;\nUPDATE characters;\n',
    [`${dawnrise.MODULE_DIR}/lua_scripts/dawnrise/azzar-duck-hunt.lua`]: '-- duck',
    [`${dawnrise.MMAPS_KEEP}/9093150.mmtile`]: 'repack 3.4',
    [`${dawnrise.MMAPS_KEEP}/added.json`]: '[]',
    'Data/mmaps/9093150.mmtile': 'island',
    ...extra,
  });
  return root;
};
// mysql.exe and mysqldump.exe stand-ins: the SQL received is kept, the dump writes its --result-file. Counts: the
// creature and gameobject tables lose what the migration SQL names.
function fakeBackup(root, { fail = false } = {}) {
  const log = path.join(root, 'mysql-log');
  fs.mkdirSync(log, { recursive: true });
  const script = path.join(root, 'fake.cjs');
  fs.writeFileSync(script, `const [out, tool, fail, ...args] = process.argv.slice(2); const file = args.find(a => a.startsWith('--result-file='));
if (tool === 'mysqldump.exe') { require('fs').writeFileSync(file.slice(14), '-- dump ' + args.slice(-5).join(' ')); return; }
let s = ''; process.stdin.on('data', d => s += d).on('end', () => { require('fs').writeFileSync(out, s); if (fail === '1') { process.stderr.write('ERROR 1213: Deadlock'); process.exit(1); } });`);
  let n = 0;
  let creatures = 158259 + 615;
  return {
    root, folder: path.join(root, 'Backups'),
    runs: () => fs.readdirSync(log).sort().map(name => fs.readFileSync(path.join(log, name), 'utf8')),
    client: (tool, args) => [process.execPath, [script, path.join(log, `${String(++n).padStart(4, '0')}.sql`), tool, fail ? '1' : '0', ...args]],
    ready: async () => {},
    create: async ({ label }) => ({ name: label }),
    databases: async () => ['acore_world', 'acore_characters'],
    query: async sql => {
      const done = fs.readdirSync(log).some(name => /Dawnrise|DELETE c FROM/.test(fs.readFileSync(path.join(log, name), 'utf8'))) && !fail;
      if (/FROM acore_world.`creature`/.test(sql)) return [String(done ? creatures - 600 : creatures)];
      if (/FROM acore_world.`gameobject`/.test(sql)) return [String(done ? 1000 - 124 : 1000)];
      return ['0'];
    },
  };
}

test('the list of what the component placed: its own guids only, below the core (13000000), the 15 CoA rows', () => {
  assert.equal(SPAWNS.creature.length, 615);
  assert.equal(SPAWNS.gameobject.length, 124);
  for (const [guid, entry, map] of [...SPAWNS.creature, ...SPAWNS.gameobject]) {
    assert.ok(Number.isInteger(guid) && guid >= 9998600 && guid < 13000000, `guid ${guid}`);
    assert.ok(Number.isInteger(entry) && entry > 0 && Number.isInteger(map), `${guid}`);
  }
  assert.equal(SPAWNS.coaCreatures.length, 15);
  assert.deepEqual(SPAWNS.coaCreatures.map(row => row.guid), [12101022, 12101023, 12101024, 12101025, 12101026, 12101027, 12101030, 12101031, 12101032, 12101033, 12101034, 12101035, 12101036, 12101037, 12101038]);
  assert.ok(SPAWNS.coaCreatures.every(row => row.map !== 909), 'the CoA rows are not on the island');
});

test('the migration SQL: one transaction, each spawn by guid + entry + map, never a range, never a core guid', () => {
  const sql = dawnrise.coreMigrationSql();
  const lines = sql.trim().split('\n');
  assert.deepEqual([lines[0], lines[1], lines.at(-1)], ['USE `acore_world`;', 'START TRANSACTION;', 'COMMIT;']);
  assert.doesNotMatch(sql, /BETWEEN|>=|<=|[^-]>\s*\d|<\s*\d/, 'no range');
  for (const guid of sql.match(/\d{7,}/g)) assert.ok(Number(guid) < 13000000, `guid ${guid}`);
  assert.ok(sql.includes('(9998600,372032,909)'));
  // Per-spawn rows before the spawns they hang on.
  const order = ['DELETE a FROM `creature_addon`', 'DELETE s FROM `smart_scripts` s JOIN `creature`', 'DELETE c FROM `creature`', 'DELETE a FROM `gameobject_addon`', 'DELETE s FROM `smart_scripts` s JOIN `gameobject`', 'DELETE g FROM `gameobject`', 'INSERT IGNORE INTO `creature`'];
  const at = order.map(text => sql.indexOf(text));
  assert.ok(at.every((value, i) => value > 0 && (i === 0 || value > at[i - 1])), JSON.stringify(at));
  assert.match(sql, /'Kire\\'velai \(Forgotten Avatar final guardian\)'/);
});

test('core 3.5.1: status says « in the server », no switch, no proposal; on, off and the uninstall are refused', async () => {
  const root = server('3.5.1');
  assert.equal(dawnrise.coreProvides(root), true);
  assert.equal(dawnrise.coreProvides(server('3.5.0')), false);
  assert.equal(dawnrise.coreProvides(server('3.6')), true);
  assert.equal(dawnrise.coreProvides(server('3.5.1-beta')), true);
  const s = await dawnrise.status(root, { offer: { version: '1.0.2', size: 1 } });
  assert.deepEqual([s.core, s.coreFrom, s.available, s.enabled, s.download, s.coreDone], [true, '3.5.1', false, false, null, false]);
  const backup = fakeBackup(root);
  await assert.rejects(dawnrise.enable(root, backup), /part of this server since CoA Bots 3\.5\.1/);
  await assert.rejects(dawnrise.disable(root, backup), /part of this server since CoA Bots 3\.5\.1/);
  await assert.rejects(dawnrise.runFile(backup, path.join(root, dawnrise.MODULE_DIR, 'sql/world/dawnrise-uninstall.sql'), 'acore_world'), /uninstall is refused/);
  assert.equal(backup.runs().length, 0, 'no SQL ran');
});

test('core 3.5.1, the island was on: once, a dump, the spawns out in one transaction, Lua out, ALE off, kept mmaps dropped, MPQ untouched', async () => {
  const root = server('3.5.1');
  const backup = fakeBackup(root);
  const done = await dawnrise.migrateToCore(root, backup);
  assert.deepEqual([done.creature, done.gameobject, done.lua], [600, 124, 1]);
  const runs = backup.runs();
  assert.equal(runs.length, 1, 'one SQL run');
  assert.equal(runs[0], dawnrise.coreMigrationSql());
  const dump = fs.readdirSync(path.join(root, 'Backups'));
  assert.equal(dump.length, 1);
  assert.match(dump[0], /^before-dawnrise-core-\d{8}-\d{6}\.sql$/);
  assert.equal(done.backup, dump[0]);
  assert.match(fs.readFileSync(path.join(root, 'Backups', dump[0]), 'utf8'), /creature creature_addon gameobject gameobject_addon smart_scripts/);
  assert.ok(!fs.existsSync(path.join(root, dawnrise.LUA_TARGET)), 'the mini-games of the component are gone');
  assert.match(fs.readFileSync(path.join(root, dawnrise.ALE_CONF), 'utf8'), /ALE\.Enabled = 0/);
  assert.ok(!fs.existsSync(path.join(root, dawnrise.MMAPS_KEEP)), 'the 3.4 mmaps it kept are dropped');
  assert.equal(fs.readFileSync(path.join(root, 'Data/mmaps/9093150.mmtile'), 'utf8'), 'island', 'nothing put back over the server\'s mmaps');
  assert.ok(fs.existsSync(path.join(root, dawnrise.MODULE_DIR, 'VERSION')), 'the component folder stays');
  assert.equal((await dawnrise.status(root)).coreDone, true);
  // Once.
  assert.equal(await dawnrise.migrateToCore(root, backup), null);
  assert.equal(backup.runs().length, 1);
});

test('core 3.5.1: other Lua scripts keep ALE on; a server below 3.5.1 is never migrated', async () => {
  const root = server('3.5.2', { 'CoA-Bots/Core/lua_scripts/other.lua': '-- mine' });
  await dawnrise.migrateToCore(root, fakeBackup(root));
  assert.match(fs.readFileSync(path.join(root, dawnrise.ALE_CONF), 'utf8'), /ALE\.Enabled = 1/);
  assert.ok(fs.existsSync(path.join(root, 'CoA-Bots/Core/lua_scripts/other.lua')));
  const old = server('3.5.0');
  const backup = fakeBackup(old);
  assert.equal(await dawnrise.migrateToCore(old, backup), null);
  assert.equal(backup.runs().length, 0);
  assert.ok(fs.existsSync(path.join(old, dawnrise.LUA_TARGET)));
});

test('core 3.5.1: a refused SQL changes no file and writes no marker: tried again at the next start', async () => {
  const root = server('3.5.1');
  await assert.rejects(dawnrise.migrateToCore(root, fakeBackup(root, { fail: true })), /Deadlock/);
  assert.ok(fs.existsSync(path.join(root, dawnrise.LUA_TARGET)));
  assert.ok(fs.existsSync(path.join(root, dawnrise.MMAPS_KEEP)));
  assert.match(fs.readFileSync(path.join(root, dawnrise.ALE_CONF), 'utf8'), /ALE\.Enabled = 1/);
  assert.ok(!fs.existsSync(path.join(root, dawnrise.CORE_DONE)));
  assert.equal((await dawnrise.migrateToCore(root, fakeBackup(root))).lua, 1, 'the next try goes through');
});
