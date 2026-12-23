'use strict';
// Settings of a local repack (.conf files), edited in place.
//
// A value is changed on its own line and nothing else moves: comments, order, spacing and line
// endings stay as they were. Every write keeps a copy of the file first, and every change made
// here is recorded so an upgrade can carry it to the next version of the repack.
//
// Where the files are (Jealous-Sound repack, optionally with CoA Bots next to it):
//   Settings/<name>.conf.template   worldserver, authserver and coa.conf are generated from these at
//                                   every start, so the template is what gets edited;
//   Core/configs/modules/*.conf     module settings;
//   CoA-Bots/Core/configs/modules/  the bot server's own module settings (playerbots.conf...).
// Values that hold database passwords are never sent to the page and cannot be edited here.
const fs = require('node:fs');
const { readConf, encode } = require('./conf-text.cjs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { atomicJson, readJson } = require('./release-format.cjs');
const CATALOG = require('./catalog.cjs');

const KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,99}$/;
const LINE = /^([ \t]*)([A-Za-z][A-Za-z0-9_.-]*)([ \t]*=[ \t]*)([^\r\n]*?)([ \t]*)$/;
const SECRET = /(DatabaseInfo|Password|Secret|Token|ApiKey)$/i;
// Keys a module's .dist still has but the launcher never shows nor writes: a feature given up, left inert in the module
// until it goes (AiPlayerbot.CoaBgGuildFirstSeconds, CoA Bots 3.6.1, 0 = off; user 22/12: « laisse tombé les bg en guilde »).
const RETIRED = new Set(['AiPlayerbot.CoaBgGuildFirstSeconds']);
const TEMPLATED = new Set(['worldserver.conf', 'authserver.conf', 'coa.conf']);
const GENERATED = new Set(['coa_bugreport.conf']);
const MAX_FILE = 4 * 1024 * 1024;
const BACKUPS = '.coa-launcher/config-backups';
const CHANGES = '.coa-launcher/config-changes.json';
// The values a Living world pack replaced, per target (coa or a realm), to go back to them.
const PACKS = '.coa-launcher/living-pack-undo.json';
// The changes the launcher makes once per server (id -> when).
const ONCE = '.coa-launcher/once.json';

// 20260929-103512-123: sortable, and two saves in the same second never share a folder.
let lastStamp = '';
function stamp() {
  let value = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').replace(/\.(\d{3})Z$/, '-$1');
  if (value <= lastStamp) value = lastStamp.replace(/(\d{3})$/, n => String(Number(n) + 1).padStart(3, '0'));
  lastStamp = value;
  return value;
}
const STAMP = /^\d{8}-\d{6}-\d{3}$/;

// "1", "0.5", "-3" -> a number; 0/1 are also offered as a switch when the documentation says so.
function inferKind(value) {
  const text = String(value).trim();
  if (/^".*"$/.test(text)) return 'quoted';
  if (/^-?\d+$/.test(text)) return 'int';
  if (/^-?\d*\.\d+$/.test(text)) return 'float';
  return 'text';
}

function validate(kind, value, choices) {
  const text = String(value ?? '').trim();
  if (/[\r\n]/.test(text)) return 'A value cannot span several lines.';
  if (text.length > 400) return 'This value is too long.';
  switch (kind) {
    case 'bool': return ['0', '1'].includes(text) ? null : 'Expected 0 or 1.';
    case 'int': return /^-?\d{1,12}$/.test(text) ? null : 'Expected a whole number.';
    case 'float': return /^-?\d{1,12}(\.\d{1,6})?$/.test(text) ? null : 'Expected a number.';
    case 'ids': return /^(\d+(\s*,\s*\d+)*)?$/.test(text) ? null : 'Expected numbers separated by commas.';
    case 'quoted': return text.includes('"') ? 'Quotes are added for you: type the text alone.' : null;
    case 'choice': return (choices || []).some(choice => String(choice.value) === text) ? null : 'Pick one of the listed values.';
    default: return text.includes('"') && !/^".*"$/.test(text) ? 'Unbalanced quotes.' : null;
  }
}

// Documentation of every key, from the .conf.dist next to the file:
//   AzerothCore style:  #    Rate.XP.Kill / #        Description: ... / #        Default: 1
//   short style:        # Enable randombot system  (the comment lines right above the key)
function parseDocs(text) {
  const docs = new Map();
  const lines = text.split(/\r?\n/);
  let block = [];
  const flush = () => {
    if (!block.length) return;
    const keys = [];
    let description = [];
    let defaults = [];
    let mode = '';
    for (const raw of block) {
      const line = raw.replace(/^#/, '');
      const header = /^\s{3,5}([A-Za-z][A-Za-z0-9_.-]+)\s*$/.exec(line);
      if (header && !mode) { keys.push(header[1]); continue; }
      const field = /^\s+(Description|Default|Example|Important|Note):\s*(.*)$/.exec(line);
      if (field) { mode = field[1]; (mode === 'Default' ? defaults : description).push(mode === 'Description' || mode === 'Default' ? field[2] : `${field[1]}: ${field[2]}`); continue; }
      if (mode) (mode === 'Default' ? defaults : description).push(line.trim());
    }
    const entry = { description: description.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(), defaults: defaults.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim() };
    for (const key of keys) if (entry.description) docs.set(key, entry);
  };
  let pending = [];
  for (const line of lines) {
    if (/^\s*#/.test(line)) { block.push(line.trim()); pending.push(line.replace(/^\s*#+\s?/, '').trim()); continue; }
    flush();
    block = [];
    const match = LINE.exec(line);
    if (match && !docs.has(match[2])) {
      const text = pending.filter(item => item && !/^[#=\-*]+$/.test(item)).join(' ').trim();
      if (text && text.length < 600) docs.set(match[2], { description: text, defaults: '' });
    }
    if (line.trim()) pending = [];
  }
  flush();
  return docs;
}

function parseValues(text) {
  const values = new Map();
  let section = '';
  let banner = -10;
  text.split(/\r?\n/).forEach((line, index) => {
    // A section title sits right under a line of #: "####...", "# SUMMON OPTIONS" (the index at the top
    // of a file lists the same names, but not under a banner).
    if (/^\s*#{10,}\s*$/.test(line)) { banner = index; return; }
    const header = index - banner <= 2 ? /^\s*#\s{0,6}([A-Z][A-Z0-9 &/()-]{2,}?)\s*#*\s*$/.exec(line) : null;
    if (header && header[1].trim() !== 'SECTION INDEX') section = header[1].trim();
    const match = LINE.exec(line);
    if (match && !values.has(match[2])) values.set(match[2], { value: match[4], line: index, section });
  });
  return values;
}

class ServerConfig {
  constructor(root) {
    this.root = path.resolve(root);
  }

  resolve(relative) {
    const file = path.resolve(this.root, relative);
    if (!file.startsWith(this.root + path.sep)) throw new Error('Path outside the repack folder.');
    return file;
  }

  exists(relative) { return fs.existsSync(this.resolve(relative)); }

  // A .conf saved by an editor with a UTF-8 BOM stops the core at its first line ("Failure to read line number 1").
  // Only those three bytes go: every value stays, the file is kept first (restorable like a save) and the change logged.
  async removeBoms() {
    const folders = ['Settings', 'Core/configs', 'Core/configs/modules', 'CoA-Bots/Core/configs', 'CoA-Bots/Core/configs/modules'];
    const fixed = [];
    let when = '';
    for (const folder of folders) {
      const entries = await fsp.readdir(this.resolve(folder)).catch(() => []);
      for (const name of entries.filter(item => /\.conf(\.template)?$/i.test(item))) {
        const relative = `${folder}/${name}`;
        const target = this.resolve(relative);
        const stat = await fsp.stat(target).catch(() => null);
        if (!stat?.isFile() || stat.size > MAX_FILE) continue;
        const bytes = await fsp.readFile(target);
        if (bytes[0] !== 0xEF || bytes[1] !== 0xBB || bytes[2] !== 0xBF) continue;
        when ||= stamp();
        const backup = this.resolve(`${BACKUPS}/${when}/${relative}`);
        await fsp.mkdir(path.dirname(backup), { recursive: true });
        await fsp.copyFile(target, backup);
        await fsp.writeFile(`${target}.coa-tmp`, bytes.subarray(3));
        await fsp.rename(`${target}.coa-tmp`, target);
        fixed.push(relative);
      }
    }
    if (fixed.length) {
      const log = this.resolve('logs/launcher-config.log');
      await fsp.mkdir(path.dirname(log), { recursive: true });
      await fsp.appendFile(log, `${new Date().toISOString()} UTF-8 BOM removed (copy in ${BACKUPS}/${when}): ${fixed.join(', ')}\n`);
    }
    return fixed;
  }

  // 3.2.2 (user, via the Pilote: the battleground results kept by default, the module deletes those older than
  // AiPlayerbot.CoaLive.PvpStatsKeepDays): Battleground.StoreStatistics.Enable 0 -> 1, ONCE per server, in the
  // worldserver.conf the core is made from (the template when there is one; the realms follow it). Never when the
  // player chose a value through the launcher; after the marker, the player's choice stays whatever it is.
  async storeStatisticsOnce() {
    const ID = 'bg-store-statistics-3.2.2', KEY = 'Battleground.StoreStatistics.Enable';
    const markerFile = this.resolve(ONCE);
    const marker = (await readJson(markerFile)) || {};
    if (marker[ID]) return false;
    const done = async changed => { await atomicJson(markerFile, { ...((await readJson(markerFile)) || {}), [ID]: new Date().toISOString() }); return changed; };
    const file = (await this.files()).find(item => item.id === 'worldserver.conf');
    if (!file) return false;
    if (Object.hasOwn((await readJson(this.resolve(CHANGES))) || {}, `worldserver.conf|${KEY}`)) return done(false);
    const value = parseValues(await this.read(file.path)).get(KEY)?.value;
    if (value === undefined || String(value).trim() !== '0') return done(false);
    const { backup } = await this.save([{ file: 'worldserver.conf', key: KEY, value: '1' }], { record: false });
    const log = this.resolve('logs/launcher-config.log');
    await fsp.mkdir(path.dirname(log), { recursive: true });
    await fsp.appendFile(log, `${new Date().toISOString()} ${KEY} 0 -> 1 in ${file.path}, once (3.3; copy in ${BACKUPS}/${backup})\n`);
    return done(true);
  }

  // Every editable .conf, with the file its defaults and documentation come from.
  async files() {
    const found = [];
    const add = (id, relative, dist, scope) => {
      if (!this.exists(relative) || found.some(file => file.id === id)) return;
      found.push({ id, name: id, path: relative, dist: dist && this.exists(dist) ? dist : '', scope, template: relative.startsWith('Settings/') });
    };
    for (const name of TEMPLATED) add(name, `Settings/${name}.template`, `Core/configs/${name === 'coa.conf' ? 'modules/' : ''}${name}.dist`, 'server');
    for (const [folder, scope] of [['Core/configs/modules', 'server'], ['CoA-Bots/Core/configs/modules', 'bots']]) {
      const entries = await fsp.readdir(this.resolve(folder)).catch(() => []);
      for (const name of entries.filter(item => /\.conf$/i.test(item)).sort()) {
        if (GENERATED.has(name) || TEMPLATED.has(name)) continue;
        // The bot server copies the repack's module file over its own at every start only when its own begins with
        // « # Copied from » (coa_bots.py): that one is edited at the source. Any other is its own, never replaced: the
        // bot server reads that one, so it is edited, and the repack's gets the same lines (the server without bots).
        // Until 0.6.1 only the repack's was written, and the change had no effect with the bots.
        const twin = scope === 'bots' && name !== 'playerbots.conf' && found.find(file => file.path === `Core/configs/modules/${name}`);
        if (twin) {
          if (/^\uFEFF?# Copied from/.test(await this.read(`${folder}/${name}`).catch(() => '# Copied from'))) continue;
          Object.assign(twin, { path: `${folder}/${name}`, dist: this.exists(`${folder}/${name}.dist`) ? `${folder}/${name}.dist` : twin.dist, scope, mirror: twin.path });
          continue;
        }
        add(name, `${folder}/${name}`, `${folder}/${name}.dist`, scope);
      }
    }
    for (const name of TEMPLATED) add(name, `Core/configs/${name === 'coa.conf' ? 'modules/' : ''}${name}`, `Core/configs/${name === 'coa.conf' ? 'modules/' : ''}${name}.dist`, 'server');
    return found;
  }

  async file(id) {
    const file = (await this.files()).find(item => item.id === id);
    if (!file) throw new Error('This settings file is not part of the repack.');
    return file;
  }

  async read(relative) {
    const target = this.resolve(relative);
    const stat = await fsp.stat(target);
    if (stat.size > MAX_FILE) throw new Error('This settings file is too large to edit here.');
    return readConf(target);
  }

  // Keys another part of the repack writes at every start: shown, but changing them would be lost.
  managed(fileId) {
    return (CATALOG.managed || []).filter(rule => rule.file === fileId && this.exists(rule.when));
  }

  // The curated settings with their current values, for the files this repack has.
  async overview() {
    const files = await this.files();
    const cache = new Map();
    const valuesOf = async fileId => {
      if (!cache.has(fileId)) {
        const file = files.find(item => item.id === fileId);
        cache.set(fileId, file ? parseValues(await this.read(file.path)) : null);
      }
      return cache.get(fileId);
    };
    // A group with needsDist (the old "llm" group, BotMinds.*: no module of ours reads those keys, Pilote 28/11) shows
    // only the keys the installed .dist of their file knows. Nothing is removed from the player's file.
    const distCache = new Map();
    const distKnows = async setting => {
      if (!distCache.has(setting.file)) {
        const dist = files.find(item => item.id === setting.file)?.dist;
        let known = null;
        if (dist) try { known = parseValues(await this.read(dist)); } catch {}
        distCache.set(setting.file, known);
      }
      return !!distCache.get(setting.file)?.get(setting.key);
    };
    const settings = [], upcoming = [];
    for (const setting of CATALOG.settings) {
      if ((setting.needsDist || CATALOG.groups.find(group => group.id === setting.group)?.needsDist) && !(await distKnows(setting))) {
        // The key of a newer CoA Bots: said greyed where the player looks for it, never written.
        if (setting.since && files.some(item => item.id === setting.file)) upcoming.push(setting);
        continue;
      }
      const values = await valuesOf(setting.file);
      let current = values?.get(setting.key);
      // A setting of a newer core, absent from a file updated from an older one: shown at its default, its line written
      // only when the player changes it.
      if (!current && values && setting.default !== undefined) current = { value: setting.default, absent: true };
      if (!current) continue;
      settings.push({ ...setting, value: setting.kind === 'quoted' ? current.value.replace(/^"|"$/g, '') : current.value });
    }
    // The default of the installed version, for the pages that go back to it (the bot raids).
    for (const setting of settings) {
      const dist = setting.living && distCache.get(setting.file)?.get(setting.key);
      if (dist) setting.dist = setting.kind === 'quoted' ? dist.value.replace(/^"|"$/g, '') : dist.value;
    }
    // A master switch that is not shown here (hidden in the manifest, as AiPlayerbot.CoaMind.Enable, set on the IA MIND+
    // card of Modules) still greys the settings it rules: its value comes from the file, else from the file's .dist.
    const masters = {};
    for (const setting of settings) {
      const key = setting.offWhen?.key;
      if (!key || Object.hasOwn(masters, key) || settings.some(item => item.key === key)) continue;
      let current = (await valuesOf(setting.file))?.get(key);
      if (!current) {
        const dist = files.find(item => item.id === setting.file)?.dist;
        if (dist) try { current = parseValues(await this.read(dist)).get(key); } catch {}
      }
      if (current) masters[key] = current.value.replace(/^"|"$/g, '');
    }
    const changes = (await readJson(this.resolve(CHANGES))) || {};
    return {
      masters,
      files: files.map(({ id, name, path: relative, scope, template }) => ({ id, name, path: relative, scope, template })),
      groups: CATALOG.groups,
      sections: CATALOG.sections || [],
      when: CATALOG.when,
      settings,
      upcoming,
      // A recipe shows when the keys it needs are there (all of them unless it names its own); the others it sets are
      // left out on an older package.
      recipes: CATALOG.recipes.filter(recipe => (recipe.needs || Object.keys(recipe.changes)).every(key => settings.some(setting => setting.key === key))),
      overrides: CATALOG.overrides,
      // A pack shows with the keys this server has; one with none of them is left out.
      packs: (CATALOG.packs || []).map(pack => ({ ...pack, changes: Object.fromEntries(Object.entries(pack.changes).filter(([key]) => settings.some(setting => setting.key === key))) })).filter(pack => pack.soon || Object.keys(pack.changes).length),
      packUndo: (await readJson(this.resolve(PACKS))) || {},
      changed: Object.keys(changes).length,
      bots: this.exists('CoA-Bots/coa_bots.py'),
    };
  }

  // A Living world pack the player saved: the values it replaced, kept to go back to them. target is 'coa' or a realm
  // key; previous is [{ file, key, value }]. A second save of the same pack keeps the first values (those of before).
  async rememberPack(target, id, previous) {
    const pack = (CATALOG.packs || []).find(item => item.id === id);
    if (!pack || !/^[a-z0-9-]{1,40}$/.test(target)) throw new Error('Unknown pack.');
    const list = (Array.isArray(previous) ? previous : []).filter(item => Object.hasOwn(pack.changes, item?.key) && typeof item.file === 'string' && typeof item.value === 'string')
      .map(item => ({ file: item.file.slice(0, 80), key: item.key, value: item.value.slice(0, 400) }));
    const all = (await readJson(this.resolve(PACKS))) || {};
    if (all[target]?.id === id) return all[target];
    if (!list.length) return null;
    all[target] = { id, at: new Date().toISOString(), previous: list };
    await atomicJson(this.resolve(PACKS), all);
    return all[target];
  }

  // After the player saved the values of before: nothing left to go back to.
  async forgetPack(target) {
    const all = (await readJson(this.resolve(PACKS))) || {};
    if (!all[target]) return;
    delete all[target];
    await atomicJson(this.resolve(PACKS), all);
  }

  // The player's own values (a profile to export): the keys of the module files that differ from their .dist, and the
  // changes made through the launcher (templates included). Never a database line, a path of this folder or a key the
  // repack rewrites.
  async profile() {
    const folder = this.root.toLowerCase().replace(/\\/g, '/');
    const out = new Map();
    const keep = (file, key, value) => {
      const text = String(value).trim();
      if (SECRET.test(key) || text.toLowerCase().replace(/\\/g, '/').includes(folder) || this.managed(file).some(rule => rule.keys.includes(key))) return;
      out.set(`${file}|${key}`, { file, key, value: text });
    };
    for (const file of await this.files()) {
      if (file.template || !file.dist) continue;
      const mine = parseValues(await this.read(file.path));
      const shipped = parseValues(await this.read(file.dist));
      for (const [key, { value }] of mine) if (shipped.has(key) && shipped.get(key).value.trim() !== value.trim()) keep(file.id, key, value);
    }
    for (const { file, key, value } of await this.recorded()) keep(file, key, value);
    return [...out.values()];
  }

  // The changes made through the launcher, with the value the file holds now: a file put back by a backup, an update or a
  // hand edit wins over the record (an audit, 18/11: CoaSelfFound 1 and XPRate 2 recorded, 0 and 1.0 in the .conf). A
  // recorded key the file no longer has is left out.
  async recorded() {
    const list = [];
    const files = new Map((await this.files()).map(file => [file.id, file]));
    const cache = new Map();
    for (const id of Object.keys((await readJson(this.resolve(CHANGES))) || {})) {
      const [file, key] = id.split('|');
      const known = files.get(file);
      if (!known) continue;
      if (!cache.has(file)) cache.set(file, parseValues(await this.read(known.path).catch(() => '')));
      const now = cache.get(file).get(key);
      if (now) list.push({ file, key, value: now.value.trim() });
    }
    return list;
  }

  // Every key of every settings file (the search of the settings page): its file, value, default and description.
  async index() {
    const list = [];
    for (const file of await this.files()) {
      const { entries } = await this.details(file.id).catch(() => ({ entries: [] }));
      for (const entry of entries) list.push({ file: file.id, key: entry.key, value: entry.value, default: entry.default, kind: entry.kind, section: entry.section, description: entry.description.slice(0, 600), locked: entry.locked, curated: entry.curated });
    }
    return list;
  }

  // Every key of one file, documented from its .dist; secrets are listed but never sent.
  async details(fileId) {
    const file = await this.file(fileId);
    const values = parseValues(await this.read(file.path));
    const docs = file.dist ? parseDocs(await this.read(file.dist)) : new Map();
    const defaults = file.dist ? parseValues(await this.read(file.dist)) : new Map();
    const locked = new Map(this.managed(fileId).flatMap(rule => rule.keys.map(key => [key, rule.reason])));
    const curated = new Map(CATALOG.settings.filter(setting => setting.file === fileId).map(setting => [setting.key, setting]));
    const entries = [];
    for (const [key, entry] of values) {
      if (RETIRED.has(key)) continue;
      const secret = SECRET.test(key);
      const doc = docs.get(key);
      const fallback = defaults.get(key)?.value;
      const kind = curated.get(key)?.kind || (['0', '1'].includes(entry.value.trim()) && (fallback === undefined || ['0', '1'].includes(fallback.trim())) && /enable|allow|disable|use|show|only|ignore|auto/i.test(`${key} ${doc?.description || ''}`) ? 'bool' : inferKind(entry.value));
      entries.push({
        key,
        value: secret ? '' : kind === 'quoted' ? entry.value.replace(/^"|"$/g, '') : entry.value,
        default: secret || fallback === undefined ? null : kind === 'quoted' ? fallback.replace(/^"|"$/g, '') : fallback,
        kind,
        section: entry.section,
        description: doc?.description || '',
        defaults: doc?.defaults || '',
        locked: secret ? 'secret' : locked.get(key) || '',
        curated: curated.has(key),
      });
    }
    return { file: { id: file.id, path: file.path, template: file.template, scope: file.scope }, entries };
  }

  // changes: [{ file, key, value }]. Nothing is written unless every value is valid.
  // add: keys the caller may give a line of their own at the end of the file when it has none yet (IA MIND+: the CoA
  // Mind keys of a module that knows them, in a playerbots.conf made before them).
  async save(changes, { record = true, add = [] } = {}) {
    if (!Array.isArray(changes) || !changes.length || changes.length > 500) throw new Error('Nothing to save.');
    const files = await this.files();
    const byFile = new Map();
    const errors = {};
    for (const change of changes) {
      const file = files.find(item => item.id === change?.file);
      if (!file || !KEY.test(change.key || '') || RETIRED.has(change.key)) { errors[change?.key || '?'] = 'Unknown setting.'; continue; }
      if (SECRET.test(change.key)) { errors[change.key] = 'Database credentials are managed by the repack.'; continue; }
      if (this.managed(file.id).some(rule => rule.keys.includes(change.key))) { errors[change.key] = 'This value is rewritten by the repack at every start.'; continue; }
      const curated = CATALOG.settings.find(setting => setting.file === file.id && setting.key === change.key);
      const text = String(change.value ?? '').trim();
      const kind = curated?.kind || change.kind || inferKind(text);
      const problem = validate(['bool', 'int', 'float', 'ids', 'quoted', 'choice', 'text'].includes(kind) ? kind : 'text', text, curated?.choices);
      if (problem) { errors[change.key] = problem; continue; }
      // The options of the living world manifest keep to their bounds.
      if (curated?.living && ['int', 'float'].includes(kind) && ((curated.min !== undefined && Number(text) < curated.min) || (curated.max !== undefined && Number(text) > curated.max))) {
        errors[change.key] = `Expected a value from ${curated.min ?? '…'} to ${curated.max ?? '…'}.`;
        continue;
      }
      if (!byFile.has(file.id)) byFile.set(file.id, { file, pairs: new Map() });
      byFile.get(file.id).pairs.set(change.key, kind === 'quoted' ? `"${text}"` : text);
    }
    if (Object.keys(errors).length) {
      const error = new Error(`Some values were refused: ${Object.entries(errors).map(([key, message]) => `${key}: ${message}`).join(' ')}`);
      error.fields = errors;
      throw error;
    }
    const when = stamp();
    const written = [], writes = [];
    const recorded = (await readJson(this.resolve(CHANGES))) || {};
    // The file in force, then the repack's twin of a bot server's own file.
    const targets = [...byFile.values()].flatMap(({ file, pairs }) => [{ file, pairs, relative: file.path }, ...(file.mirror ? [{ file, pairs, relative: file.mirror }] : [])]);
    for (const { file, pairs, relative } of targets) {
      const original = await this.read(relative);
      const newline = original.includes('\r\n') ? '\r\n' : '\n';
      const lines = original.split(/\r?\n/);
      const missing = new Set(pairs.keys());
      for (let i = 0; i < lines.length; i++) {
        const match = LINE.exec(lines[i]);
        if (!match || !missing.has(match[2])) continue;
        lines[i] = `${match[1]}${match[2]}${match[3]}${pairs.get(match[2])}${match[5]}`;
        missing.delete(match[2]);
      }
      // A catalogued setting with a default (see overview) gets its line at the end of the file.
      const added = [...missing].filter(key => add.includes(key) || CATALOG.settings.some(setting => setting.file === file.id && setting.key === key && setting.default !== undefined));
      for (const key of added) missing.delete(key);
      if (missing.size && relative === file.path) throw new Error(`Not found in ${file.name}: ${[...missing].join(', ')}.`);
      if (added.length) {
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
        lines.push('', ...added.map(key => `${key} = ${pairs.get(key)}`), '');
      }
      const updated = lines.join(newline);
      if (updated === original) continue;
      const target = this.resolve(relative);
      const before = await fsp.readFile(target);
      writes.push({ file, pairs, relative, target, before, after: encode(updated, before) });
    }
    // All the files or none: every new text and every copy is on the disk before the first file changes, and a file that
    // cannot be replaced (open in an editor, read-only) puts the ones before it back.
    const replaced = [];
    try {
      for (const { relative, target, before, after } of writes) {
        const backup = this.resolve(`${BACKUPS}/${when}/${relative}`);
        await fsp.mkdir(path.dirname(backup), { recursive: true });
        await fsp.writeFile(backup, before);
        await fsp.writeFile(`${target}.coa-tmp`, after);
      }
      for (const item of writes) { await fsp.rename(`${item.target}.coa-tmp`, item.target); replaced.push(item); }
    } catch (error) {
      // The copies stay when a file could not be put back.
      let back = true;
      for (const { target, before } of replaced) await fsp.writeFile(target, before).catch(() => { back = false; });
      for (const { target } of writes) await fsp.rm(`${target}.coa-tmp`, { force: true }).catch(() => {});
      if (!back) throw new Error(`The settings were saved in part: ${error.message} The files as they were are in ${BACKUPS}/${when}.`);
      await fsp.rm(this.resolve(`${BACKUPS}/${when}`), { recursive: true, force: true }).catch(() => {});
      throw new Error(`Nothing was saved: ${error.message}`);
    }
    for (const { file, pairs } of writes) {
      if (!written.includes(file.name)) written.push(file.name);
      if (record) for (const [key, value] of pairs) recorded[`${file.id}|${key}`] = value;
    }
    if (record && written.length) await atomicJson(this.resolve(CHANGES), recorded);
    return { written, backup: written.length ? when : null };
  }

  // Copies of the files as they were before each save.
  async backups() {
    const folder = this.resolve(BACKUPS);
    const stamps = (await fsp.readdir(folder).catch(() => [])).filter(name => STAMP.test(name)).sort().reverse();
    const list = [];
    for (const name of stamps.slice(0, 50)) {
      const files = [];
      const walk = async (dir, prefix) => {
        for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) await walk(path.join(dir, entry.name), `${prefix}${entry.name}/`);
          else files.push(`${prefix}${entry.name}`);
        }
      };
      await walk(path.join(folder, name), '');
      list.push({ id: name, files });
    }
    return list;
  }

  async restore(id) {
    if (!STAMP.test(String(id))) throw new Error('Unknown backup.');
    const backup = (await this.backups()).find(item => item.id === id);
    if (!backup) throw new Error('Unknown backup.');
    const known = new Set((await this.files()).flatMap(file => [file.path, file.mirror]).filter(Boolean));
    const when = stamp();
    for (const relative of backup.files) {
      if (!known.has(relative)) continue;
      const current = this.resolve(`${BACKUPS}/${when}/${relative}`);
      await fsp.mkdir(path.dirname(current), { recursive: true });
      await fsp.copyFile(this.resolve(relative), current);
      await fsp.copyFile(this.resolve(`${BACKUPS}/${id}/${relative}`), this.resolve(relative));
    }
    return { restored: backup.files.length, backup: when };
  }

  // The changes made through the launcher, applied again to another install (an upgraded repack).
  async carryTo(target) {
    const recorded = Object.fromEntries((await this.recorded()).map(({ file, key, value }) => [`${file}|${key}`, value]));
    const other = new ServerConfig(target);
    const files = new Set((await other.files()).map(file => file.id));
    const changes = [];
    const skipped = [];
    for (const [id, value] of Object.entries(recorded)) {
      const [file, key] = id.split('|');
      if (!files.has(file)) { skipped.push(key); continue; }
      const setting = CATALOG.settings.find(item => item.file === file && item.key === key);
      changes.push({ file, key, value: setting?.kind === 'quoted' ? value.replace(/^"|"$/g, '') : value, kind: setting?.kind || (/^".*"$/.test(value) ? 'quoted' : undefined) });
    }
    const applied = [];
    for (const change of changes) {
      try { await other.save([{ ...change, value: change.kind === 'quoted' ? change.value.replace(/^"|"$/g, '') : change.value }]); applied.push(change.key); }
      catch { skipped.push(change.key); }
    }
    // What was done once here stays done in the new folder (a value the player set back is not undone again).
    const once = await readJson(this.resolve(ONCE));
    if (once) await atomicJson(other.resolve(ONCE), { ...((await readJson(other.resolve(ONCE))) || {}), ...once });
    return { applied, skipped };
  }

  // The values the player changed by hand, for a reinstall: a key of a module .conf that differs from the .dist it was
  // shipped with and, with the same release on both sides, a key of a Settings template that differs from the fresh
  // template. Database lines, values holding the old folder and keys the repack rewrites are left to the new install.
  async carryEdits(target, { sameRelease = false } = {}) {
    const other = new ServerConfig(target);
    const theirs = new Map((await other.files()).map(file => [file.id, file]));
    const folder = this.root.toLowerCase().replace(/\\/g, '/');
    const applied = [];
    const skipped = [];
    for (const file of await this.files()) {
      const twin = theirs.get(file.id);
      if (!twin || (file.template ? !sameRelease || !twin.template : !file.dist)) continue;
      const mine = parseValues(await this.read(file.path));
      const shipped = parseValues(await (file.template ? other.read(twin.path) : this.read(file.dist)));
      const present = parseValues(await other.read(twin.path));
      let list = [];
      for (const [key, { value }] of mine) {
        const text = value.trim();
        const reference = shipped.get(key)?.value.trim();
        if (reference === undefined || reference === text || !present.has(key) || present.get(key).value.trim() === text) continue;
        if (SECRET.test(key) || text.toLowerCase().replace(/\\/g, '/').includes(folder) || other.managed(file.id).some(rule => rule.keys.includes(key))) continue;
        const curated = CATALOG.settings.find(item => item.file === file.id && item.key === key);
        const kind = curated?.kind || (/^".*"$/.test(text) ? 'quoted' : undefined);
        list.push({ file: file.id, key, kind, value: kind === 'quoted' ? text.replace(/^"|"$/g, '') : text });
      }
      // One save per file (one backup); a refused value is left out and the rest saved.
      while (list.length) {
        try { await other.save(list, { record: false }); applied.push(...list.map(change => change.key)); break; }
        catch (error) {
          const refused = list.filter(change => !error.fields || error.fields[change.key]);
          skipped.push(...refused.map(change => change.key));
          list = list.filter(change => !refused.includes(change));
        }
      }
    }
    return { applied, skipped };
  }
}

module.exports = { ServerConfig, parseDocs, parseValues, validate, SECRET, RETIRED };
