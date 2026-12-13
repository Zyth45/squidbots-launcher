const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const network = require('../src/network.cjs');

// A server folder with its Settings\repack.json, and a database of accounts behind backup.query.
function server(settings) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'console-account-'));
  fs.mkdirSync(path.join(root, 'Settings'));
  fs.writeFileSync(path.join(root, 'Settings', 'repack.json'), `﻿${JSON.stringify(settings, null, 4)}`);
  const accounts = {};
  const sql = [];
  const backup = {
    ready: async () => {},
    query: async text => {
      sql.push(text);
      if (text.includes('COUNT(*)')) return [String(Object.keys(accounts).length)];
      let m = text.match(/WHERE username = '([A-Z0-9]+)'$/);
      if (m && text.startsWith('SELECT')) return accounts[m[1]] ? [`${accounts[m[1]].salt}\t${accounts[m[1]].verifier}`] : [];
      m = text.match(/VALUES \('([A-Z0-9]+)', UNHEX\('([0-9A-F]+)'\), UNHEX\('([0-9A-F]+)'\)/);
      if (m) accounts[m[1]] = { salt: m[2], verifier: m[3] };
      return [];
    },
  };
  const add = (name, password) => {
    const salt = 'AB'.repeat(32);
    accounts[name] = { salt, verifier: network.verifierHex(network.verifierOf(name, password, salt)) };
  };
  return { root, backup, add, sql, accounts, read: () => JSON.parse(fs.readFileSync(path.join(root, 'Settings', 'repack.json'), 'utf8').replace(/^﻿/, '')) };
}

test('the console account of repack.json: ok, changed or absent, never its password', async () => {
  const s = server({ raPort: 3443, raUsername: 'local', raPassword: 'local' });
  assert.equal(await network.consoleAccount(s.root, s.backup), null, 'no account yet: the database is being made');
  s.add('PLAYER', 'secret');
  assert.deepEqual(await network.consoleAccount(s.root, s.backup), { state: 'absent', name: 'LOCAL' });
  s.add('LOCAL', 'LOCAL');
  assert.deepEqual(await network.consoleAccount(s.root, s.backup), { state: 'ok', name: 'LOCAL' });
  s.add('LOCAL', 'MyNewPass1');
  const changed = await network.consoleAccount(s.root, s.backup);
  assert.deepEqual(changed, { state: 'changed', name: 'LOCAL' });
  assert.ok(!JSON.stringify(changed).toLowerCase().includes('mynewpass1'));
});

test('the verifier of the install password is the one the server checks', () => {
  const salt = '12'.repeat(32);
  const verifier = network.verifierHex(network.verifierOf('LOCAL', 'LOCAL', salt));
  assert.equal(network.localAccount([`0\t1.2.3.4\t${salt}\t${verifier}`]), 'open');
  assert.equal(network.passwordIs('local', 'local', salt, verifier), true);
  assert.equal(network.passwordIs('LOCAL', 'other', salt, verifier), false);
});

test('its own console account: created locked to this PC, written to repack.json, the other keys kept', async () => {
  const s = server({ raPort: 3443, raUsername: 'local', raPassword: 'local', mysqlPort: 13307 });
  s.add('LOCAL', 'changed');
  const done = await network.ownConsoleAccount(s.root, s.backup);
  assert.deepEqual(done, { state: 'ok', name: network.CONSOLE_NAME });
  const settings = s.read();
  assert.equal(settings.raPort, 3443);
  assert.equal(settings.mysqlPort, 13307);
  assert.equal(settings.raUsername.toUpperCase(), network.CONSOLE_NAME);
  assert.match(settings.raPassword, /^[A-Z0-9]{16}$/);
  assert.ok(s.sql.every(text => !text.includes(settings.raPassword)), 'the password never goes into a query');
  assert.ok(s.sql.some(text => /locked = 1, last_ip = '127\.0\.0\.1'/.test(text)));
  assert.ok(s.sql.some(text => /account_access .*SELECT id, 3, -1/.test(text)));
  assert.deepEqual(await network.consoleAccount(s.root, s.backup), { state: 'ok', name: network.CONSOLE_NAME });
  assert.ok(!fs.existsSync(path.join(s.root, 'Settings', 'repack.json.tmp')));
});
