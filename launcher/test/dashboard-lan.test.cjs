'use strict';
// The bots dashboard follows « Who can join »: its shared page with a login ("access": { port, listen }, 3.4.3 and
// later) is turned on when the server opens to other PCs, with a firewall rule for the home network only; off again
// when it goes back to « This PC only », only if the launcher turned it on. Every other key of dashboard.json stays,
// the private page (port, 127.0.0.1) above all; lanPort (the read-only page) is never used.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Dashboard, ACCESS_PORT } = require('../src/dashboard.cjs');
const { firewallScript } = require('../src/network.cjs');

function repack(settings, version = '3.4.3') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-lan-'));
  const folder = path.join(root, 'CoA-Bots', 'Tools', 'Dashboard');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'squidbots.py'), '');
  if (version) fs.writeFileSync(path.join(folder, 'VERSION'), `${version}\n`);
  if (settings !== undefined) fs.writeFileSync(path.join(folder, 'dashboard.json'), typeof settings === 'string' ? settings : JSON.stringify(settings, null, 2));
  return { root, file: path.join(folder, 'dashboard.json') };
}
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

test('opening turns the shared page on (port 8090, every card), the other keys kept; back to local takes it away', async () => {
  const before = { port: 8088, lanPort: 0, footer: 'x', access: { tickets: 2 } };
  const { root, file } = repack(before);
  const dashboard = new Dashboard();
  assert.strictEqual(ACCESS_PORT, 8090);
  assert.strictEqual(await dashboard.setShared(root, true), 'on');
  assert.deepStrictEqual(read(file), { ...before, access: { tickets: 2, port: 8090, listen: '0.0.0.0' } });
  assert.deepStrictEqual(await dashboard.shared(root), { port: 8090, ours: true });
  assert.strictEqual(await dashboard.setShared(root, false), 'off');
  assert.deepStrictEqual(read(file), before);
  assert.deepStrictEqual(await dashboard.shared(root), { port: 0, ours: false });
});

test('a listen address the player chose is kept, and taken away with nothing else; access made by us is removed whole', async () => {
  const { root, file } = repack({ port: 8088, access: { listen: '192.168.1.20' } });
  const dashboard = new Dashboard();
  assert.strictEqual(await dashboard.setShared(root, true), 'on');
  assert.deepStrictEqual(read(file).access, { listen: '192.168.1.20', port: 8090 });
  await dashboard.setShared(root, false);
  assert.deepStrictEqual(read(file), { port: 8088, access: { listen: '192.168.1.20' } });
  const bare = repack({ port: 8088 });
  await dashboard.setShared(bare.root, true);
  await dashboard.setShared(bare.root, false);
  assert.deepStrictEqual(read(bare.file), { port: 8088 });
});

test('never the port of the private page nor of lanPort', async () => {
  const { root, file } = repack({ port: 8090, lanPort: 8091 });
  assert.strictEqual(await new Dashboard().setShared(root, true), 'on');
  assert.strictEqual(read(file).access.port, 8092);
  assert.strictEqual(read(file).port, 8090);
});

test('a page the player turned on is never turned off by the launcher, nor its port changed', async () => {
  const { root, file } = repack({ access: { port: 9000, listen: '0.0.0.0' } });
  const dashboard = new Dashboard();
  assert.strictEqual(await dashboard.setShared(root, true), 'kept');
  assert.strictEqual(await dashboard.setShared(root, false), 'kept');
  assert.deepStrictEqual(read(file).access, { port: 9000, listen: '0.0.0.0' });
});

test('a dashboard before 3.4.3 (no login page): nothing written; no file yet: made; broken: left alone; none: nothing', async () => {
  const old = repack({ port: 8088 }, '3.4.2');
  assert.strictEqual(await new Dashboard().setShared(old.root, true), 'old');
  assert.deepStrictEqual(read(old.file), { port: 8088 });
  const unknown = repack({ port: 8088 }, '');
  assert.strictEqual(await new Dashboard().setShared(unknown.root, true), 'old');
  const fresh = repack();
  assert.strictEqual(await new Dashboard().setShared(fresh.root, true), 'on');
  assert.deepStrictEqual(read(fresh.file), { access: { port: 8090, listen: '0.0.0.0' } });
  const broken = repack('{ "port": 8088, ');
  assert.strictEqual(await new Dashboard().setShared(broken.root, true), 'kept');
  assert.strictEqual(fs.readFileSync(broken.file, 'utf8'), '{ "port": 8088, ');
  const none = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-none-'));
  assert.strictEqual(await new Dashboard().setShared(none, true), 'none');
  assert.ok(!fs.existsSync(path.join(none, '.state')));
});

test('the firewall script: a home-network rule for the shared page, removed when it is off', () => {
  const root = 'C:\\Games\\MyServer';
  const on = firewallScript(root, { auth: 3724, world: 8085 }, { dashboardPort: 8090 }).join('\n');
  assert.match(on, /delete rule name="SquidBots MyServer dashboard"/);
  assert.match(on, /add rule name="SquidBots MyServer dashboard" dir=in action=allow protocol=TCP localport=8090 remoteip=LocalSubnet/);
  assert.match(on, /add rule name="SquidBots MyServer ports" dir=in action=allow protocol=TCP localport=3724,8085\n/);
  const off = firewallScript(root, { auth: 3724, world: 8085 }).join('\n');
  assert.match(off, /delete rule name="SquidBots MyServer dashboard"/);
  assert.doesNotMatch(off, /add rule name="SquidBots MyServer dashboard"/);
  assert.doesNotMatch(off, /8090/);
});
