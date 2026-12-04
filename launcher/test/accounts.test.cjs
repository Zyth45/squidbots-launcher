'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const accounts = require('../src/accounts.cjs');

function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-'));
  fs.mkdirSync(path.join(root, 'Settings'));
  fs.writeFileSync(path.join(root, 'Settings', 'repack.json'), JSON.stringify({ raUsername: 'console1' }));
  const rows = new Map([['LOCAL', 3], ['CONSOLE1', 3], ['AHBOT', 0], ['RNDBOT12', 0], ['RNDWC3', 0], ['FRIEND', 0]]);
  const asked = [];
  const control = {
    commands: { console: {} },
    createAccount: async (name, password, level, { change = false } = {}) => { asked.push([change ? 'password' : 'create', name, level]); if (!change) rows.set(name.toUpperCase(), level); return 'ok'; },
    accountLevel: async (name, level) => { asked.push(['level', name, level]); rows.set(name.toUpperCase(), level); return 'ok'; },
  };
  return { root, rows, asked, control, backup: { query: async () => [...rows].map(([name, level]) => name + '	' + level) } };
}

test('the rights of the accounts: chosen at the creation, changed later, the accounts of the server left alone', async () => {
  const w = world();
  assert.deepEqual(await accounts.list(w.root, w.backup), [{ name: 'FRIEND', level: 0 }]);
  await accounts.create(w.root, w.backup, w.control, 'Helper', 'secret1', 2);
  assert.equal(w.rows.get('HELPER'), 2);
  assert.deepEqual((await accounts.setLevel(w.root, w.backup, w.control, 'FRIEND', 1)).find(item => item.name === 'FRIEND'), { name: 'FRIEND', level: 1 });
  await accounts.password(w.root, w.control, 'FRIEND', 'secret2');
  const before = w.asked.length;
  for (const name of ['LOCAL', 'local', 'console1', 'AHBOT', 'rndbot12', 'RNDWC3']) {
    await assert.rejects(accounts.setLevel(w.root, w.backup, w.control, name, 0), /belongs to the server/);
    await assert.rejects(accounts.password(w.root, w.control, name, 'secret3'), /belongs to the server/);
    await assert.rejects(accounts.create(w.root, w.backup, w.control, name, 'secret3', 3), /belongs to the server/);
  }
  // An existing account never gets rights through « Create ».
  await assert.rejects(accounts.create(w.root, w.backup, w.control, 'friend', 'secret3', 3), /already exists/);
  await assert.rejects(accounts.create(w.root, w.backup, w.control, 'Robert', 'ROBERT', 0), /must not be the name/);
  await assert.rejects(accounts.password(w.root, w.control, 'FRIEND', 'friend'), /must not be the name/);
  await assert.rejects(accounts.create(w.root, w.backup, w.control, 'Robert', 'secret3', 4), /Choose the rights/);
  await assert.rejects(accounts.setLevel(w.root, w.backup, w.control, 'NOBODY', 1), /No account/);
  assert.equal(w.asked.length, before);
});
