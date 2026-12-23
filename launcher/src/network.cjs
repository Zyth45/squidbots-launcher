'use strict';
// Who can join the server: this PC only, or other PCs (LAN or Internet).
// The choice is kept in Settings/network.json (a file of ours, which repack updates never ship nor replace)
// and applied to what the repack rewrites at each update: Scripts/manage.py (the realmlist row it resets at
// every start) and the BindIP of both config templates. The launcher applies it again after every update and
// before every start, so the edits are never lost.
const fs = require('node:fs/promises');
const { readConf, writeConf } = require('./conf-text.cjs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const FILE = 'Settings/network.json';
const ADDRESS = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const NAME = /^[\w '().-]{1,32}$/;
const DEFAULT = { mode: 'local', address: '127.0.0.1', name: 'AzerothCore' };

// The choice made in the launcher; without one (chosen: false), what the repack's own files say today, so
// a server opened by hand is shown as it is and never rewritten.
async function readNetwork(root) {
  try {
    const value = JSON.parse(await fs.readFile(path.join(root, FILE), 'utf8'));
    return { mode: value.mode === 'open' ? 'open' : 'local', address: ADDRESS.test(value.address || '') ? value.address : DEFAULT.address, name: NAME.test(value.name || '') ? value.name : DEFAULT.name, chosen: true };
  } catch { return { ...(await currentNetwork(root)), chosen: false }; }
}

async function currentNetwork(root) {
  const read = relative => fs.readFile(path.join(root, relative), 'utf8').catch(() => '');
  const bind = /^[ \t]*BindIP[ \t]*=[ \t]*"([^"]*)"/m.exec(await read('Settings/worldserver.conf.template'))?.[1];
  const row = /UPDATE acore_auth\.realmlist SET name='([^']*)',address='([^']*)'/.exec(await read('Scripts/manage.py'));
  const address = ADDRESS.test(row?.[2] || '') ? row[2] : DEFAULT.address;
  const name = NAME.test(row?.[1] || '') ? row[1] : DEFAULT.name;
  return { mode: bind && bind !== '127.0.0.1' ? 'open' : 'local', address, name };
}

// The IPv4 addresses of this PC on its local networks (what other PCs of the house use).
function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter(item => item && item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')).map(item => item.address);
}

// Rewrites the realmlist row of manage.py and the BindIP lines; returns the files it changed.
async function applyNetwork(root, wanted) {
  const network = wanted || await readNetwork(root);
  // Nothing chosen in the launcher: the files stay as the player (or the repack) left them.
  if (!wanted && !network.chosen) return [];
  const open = network.mode === 'open';
  const address = open ? network.address : '127.0.0.1';
  const changed = [];
  const edit = async (relative, change) => {
    const file = path.join(root, relative);
    const text = await readConf(file).catch(() => null);
    if (text === null) return;
    const next = change(text);
    if (next === text) return;
    // Written beside, then renamed: a power cut never leaves half a manage.py or template.
    const temp = `${file}.tmp-${process.pid}`;
    await writeConf(temp, next, file);
    await fs.rename(temp, file);
    changed.push(relative);
  };
  await edit('Scripts/manage.py', text => text.replace(/(UPDATE acore_auth\.realmlist SET name=')[^']*(',address=')[^']*(')/, (_m, a, b, c) => `${a}${network.name.replace(/'/g, '')}${b}${address}${c}`));
  for (const template of ['Settings/authserver.conf.template', 'Settings/worldserver.conf.template']) {
    await edit(template, text => text.replace(/^([ \t]*BindIP[ \t]*=[ \t]*)"[^"]*"/m, `$1"${open ? '0.0.0.0' : '127.0.0.1'}"`));
  }
  // The remote console (RA, with the repack account) answers this PC only, even on an open server.
  await edit('Settings/worldserver.conf.template', text => text.replace(/^([ \t]*Ra\.IP[ \t]*=[ \t]*)"[^"]*"/m, '$1"127.0.0.1"'));
  return changed;
}

async function saveNetwork(root, value) {
  const network = { mode: value?.mode === 'open' ? 'open' : 'local', address: String(value?.address || '').trim() || DEFAULT.address, name: String(value?.name || '').trim() || DEFAULT.name };
  if (!ADDRESS.test(network.address)) throw new Error('This is not a valid address (an IP like 192.168.1.50, or a name like play.example.org).');
  if (!NAME.test(network.name)) throw new Error('The realm name uses letters, digits, spaces and . - ( ) only (32 at most).');
  await fs.mkdir(path.join(root, 'Settings'), { recursive: true });
  await fs.writeFile(path.join(root, FILE), JSON.stringify(network, null, 2));
  return { network, changed: await applyNetwork(root, network) };
}

// Our programs: the bots worldserver (the realms run it too), the repack's own worldserver and the authserver.
const PROGRAMS = { world: ['CoA-Bots/Core/worldserver.exe', 'Core/worldserver.exe'], auth: ['Core/authserver.exe'] };
const portList = values => [...new Set(values.map(Number).filter(port => port > 0 && port < 65536))];

// Windows Firewall: one inbound rule for the login and world ports (the realms' too), and our programs allowed on
// those ports only (so Windows never asks again, and the remote console port stays closed). Block rules on our
// programs are removed only when the player asked for it (blocks, from firewallBlocks): Windows makes them when its
// "allow access" window is cancelled, and a block rule wins over every allow rule. Needs the administrator: Windows
// asks the player (UAC); nothing is done without that consent.
// The shared page of the dashboard (dashboardPort, 0 = off) gets its own rule, for the home network only
// (remoteip=LocalSubnet): its account page is not for the Internet. Off, its rule is removed.
function firewallScript(root, ports, { blocks = [], dashboardPort = 0 } = {}) {
  const name = `SquidBots ${path.basename(root)}`.replace(/[^\w .-]/g, '');
  const list = portList([ports.auth, ports.world, ...(ports.extra || [])]);
  const worlds = portList([ports.world, ...(ports.extra || [])]);
  const program = (id, exe, open) => [
    `netsh advfirewall firewall delete rule name="${name} ${id}" | Out-Null`,
    ...(open.length && require('node:fs').existsSync(path.join(root, exe)) ? [`netsh advfirewall firewall add rule name="${name} ${id}" dir=in action=allow program="${path.join(root, exe)}" protocol=TCP localport=${open.join(',')}`] : []),
  ];
  const lines = [
    `netsh advfirewall firewall delete rule name="${name} ports" | Out-Null`,
    `netsh advfirewall firewall add rule name="${name} ports" dir=in action=allow protocol=TCP localport=${list.join(',')}`,
    // The program rules of older launchers (every port of the worldservers) are removed.
    ...[0, 1, 2].map(index => `netsh advfirewall firewall delete rule name="${name} program ${index}" | Out-Null`),
    ...PROGRAMS.world.flatMap((exe, index) => program(`world ${index}`, exe, worlds)),
    ...PROGRAMS.auth.flatMap((exe, index) => program(`auth ${index}`, exe, portList([ports.auth]))),
    ...blocks.filter(rule => /^[\w{}-]{1,80}$/.test(rule.name)).map(rule => `Remove-NetFirewallRule -Name '${rule.name}' -ErrorAction SilentlyContinue`),
    `netsh advfirewall firewall delete rule name="${name} dashboard" | Out-Null`,
    ...portList([dashboardPort]).map(port => `netsh advfirewall firewall add rule name="${name} dashboard" dir=in action=allow protocol=TCP localport=${port} remoteip=LocalSubnet`),
  ];
  return lines;
}

function openFirewall(root, ports, options = {}) {
  const lines = firewallScript(root, ports, options);
  // The commands go in a script file run elevated: no quoting through two shells.
  const script = path.join(os.tmpdir(), `squidbots-firewall-${process.pid}.ps1`);
  return fs.writeFile(script, lines.join('\r\n') + '\r\n').then(() => new Promise((resolve, reject) => {
    const elevate = `try { Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','${script.replace(/'/g, "''")}'; exit 0 } catch { exit 1 }`;
    const child = spawn('powershell.exe', ['-NoProfile', '-Command', elevate], { windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => {
      fs.unlink(script).catch(() => {});
      if (code === 0) resolve(true); else reject(new Error('The firewall was not changed (administrator refused or cancelled).'));
    });
  }));
}

// The enabled inbound Block rules on a program of this server, read from the rules Windows keeps in the registry
// (no administrator needed, a fraction of a second; Get-NetFirewallRule takes seconds).
const RULES_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\FirewallRules';
function parseBlocks(text, root) {
  const folder = `${path.resolve(root).toLowerCase()}\\`;
  return String(text || '').split(/\r?\n/).map(line => /^\s*(\S+)\s+REG_SZ\s+(.*)$/.exec(line)).filter(Boolean).map(([, name, value]) => {
    const fields = Object.fromEntries(value.split('|').filter(part => part.includes('=')).map(part => [part.slice(0, part.indexOf('=')).toLowerCase(), part.slice(part.indexOf('=') + 1)]));
    return { name, display: fields.name || name, program: fields.app || '', block: /^block$/i.test(fields.action || ''), active: /^true$/i.test(fields.active || ''), inbound: /^in$/i.test(fields.dir || '') };
  }).filter(rule => rule.block && rule.active && rule.inbound && rule.program.toLowerCase().startsWith(folder)).map(({ name, display, program }) => ({ name, display, program }));
}
function firewallBlocks(root) {
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise(resolve => {
    require('node:child_process').execFile('reg.exe', ['query', RULES_KEY], { windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 * 1024 }, (error, out) => resolve(error ? [] : parseBlocks(out, root)));
  });
}

// The account made at the install (LOCAL, password LOCAL) is an administrator. While other PCs may connect, it is locked
// to this PC (account.locked with last_ip): the game here (127.0.0.1) keeps it, any other address is refused. Only while
// its password is still the one of the install: a player who changed it plays from any PC. The same rule as the
// server's own Scripts/manage.py (3.4.3 and later), which also lifts the lock when the password was changed; the file
// below tells both that the lock is ours, so a lock the player put is never lifted. Nothing here changes a password.
const LOCK_MARK = '.state/local-account-locked';
const SRP_N = BigInt('0x894B645E89E1535BBDAD5B8B290650530801B18EBFBF5E8FAB3C82872A3E9BB7');
const littleEndian = bytes => BigInt(`0x${Buffer.from(bytes).reverse().toString('hex')}`);
// The SRP6 verifier of the server (account.verifier, little-endian) for a name and a password, both in capitals.
function verifierOf(name, password, salt) {
  const sha1 = (...parts) => require('node:crypto').createHash('sha1').update(Buffer.concat(parts)).digest();
  let exponent = littleEndian(sha1(Buffer.from(salt, 'hex'), sha1(Buffer.from(`${String(name).toUpperCase()}:${String(password).toUpperCase()}`))));
  let base = 7n;
  let result = 1n;
  for (; exponent > 0n; exponent >>= 1n) { if (exponent & 1n) result = (result * base) % SRP_N; base = (base * base) % SRP_N; }
  return result;
}
const passwordIs = (name, password, salt, verifier) => verifierOf(name, password, salt) === littleEndian(Buffer.from(verifier, 'hex'));
const installPassword = (salt, verifier) => passwordIs('LOCAL', 'LOCAL', salt, verifier);
const verifierHex = value => Buffer.from(value.toString(16).padStart(64, '0'), 'hex').reverse().toString('hex').toUpperCase();

// rows: "locked, last_ip, hex salt, hex verifier". 'open' is the only state to act on, 'changed' when the password was
// changed by the player.
function localAccount(rows) {
  if (!rows.length) return 'absent';
  const [locked, ip, salt, verifier] = String(rows[0]).split('\t');
  const here = Number(locked) === 1 && ip === '127.0.0.1';
  if (!installPassword(salt, verifier)) return here ? 'changed-locked' : 'changed';
  return here ? 'locked' : 'open';
}

// Back to « This PC only », the lock stays: 127.0.0.1 is then the only address anyway.
// backup: the database of this server (ready() refuses the MySQL of another one). Returns what was done or why not.
async function protectLocal(root, backup) {
  if ((await readNetwork(root)).mode !== 'open') return 'closed';
  await backup.ready();
  const state = localAccount(await backup.query("SELECT locked, last_ip, HEX(salt), HEX(verifier) FROM acore_auth.account WHERE username = 'LOCAL'"));
  const mark = path.join(root, LOCK_MARK);
  if (state === 'changed-locked' && await fs.access(mark).then(() => true, () => false)) {
    await backup.query("UPDATE acore_auth.account SET locked = 0 WHERE username = 'LOCAL'");
    await fs.rm(mark, { force: true });
    return 'released';
  }
  if (state !== 'open') return state;
  await fs.mkdir(path.dirname(mark), { recursive: true }).then(() => fs.writeFile(mark, '')).catch(() => {});
  await backup.query("UPDATE acore_auth.account SET locked = 1, last_ip = '127.0.0.1' WHERE username = 'LOCAL'");
  return 'done';
}

// The account the launcher, the dashboard and the update tool log in to the world console with (Settings\repack.json
// raUsername / raPassword, LOCAL / local at the install). A player who changes the password of LOCAL in the game breaks
// that console everywhere (Pilote 13/12). 'ok', 'absent' (no such account) or 'changed' (its password is no longer the
// one of repack.json). The password itself is never returned nor written to a log.
const CONSOLE_NAME = 'SQUIDCONSOLE';
const readRepack = async root => JSON.parse((await fs.readFile(path.join(root, 'Settings', 'repack.json'), 'utf8')).replace(/^﻿/, ''));
async function consoleAccount(root, backup) {
  const settings = await readRepack(root);
  const name = String(settings.raUsername || 'local').toUpperCase();
  if (!/^[A-Z0-9]{3,17}$/.test(name)) return { state: 'absent', name };
  await backup.ready();
  const rows = await backup.query(`SELECT HEX(salt), HEX(verifier) FROM acore_auth.account WHERE username = '${name}'`);
  // No account at all: the database is still being made (first start), nothing to tell yet.
  if (!rows.length) return Number((await backup.query('SELECT COUNT(*) FROM acore_auth.account'))[0]) > 0 ? { state: 'absent', name } : null;
  const [salt, verifier] = String(rows[0]).split('\t');
  return { state: passwordIs(name, settings.raPassword ?? 'local', salt, verifier) ? 'ok' : 'changed', name };
}

// On the player's choice only: an administrator account of the console alone (SQUIDCONSOLE, a random password, locked
// to 127.0.0.1, where the console runs), written to raUsername / raPassword; the other keys of repack.json are kept.
async function ownConsoleAccount(root, backup) {
  const crypto = require('node:crypto');
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const password = [...crypto.randomBytes(16)].map(byte => letters[byte % letters.length]).join('');
  const salt = crypto.randomBytes(32).toString('hex').toUpperCase();
  const verifier = verifierHex(verifierOf(CONSOLE_NAME, password, salt));
  await backup.ready();
  await backup.query(`INSERT INTO acore_auth.account (username, salt, verifier, locked, last_ip, expansion) VALUES ('${CONSOLE_NAME}', UNHEX('${salt}'), UNHEX('${verifier}'), 1, '127.0.0.1', 2) ON DUPLICATE KEY UPDATE salt = VALUES(salt), verifier = VALUES(verifier), locked = 1, last_ip = '127.0.0.1'`);
  await backup.query(`INSERT INTO acore_auth.account_access (id, gmlevel, RealmID) SELECT id, 3, -1 FROM acore_auth.account WHERE username = '${CONSOLE_NAME}' ON DUPLICATE KEY UPDATE gmlevel = 3`);
  const file = path.join(root, 'Settings', 'repack.json');
  const settings = await readRepack(root);
  await fs.writeFile(`${file}.tmp`, JSON.stringify({ ...settings, raUsername: CONSOLE_NAME.toLowerCase(), raPassword: password }, null, 4));
  await fs.rename(`${file}.tmp`, file);
  return { state: 'ok', name: CONSOLE_NAME };
}

module.exports = { CONSOLE_NAME, verifierOf, verifierHex, passwordIs, consoleAccount, ownConsoleAccount, localAccount, protectLocal, readNetwork, saveNetwork, applyNetwork, lanAddresses, openFirewall, firewallScript, firewallBlocks, parseBlocks };
