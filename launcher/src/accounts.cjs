'use strict';
// The game accounts made in the launcher and their rights (account_access.gmlevel, RealmID -1: every realm).
// 0 player, 1 moderator, 2 game master, 3 administrator. Never touched here: LOCAL and the account the repack's console
// logs in with (administrators the server needs), the accounts of the bots and of the auction house.
const fs = require('node:fs/promises');
const path = require('node:path');
const { botPrefix } = require('./bot-achievements.cjs');
const { MODES } = require('./realms.cjs');

const NAME = /^[A-Za-z0-9]{3,17}$/;
const levelOf = value => { const level = Number(value); if (!Number.isInteger(level) || level < 0 || level > 3) throw new Error('Choose the rights of the account.'); return level; };

async function guard(root) {
  const bots = [...new Set([await botPrefix(root), 'RNDBOT', 'AHBOT', ...Object.values(MODES).map(mode => String(mode.prefix || '').toUpperCase())])].filter(Boolean);
  const settings = await fs.readFile(path.join(root, 'Settings', 'repack.json'), 'utf8').then(text => JSON.parse(text.replace(/^﻿/, ''))).catch(() => ({}));
  const own = ['LOCAL', String(settings.raUsername || '').toUpperCase()];
  return name => { const upper = String(name).toUpperCase(); return own.includes(upper) || bots.some(prefix => upper.startsWith(prefix)); };
}

// Every account of a player, with its highest rights.
async function list(root, backup) {
  const own = await guard(root);
  const rows = await backup.query('SELECT a.username, IFNULL(MAX(x.gmlevel), 0) FROM acore_auth.account a LEFT JOIN acore_auth.account_access x ON x.id = a.id GROUP BY a.id, a.username ORDER BY a.username');
  return rows.map(row => { const [name, level] = row.split('\t'); return { name, level: Number(level) || 0 }; }).filter(item => !own(item.name));
}

async function check(root, name) {
  if (!NAME.test(name)) throw new Error('Account names use 3 to 17 letters or digits.');
  if ((await guard(root))(name)) throw new Error('This account belongs to the server: it is not changed here.');
}
const noEcho = (name, password) => { if (String(password).toUpperCase() === name.toUpperCase()) throw new Error('The password must not be the name of the account.'); };
const find = async (root, backup, name) => (await list(root, backup)).find(item => item.name.toUpperCase() === name.toUpperCase());

// The world writes the rights a moment after its answer.
async function reached(root, backup, name, level, wait = 500) {
  for (let i = 0; i < 10; i++) {
    if ((await find(root, backup, name))?.level === level) return true;
    await new Promise(resolve => setTimeout(resolve, wait));
  }
  return false;
}

async function create(root, backup, control, name, password, rights) {
  const level = levelOf(rights);
  await check(root, name);
  noEcho(name, password);
  // The console answers « already exists » and would then give the rights to the account that is there.
  if (await find(root, backup, name)) throw new Error('An account with this name already exists.');
  const output = await control.createAccount(name, password, level);
  if (control.commands.console && !(await reached(root, backup, name, level))) throw new Error(`The account was not made as asked: ${output}`);
  return output;
}

async function password(root, control, name, value) {
  await check(root, name);
  noEcho(name, value);
  return control.createAccount(name, value, 0, { change: true });
}

async function setLevel(root, backup, control, name, rights) {
  const level = levelOf(rights);
  await check(root, name);
  if (!(await find(root, backup, name))) throw new Error('No account with this name.');
  const output = await control.accountLevel(name, level);
  if (control.commands.console && !(await reached(root, backup, name, level))) throw new Error(`The rights were not changed: ${output}`);
  return list(root, backup);
}

module.exports = { list, create, password, setLevel };
