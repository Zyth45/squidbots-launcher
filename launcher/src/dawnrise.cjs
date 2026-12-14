'use strict';
// Dawnrise Island / Azzar Faire (created by Nightlund, shared with permission; 3.3.1): extra content in
// the CoA world (maps 909 and 960, portal tents in Stormwind and Orgrimmar, the Faire mini-games), switched on and off
// from Modules, off by default. It is a component of its own (release "components", signed dawnrise.json, minBots
// 3.3.1), downloaded only when the player switches the island on, kept in CoA-Bots/Modules/dawnrise:
//   VERSION, sql/world/dawnrise-install.sql, sql/world/dawnrise-uninstall.sql (acore_world, both idempotent),
//   sql/characters/dawnrise-evacuate.sql (each characters database: everyone left on 909/960 back to its hearthstone),
//   lua_scripts/dawnrise/ (the mini-games, run by ALE), maps/vmaps and maps/mmaps (909/960), client/*.MPQ (the game).
// On: install SQL, maps into Data, Lua into Core/lua_scripts/dawnrise, ALE.Enabled = 1. Off: evacuate every characters
// database, uninstall SQL, Lua copy removed, ALE.Enabled = 0 unless other Lua scripts are left. A newer component while
// the island is on: the OLD copy's uninstall, then the new one's install (the old copy kept until it is done, put back
// if the new install fails). The world server is stopped (MySQL running); a backup of the databases comes first.
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { downloadObject } = require('./downloader.cjs');
const { compareVersions } = require('./repack-update.cjs');

const MODULE_DIR = 'CoA-Bots/Modules/dawnrise';
const FILES = { install: 'sql/world/dawnrise-install.sql', uninstall: 'sql/world/dawnrise-uninstall.sql', evacuate: 'sql/characters/dawnrise-evacuate.sql', lua: 'lua_scripts/dawnrise' };
const LUA_TARGET = 'CoA-Bots/Core/lua_scripts/dawnrise';
// The repack's own mmaps of 909/960 that the island's replace (it ships both maps): kept here while the island is on,
// put back when it is switched off, with the files it added removed (added.json).
const MMAPS_KEEP = 'CoA-Bots/Modules/dawnrise-mmaps-repack';
const ALE_CONF = 'CoA-Bots/Core/configs/modules/mod_ale.conf';
const CLIENT_MPQS = ['patch-ZZZT.MPQ', 'patch-ZZZW.MPQ'];
// A quest the install adds (its range is Dawnrise's own): tells whether the world database has the island.
const MARK_QUEST = 1650201;
// CoA Bots 3.5.1 (Pilote, 14/12): the core has the island and the Faire itself (mod-azzar-faire, its own SQL, spawns
// renumbered from 13000000). On such a server the component is never switched any more, and its SQL never runs.
const CORE_FROM = '3.5.1';
const CORE_DONE = 'CoA-Bots/Modules/dawnrise-core.json';
// What the component placed (guid, entry, map), from its own install SQL 1.0.0 and 1.0.1, checked against the core's
// SQL (no guid in common); and the 15 CoA creatures whose guids its install took (12101022...): put back afterwards.
const SPAWNS = require('./data/dawnrise-spawns.json');
const tar =path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

const confValue = (text, key) => new RegExp(`^[ \\t]*${key.replace(/\./g, '\\.')}[ \\t]*=[ \\t]*"?([^"\\r\\n#]*)"?`, 'm').exec(text || '')?.[1]?.trim();
function setKey(text, key, value) {
  const pattern = new RegExp(`^([ \\t]*${key.replace(/\./g, '\\.')}[ \\t]*=)([ \\t]*).*$`, 'm');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return pattern.test(text) ? text.replace(pattern, (_, head, space) => `${head}${space || ' '}${value}`) : `${text.replace(/\s*$/, '')}${eol}${key} = ${value}${eol}`;
}
const exists = file => fs.existsSync(file);
const luaFiles = dir => { try { return fs.readdirSync(dir, { recursive: true }).filter(name => /\.lua$/i.test(String(name))); } catch { return []; } };
const complete = dir => Object.values(FILES).every(rel => exists(path.join(dir, rel)));
const versionOf = dir => { try { return fs.readFileSync(path.join(dir, 'VERSION'), 'utf8').trim(); } catch { return ''; } };

// root given: a file of the game with the same name but another size is not ours (a patch it had before).
function clientState(client, root = '') {
  if (!client || !exists(path.join(client, 'Data'))) return 'unknown';
  const size = file => { try { return fs.statSync(file).size; } catch { return -1; } };
  const ours = name => { if (!root) return true; const own = size(path.join(root, MODULE_DIR, 'client', name)); return own < 0 || own === size(path.join(client, 'Data', name)); };
  const present = CLIENT_MPQS.filter(name => exists(path.join(client, 'Data', name)) && ours(name)).length;
  if (present === CLIENT_MPQS.length) return 'yes';
  if (present) return 'partial';
  return CLIENT_MPQS.some(name => exists(path.join(client, 'Data', `${name}.disabled`))) ? 'disabled' : 'no';
}

// The server's CoA Bots (CoA-Bots/release.json) has the island in its core.
function botsVersion(root) {
  try { return String(JSON.parse(fs.readFileSync(path.join(root, 'CoA-Bots', 'release.json'), 'utf8').replace(/^﻿/, '')).version || ''); } catch { return ''; }
}
function coreProvides(root) {
  const version = botsVersion(root).replace(/[^\d.].*$/, '');
  return !!version && compareVersions(version, CORE_FROM) >= 0;
}
const refuseOnCore = root => { if (coreProvides(root)) throw new Error(`Dawnrise Island is part of this server since CoA Bots ${CORE_FROM}: nothing to switch, the launcher no longer installs or removes it.`); };

// offer: the signed dawnrise.json (cleaned), or the last one seen when offline (size only), or null.
async function status(root, { client = '', offer = null, offline = false } = {}) {
  if (coreProvides(root)) return { core: true, coreFrom: CORE_FROM, coreDone: exists(path.join(root, CORE_DONE)), available: false, enabled: false, download: null, offline: false, size: 0 };
  const dir = path.join(root, MODULE_DIR);
  const available = complete(dir);
  const version = available ? versionOf(dir) : '';
  const ale = await fsp.readFile(path.join(root, ALE_CONF), 'utf8').catch(() => fsp.readFile(path.join(root, `${ALE_CONF}.dist`), 'utf8').catch(() => null));
  const lua = luaFiles(path.join(root, LUA_TARGET)).length > 0;
  const aleOn = confValue(ale, 'ALE.Enabled') === '1';
  const newer = !!(offer && !offline && (!available || compareVersions(offer.version, version || '0') > 0));
  return {
    available, version, enabled: available && lua && aleOn, lua, ale: ale === null ? null : aleOn,
    client: clientState(client, root), clientPath: client || '', clientSource: path.join(root, MODULE_DIR, 'client'), clientNames: CLIENT_MPQS, clientFiles: available && CLIENT_MPQS.every(name => exists(path.join(dir, 'client', name))),
    // What a click on « On » would download (none when the local copy is the newest), and whether it can.
    download: newer ? { version: offer.version, size: offer.size } : null,
    offline: !available && !(offer && !offline), size: offer?.size || 0,
  };
}

// Runs one SQL file through the repack's mysql.exe; `database` replaces the file's own USE line (the characters
// file says acore_characters: the extra realms have acore_characters_<key>).
function runFile(backup, file, database) {
  // Never an uninstall of the island on a server whose core has it, whatever asks (it would delete the core's rows).
  if (file.endsWith(FILES.uninstall.split('/').pop()) && coreProvides(backup.root)) return Promise.reject(new Error("The island is part of this server's core: its uninstall is refused."));
  let sql = fs.readFileSync(file, 'utf8');
  if (database) sql = sql.replace(/^USE\s+`?acore_[a-z_]+`?\s*;/im, `USE \`${database}\`;`);
  return runSql(backup, sql, `${path.basename(file)} on ${database}`);
}
function runSql(backup, sql, what) {
  const [exe, args] = backup.client('mysql.exe', ['--default-character-set=utf8mb4']);
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.once('error', reject);
    child.once('exit', code => (code === 0 ? resolve(out) : reject(new Error(`${what}: ${err.trim().split(/\r?\n/).pop() || 'MySQL refused it.'}`))));
    child.stdin.end(sql);
  });
}

const sqlValue = value => (value === null || value === undefined ? 'NULL' : typeof value === 'number' ? String(value) : `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);
// The 15 CoA creatures the component's install had taken the guids of: back, unless something is there already.
function coaRestoreSql() {
  const columns = Object.keys(SPAWNS.coaCreatures[0]);
  const rows = SPAWNS.coaCreatures.map(row => `(${columns.map(column => sqlValue(row[column])).join(',')})`);
  return `INSERT IGNORE INTO \`creature\` (${columns.map(column => `\`${column}\``).join(',')}) VALUES\n${rows.join(',\n')};`;
}
// The component's spawns, only those still as it placed them (guid, entry and map), with their per-spawn rows; then
// the 15 CoA creatures. One transaction: mysql.exe stops at the first error and the connection's end rolls it back.
function coreMigrationSql() {
  const tuples = list => list.map(([guid, entry, map]) => `(${guid},${entry},${map})`).join(',');
  const creatures = `(c.\`guid\`,c.\`id\`,c.\`map\`) IN (${tuples(SPAWNS.creature)})`;
  const objects = `(g.\`guid\`,g.\`id\`,g.\`map\`) IN (${tuples(SPAWNS.gameobject)})`;
  return ['USE `acore_world`;', 'START TRANSACTION;',
    `DELETE a FROM \`creature_addon\` a JOIN \`creature\` c ON c.\`guid\` = a.\`guid\` WHERE ${creatures};`,
    `DELETE s FROM \`smart_scripts\` s JOIN \`creature\` c ON s.\`source_type\` = 0 AND s.\`entryorguid\` = -CAST(c.\`guid\` AS SIGNED) WHERE ${creatures};`,
    `DELETE c FROM \`creature\` c WHERE ${creatures};`,
    `DELETE a FROM \`gameobject_addon\` a JOIN \`gameobject\` g ON g.\`guid\` = a.\`guid\` WHERE ${objects};`,
    `DELETE s FROM \`smart_scripts\` s JOIN \`gameobject\` g ON s.\`source_type\` = 1 AND s.\`entryorguid\` = -CAST(g.\`guid\` AS SIGNED) WHERE ${objects};`,
    `DELETE g FROM \`gameobject\` g WHERE ${objects};`,
    coaRestoreSql(), 'COMMIT;', ''].join('\n');
}
const MIGRATION_TABLES = ['creature', 'creature_addon', 'gameobject', 'gameobject_addon', 'smart_scripts'];

// Once, on a server whose core has the island (3.5.1 or newer), world stopped and MySQL running: the component's
// spawns out (else every NPC and object of the island twice), the 15 CoA creatures back, its Lua copy out (else the
// mini-games twice), ALE off when no other Lua is left, the repack mmaps it kept dropped (the core's own are there now).
// The game files (MPQ) stay. A dump of the tables it touches first. Done once: CoA-Bots/Modules/dawnrise-core.json.
async function migrateToCore(root, backup) {
  if (!coreProvides(root) || exists(path.join(root, CORE_DONE))) return null;
  await backup.ready();
  const before = async () => Object.fromEntries(await Promise.all(['creature', 'gameobject'].map(async table => [table, Number((await backup.query(`SELECT COUNT(*) FROM acore_world.\`${table}\``))[0])])));
  const counts = await before();
  await fsp.mkdir(backup.folder, { recursive: true });
  const dump = path.join(backup.folder, `before-dawnrise-core-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')}.sql`);
  const [exe, args] = backup.client('mysqldump.exe', ['--single-transaction', '--set-gtid-purged=OFF', '--default-character-set=utf8mb4', `--result-file=${dump}`, 'acore_world', ...MIGRATION_TABLES]);
  await new Promise((resolve, reject) => execFile(exe, args, { windowsHide: true, maxBuffer: 1 << 20 }, error => (error ? reject(new Error(`The backup before the Dawnrise change failed: ${error.message}`)) : resolve())));
  if (!fs.statSync(dump).size) throw new Error('The backup before the Dawnrise change is empty.');
  await runSql(backup, coreMigrationSql(), 'Dawnrise (now in the core)');
  const after = await before();
  const lua = luaFiles(path.join(root, LUA_TARGET)).length;
  await fsp.rm(path.join(root, LUA_TARGET), { recursive: true, force: true });
  if (lua && !luaFiles(path.join(root, 'CoA-Bots', 'Core', 'lua_scripts')).length) await setAle(root, false);
  await fsp.rm(path.join(root, MMAPS_KEEP), { recursive: true, force: true });
  const done = { at: new Date().toISOString(), backup: path.basename(dump), creature: counts.creature - after.creature, gameobject: counts.gameobject - after.gameobject, lua };
  await fsp.mkdir(path.dirname(path.join(root, CORE_DONE)), { recursive: true });
  await fsp.writeFile(path.join(root, CORE_DONE), JSON.stringify(done, null, 2));
  return done;
}

async function worldHasIsland(backup) {
  const [count] = await backup.query(`SELECT COUNT(*) FROM acore_world.quest_template WHERE ID = ${MARK_QUEST}`);
  return Number(count) > 0;
}

async function setAle(root, on) {
  const file = path.join(root, ALE_CONF);
  let text = await fsp.readFile(file, 'utf8').catch(() => null);
  if (text === null) text = await fsp.readFile(`${file}.dist`, 'utf8').catch(() => '[worldserver]\n');
  else await fsp.copyFile(file, `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await fsp.writeFile(file, setKey(text, 'ALE.Enabled', on ? '1' : '0'));
}

// Copies a folder; `overwrite` false keeps the files already there (the vmaps of our maps are never replaced).
async function copyTree(from, to, overwrite) {
  if (!exists(from)) return 0;
  let copied = 0;
  for (const entry of await fsp.readdir(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) { copied += await copyTree(source, target, overwrite); continue; }
    if (!overwrite && exists(target)) continue;
    await fsp.mkdir(to, { recursive: true });
    await fsp.copyFile(source, target);
    copied++;
  }
  return copied;
}

// The component's zip: downloaded (size and sha256 checked, a broken download leaves only its .part, resumed next
// time), unpacked into a folder of its own, checked. Nothing of the server is touched here.
async function fetchComponent(offer, { cacheDir, fetchImpl, signal = AbortSignal.timeout(60 * 60 * 1000) }) {
  await fsp.mkdir(cacheDir, { recursive: true });
  const zip = path.join(cacheDir, `${offer.sha256}.zip`);
  try { await downloadObject({ url: new URL(offer.url), size: offer.size, sha256: offer.sha256, destination: zip, signal, fetchImpl, redirect: 'follow' }); }
  catch (error) { throw new Error(`Dawnrise could not be downloaded: ${error.message} Nothing was changed; try again.`); }
  const stage = await fsp.mkdtemp(path.join(cacheDir, 'dawnrise-'));
  try {
    await new Promise((resolve, reject) => execFile(tar, ['-xf', zip, '-C', stage], { windowsHide: true, maxBuffer: 1 << 20 }, error => (error ? reject(new Error(`The Dawnrise file could not be unpacked: ${error.message}`)) : resolve())));
    if (!complete(stage) || versionOf(stage) !== offer.version) throw new Error(`The Dawnrise file is not version ${offer.version} with all its files. Nothing was changed.`);
    return stage;
  } catch (error) { await fsp.rm(stage, { recursive: true, force: true }); throw error; }
}

// The game's two patch files, copied into its Data (game closed): at each new version of the island.
// A file of the game with the same name that is not ours (another patch): kept once as .before-dawnrise, put back
// when the island goes off.
const KEPT = '.before-dawnrise';
const sameFile = async (a, b) => {
  try {
    const [x, y] = await Promise.all([fsp.stat(a), fsp.stat(b)]);
    if (x.size !== y.size) return false;
    const hash = async file => require('node:crypto').createHash('sha256').update(await fsp.readFile(file)).digest('hex');
    return (await hash(a)) === (await hash(b));
  } catch { return false; }
};
// 0.5.2 (Pilote, 28/11): the official game can ship the very same two files. Markers next to them say whose a file is:
// .dawnrise-ours (copied by the launcher) and .dawnrise-game (the game had it, byte for byte ours: left where it is).
// A file of 0.5.1 (no marker) identical to ours is taken as the game's: removing an official file is the worse mistake.
const OURS = '.dawnrise-ours';
const GAME = '.dawnrise-game';
async function installClient(root, client) {
  if (!client || !exists(path.join(client, 'Data'))) throw new Error('Choose your game folder first.');
  for (const name of CLIENT_MPQS) {
    const ours = path.join(root, MODULE_DIR, 'client', name);
    const file = path.join(client, 'Data', name);
    const mine = exists(`${file}${OURS}`);
    if (!exists(file)) await fsp.rm(`${file}${GAME}`, { force: true });
    else if (!mine && await sameFile(file, ours)) {
      // The game's own copy, the same bytes: nothing to copy, nothing to take away later.
      await fsp.writeFile(`${file}${GAME}`, '');
      await fsp.rm(`${file}.disabled`, { force: true });
      continue;
    } else if (!mine && !exists(`${file}${KEPT}`)) await fsp.copyFile(file, `${file}${KEPT}`);
    await fsp.rm(`${file}.disabled`, { force: true });
    await fsp.rm(`${file}${GAME}`, { force: true });
    await fsp.copyFile(ours, file);
    await fsp.writeFile(`${file}${OURS}`, '');
  }
  return clientState(client, root);
}
// Island off: the two files renamed to .disabled (nothing deleted; they replace whole files of the CoA game, which
// they would otherwise hide after an update of the game). Back at the next « On ». A file of the game they had
// replaced comes back; a file the game ships itself (.dawnrise-game) stays.
async function disableClient(client) {
  if (clientState(client) === 'unknown') return 'unknown';
  for (const name of CLIENT_MPQS) {
    const file = path.join(client, 'Data', name);
    if (exists(`${file}${GAME}`) && !exists(`${file}${OURS}`)) continue;
    if (exists(file)) {
      await fsp.rm(`${file}.disabled`, { force: true });
      await fsp.rename(file, `${file}.disabled`);
    }
    if (exists(`${file}${KEPT}`)) await fsp.rename(`${file}${KEPT}`, file);
    await fsp.rm(`${file}${OURS}`, { force: true });
  }
  return clientState(client);
}

// Before the island's mmaps go into Data/mmaps: each repack file it replaces is kept once (a newer island while on
// never keeps the old island's file as the repack's), each file it adds is listed.
async function keepRepackMmaps(root, dir) {
  const from = path.join(dir, 'maps', 'mmaps');
  if (!exists(from)) return;
  const keep = path.join(root, MMAPS_KEEP);
  const list = path.join(keep, 'added.json');
  let added = [];
  try { added = JSON.parse(await fsp.readFile(list, 'utf8')); } catch { /* none yet */ }
  await fsp.mkdir(keep, { recursive: true });
  for (const name of await fsp.readdir(from)) {
    const data = path.join(root, 'Data', 'mmaps', name);
    if (added.includes(name) || exists(path.join(keep, name))) continue;
    if (exists(data)) await fsp.copyFile(data, path.join(keep, name));
    else added.push(name);
  }
  await fsp.writeFile(list, JSON.stringify(added));
}
async function restoreRepackMmaps(root) {
  const keep = path.join(root, MMAPS_KEEP);
  if (!exists(keep)) return;
  let added = [];
  try { added = JSON.parse(await fsp.readFile(path.join(keep, 'added.json'), 'utf8')); } catch { /* none */ }
  for (const name of added) await fsp.rm(path.join(root, 'Data', 'mmaps', path.basename(name)), { force: true });
  for (const name of await fsp.readdir(keep)) if (name !== 'added.json') await fsp.copyFile(path.join(keep, name), path.join(root, 'Data', 'mmaps', name));
  await fsp.rm(keep, { recursive: true, force: true });
}

async function applyOn(root, backup, dir) {
  await runFile(backup, path.join(dir, FILES.install), 'acore_world');
  if (!(await worldHasIsland(backup))) throw new Error('The island is not in the world database after its install.');
  await keepRepackMmaps(root, dir);
  const maps = (await copyTree(path.join(dir, 'maps', 'vmaps'), path.join(root, 'Data', 'vmaps'), false)) + (await copyTree(path.join(dir, 'maps', 'mmaps'), path.join(root, 'Data', 'mmaps'), true));
  await fsp.rm(path.join(root, LUA_TARGET), { recursive: true, force: true });
  await copyTree(path.join(dir, FILES.lua), path.join(root, LUA_TARGET), true);
  await setAle(root, true);
  return maps;
}

// On (or a newer version while on). options: { offer, cacheDir, fetchImpl, client, gameRunning }.
async function enable(root, backup, { offer = null, cacheDir = '', fetchImpl, client = '', gameRunning = false } = {}) {
  refuseOnCore(root);
  const target = path.join(root, MODULE_DIR);
  const before = await status(root, { offer });
  if (!before.available && !before.download) throw new Error(offer ? 'Dawnrise could not be read.' : 'Dawnrise is downloaded when you switch it on: connect to the Internet and try again.');
  // 1. The download first: a failure here changes nothing.
  const stage = before.download ? await fetchComponent(offer, { cacheDir, fetchImpl }) : null;
  const old = `${target}.old`;
  let swapped = false;
  try {
    await backup.ready();
    const safety = await backup.create({ label: 'before-dawnrise-on', reason: 'automatic', includeWorld: true });
    // 2. A newer copy while the island is on: the old copy's uninstall first (rows the new version no longer has).
    const wasOn = before.available && (await worldHasIsland(backup));
    if (stage && wasOn) await runFile(backup, path.join(target, FILES.uninstall), 'acore_world');
    if (stage) {
      await fsp.rm(old, { recursive: true, force: true });
      if (exists(target)) await fsp.rename(target, old);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.cp(stage, target, { recursive: true });
      swapped = true;
    }
    let maps;
    try { maps = await applyOn(root, backup, target); }
    catch (error) {
      // 3. The new install failed: the old copy back in place, its install run again when the island was on.
      if (swapped) {
        await fsp.rm(target, { recursive: true, force: true });
        if (exists(old)) { await fsp.rename(old, target); if (wasOn) await applyOn(root, backup, target).catch(() => {}); }
      }
      throw new Error(`${error.message} The island was put back as it was. Backup: ${safety.name}.`);
    }
    await fsp.rm(old, { recursive: true, force: true });
    const game = !client ? 'unknown' : gameRunning ? 'running' : await installClient(root, client).catch(() => 'failed');
    return { backup: safety.name, maps, version: versionOf(target), updated: !!(stage && wasOn), game };
  } finally { if (stage) await fsp.rm(stage, { recursive: true, force: true }); }
}

async function disable(root, backup, { client = '', gameRunning = false } = {}) {
  refuseOnCore(root);
  if (!(await status(root)).available) throw new Error('Dawnrise is not on this server.');
  await backup.ready();
  const safety = await backup.create({ label: 'before-dawnrise-off', reason: 'automatic', includeWorld: true });
  const dir = path.join(root, MODULE_DIR);
  const characters = (await backup.databases(false)).filter(name => /^acore_characters(_[a-z]+)?$/.test(name));
  for (const database of characters) await runFile(backup, path.join(dir, FILES.evacuate), database);
  await runFile(backup, path.join(dir, FILES.uninstall), 'acore_world');
  // Its uninstall deleted the 15 CoA creatures whose guids its install had taken: back (0.6.1).
  await runSql(backup, `USE \`acore_world\`;\n${coaRestoreSql()}\n`, 'The CoA creatures under the island');
  if (await worldHasIsland(backup)) throw new Error(`The island is still in the world database after its uninstall. Backup: ${safety.name}.`);
  // Only our own copy goes: the component's folder in CoA-Bots/Modules keeps the scripts (switching back on works offline).
  await fsp.rm(path.join(root, LUA_TARGET), { recursive: true, force: true });
  await restoreRepackMmaps(root);
  if (!luaFiles(path.join(root, 'CoA-Bots', 'Core', 'lua_scripts')).length) await setAle(root, false);
  const game = !client ? 'unknown' : gameRunning ? 'running' : await disableClient(client).catch(() => 'failed');
  return { backup: safety.name, evacuated: characters, game };
}

module.exports = { status, enable, disable, migrateToCore, coreProvides, coreMigrationSql, coaRestoreSql, CORE_FROM, CORE_DONE, installClient, disableClient, clientState, fetchComponent, runFile, MODULE_DIR, LUA_TARGET, MMAPS_KEEP, ALE_CONF, CLIENT_MPQS, MARK_QUEST };
