'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const network = require('../src/network.cjs');

function repack({ bind = '127.0.0.1', address = '127.0.0.1', name = 'AzerothCore' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'net-'));
  fs.mkdirSync(path.join(root, 'Settings'));
  fs.mkdirSync(path.join(root, 'Scripts'));
  for (const file of ['authserver', 'worldserver']) fs.writeFileSync(path.join(root, 'Settings', `${file}.conf.template`), `# BindIP\nBindIP = "${bind}"\n`);
  fs.writeFileSync(path.join(root, 'Scripts', 'manage.py'), `        mysql(f"UPDATE acore_auth.realmlist SET name='${name}',address='${address}',"\n`);
  return root;
}
const read = (root, file) => fs.readFileSync(path.join(root, ...file.split('/')), 'utf8');

test('a server opened by hand is shown as it is and never rewritten before a start', async () => {
  const root = repack({ bind: '0.0.0.0', address: 'play.example.org', name: 'My Realm' });
  const seen = await network.readNetwork(root);
  assert.deepEqual(seen, { mode: 'open', address: 'play.example.org', name: 'My Realm', chosen: false });
  assert.deepEqual(await network.applyNetwork(root), []);
  assert.match(read(root, 'Settings/authserver.conf.template'), /BindIP = "0.0.0.0"/);
  assert.match(read(root, 'Scripts/manage.py'), /name='My Realm',address='play.example.org'/);
});

test('a choice saved in the launcher is applied again after an update put the files back', async () => {
  const root = repack();
  await network.saveNetwork(root, { mode: 'open', address: '192.168.1.83', name: 'Squid' });
  fs.writeFileSync(path.join(root, 'Scripts', 'manage.py'), `        mysql(f"UPDATE acore_auth.realmlist SET name='AzerothCore',address='127.0.0.1',"\n`);
  assert.deepEqual(await network.applyNetwork(root), ['Scripts/manage.py']);
  assert.match(read(root, 'Scripts/manage.py'), /name='Squid',address='192.168.1.83'/);
  assert.match(read(root, 'Settings/worldserver.conf.template'), /BindIP = "0.0.0.0"/);
});

test('the remote console stays on this PC, and no temporary file is left', async () => {
  const root = repack();
  fs.appendFileSync(path.join(root, 'Settings', 'worldserver.conf.template'), 'Ra.IP = "0.0.0.0"\n');
  await network.saveNetwork(root, { mode: 'open', address: '192.168.1.83', name: 'Squid' });
  assert.match(read(root, 'Settings/worldserver.conf.template'), /Ra\.IP = "127\.0\.0\.1"/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'Settings')).filter(name => name.includes('.tmp-')), []);
});

test('firewall: only the active inbound Block rules on a program of this server are found', () => {
  const { parseBlocks } = require('../src/network.cjs');
  const win = text => text.replace(/\//g, '\\');
  const out = [
    win('HKEY_LOCAL_MACHINE/SYSTEM/CurrentControlSet/Services/SharedAccess/Parameters/FirewallPolicy/FirewallRules'),
    win('    {A1}    REG_SZ    v2.33|Action=Block|Active=TRUE|Dir=In|Protocol=6|App=C:/CoA-Server/CoA-Bots/Core/worldserver.exe|Name=worldserver.exe|'),
    win('    {A2}    REG_SZ    v2.33|Action=Allow|Active=TRUE|Dir=In|App=C:/CoA-Server/Core/authserver.exe|Name=authserver.exe|'),
    win('    {A3}    REG_SZ    v2.33|Action=Block|Active=FALSE|Dir=In|App=C:/CoA-Server/Core/authserver.exe|Name=authserver.exe|'),
    win('    {A4}    REG_SZ    v2.33|Action=Block|Active=TRUE|Dir=Out|App=C:/CoA-Server/Core/authserver.exe|Name=authserver.exe|'),
    win('    {A5}    REG_SZ    v2.33|Action=Block|Active=TRUE|Dir=In|App=C:/CoA-Server-old/Core/authserver.exe|Name=old|'),
  ].join('\r\n');
  assert.deepEqual(parseBlocks(out, win('C:/CoA-Server')), [{ name: '{A1}', display: 'worldserver.exe', program: win('C:/CoA-Server/CoA-Bots/Core/worldserver.exe') }]);
});

// As Scripts/coa_assemble.py makes an account (srp6): salt and verifier of LOCAL with this password.
function credentials(password, salt = require('node:crypto').randomBytes(32)) {
  const N = BigInt('0x894B645E89E1535BBDAD5B8B290650530801B18EBFBF5E8FAB3C82872A3E9BB7');
  const sha1 = data => require('node:crypto').createHash('sha1').update(data).digest();
  let x = BigInt('0x' + Buffer.from(sha1(Buffer.concat([salt, sha1('LOCAL:' + password.toUpperCase())]))).reverse().toString('hex'));
  let base = 7n, v = 1n;
  for (; x > 0n; x >>= 1n) { if (x & 1n) v = (v * base) % N; base = (base * base) % N; }
  return salt.toString('hex').toUpperCase() + '\t' + Buffer.from(v.toString(16).padStart(64, '0'), 'hex').reverse().toString('hex').toUpperCase();
}

test('the LOCAL account: locked to this PC, open, absent, or with a password of the player', () => {
  assert.equal(network.localAccount(['1\t127.0.0.1\t' + credentials('local')]), 'locked');
  assert.equal(network.localAccount(['0\t127.0.0.1\t' + credentials('local')]), 'open');
  assert.equal(network.localAccount(['1\t192.168.1.83\t' + credentials('local')]), 'open');
  assert.equal(network.localAccount(['0\t127.0.0.1\t' + credentials('mine123')]), 'changed');
  assert.equal(network.localAccount(['1\t127.0.0.1\t' + credentials('mine123')]), 'changed-locked');
  assert.equal(network.localAccount([]), 'absent');
});

test('LOCAL is locked while other PCs may connect and its password is the one of the install; our lock goes when the player changes it', async () => {
  const root = repack();
  const mark = path.join(root, '.state', 'local-account-locked');
  let lock = '0\t192.168.1.50';
  let secret = credentials('local');
  const asked = [];
  const backup = { ready: async () => {}, query: async sql => { asked.push(sql); if (/locked = 1/.test(sql)) lock = '1\t127.0.0.1'; if (/locked = 0/.test(sql)) lock = '0\t127.0.0.1'; return /^SELECT/.test(sql) ? [lock + '\t' + secret] : []; } };
  assert.equal(await network.protectLocal(root, backup), 'closed');
  assert.equal(asked.length, 0);
  await network.saveNetwork(root, { mode: 'open', address: '192.168.1.83', name: 'Squid' });
  assert.equal(await network.protectLocal(root, backup), 'done');
  assert.ok(fs.existsSync(mark));
  assert.equal(await network.protectLocal(root, backup), 'locked');
  secret = credentials('mine123');
  assert.equal(await network.protectLocal(root, backup), 'released');
  assert.ok(!fs.existsSync(mark));
  assert.equal(await network.protectLocal(root, backup), 'changed');
  // A lock the player put (no mark) stays.
  lock = '1\t127.0.0.1';
  assert.equal(await network.protectLocal(root, backup), 'changed-locked');
  assert.equal(lock, '1\t127.0.0.1');
  const writes = asked.filter(sql => !/^SELECT/.test(sql));
  assert.equal(writes.length, 2);
  for (const sql of writes) { assert.doesNotMatch(sql, /salt|verifier|rndbot/i); assert.match(sql, /WHERE username = 'LOCAL'$/); }
  // A server opened by hand, before any choice in the launcher, is protected too; the MySQL of another server is never written.
  lock = '0\t'; secret = credentials('local');
  assert.equal(await network.protectLocal(repack({ bind: '0.0.0.0', address: 'play.example.org' }), backup), 'done');
  await assert.rejects(network.protectLocal(root, { ...backup, ready: async () => { throw new Error('another server'); } }), /another server/);
});
