'use strict';
// The bots dashboard follows « Who can join »: its shared page (lanPort) is turned on when the server opens to other
// PCs, with a firewall rule for the home network only; off again when it goes back to « This PC only », only if the
// launcher turned it on. Every other key of dashboard.json stays as it is.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Dashboard, LAN_DEFAULT_PORT } = require('../src/dashboard.cjs');
const { firewallScript } = require('../src/network.cjs');

function repack(settings) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-lan-'));
  const folder = path.join(root, 'CoA-Bots', 'Tools', 'Dashboard');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'squidbots.py'), '');
  if (settings !== undefined) fs.writeFileSync(path.join(folder, 'dashboard.json'), typeof settings === 'string' ? settings : JSON.stringify(settings, null, 2));
  return { root, file: path.join(folder, 'dashboard.json') };
}
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

test('opening turns the shared page on, the other keys kept; back to local turns it off', async () => {
  const { root, file } = repack({ port: 8090, lanPort: 0, lanListen: '0.0.0.0', restartWorld: false, theme: 'dark' });
  const dashboard = new Dashboard();
  assert.strictEqual(await dashboard.setShared(root, true), 'on');
  assert.deepStrictEqual(read(file), { port: 8090, lanPort: LAN_DEFAULT_PORT, lanListen: '0.0.0.0', restartWorld: false, theme: 'dark' });
  assert.deepStrictEqual(await dashboard.shared(root), { port: LAN_DEFAULT_PORT, ours: true });
  assert.strictEqual(await dashboard.setShared(root, false), 'off');
  assert.deepStrictEqual(read(file), { port: 8090, lanPort: 0, lanListen: '0.0.0.0', restartWorld: false, theme: 'dark' });
  assert.deepStrictEqual(await dashboard.shared(root), { port: 0, ours: false });
});

test('a page the player turned on is never turned off by the launcher, nor its port changed', async () => {
  const { root, file } = repack({ lanPort: 9000 });
  const dashboard = new Dashboard();
  assert.strictEqual(await dashboard.setShared(root, true), 'kept');
  assert.strictEqual(read(file).lanPort, 9000);
  assert.strictEqual(await dashboard.setShared(root, false), 'kept');
  assert.strictEqual(read(file).lanPort, 9000);
});

test('no dashboard.json yet: made with the shared page only; a broken one is left alone; no dashboard: nothing', async () => {
  const fresh = repack();
  assert.strictEqual(await new Dashboard().setShared(fresh.root, true), 'on');
  assert.deepStrictEqual(read(fresh.file), { lanPort: LAN_DEFAULT_PORT });
  const broken = repack('{ "port": 8088, ');
  assert.strictEqual(await new Dashboard().setShared(broken.root, true), 'kept');
  assert.strictEqual(fs.readFileSync(broken.file, 'utf8'), '{ "port": 8088, ');
  const none = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-none-'));
  assert.strictEqual(await new Dashboard().setShared(none, true), 'none');
  assert.ok(!fs.existsSync(path.join(none, '.state')));
});

test('the firewall script: a home-network rule for the shared page, removed when it is off', () => {
  const root = 'C:\\Games\\MyServer';
  const on = firewallScript(root, { auth: 3724, world: 8085 }, { dashboardPort: 8089 }).join('\n');
  assert.match(on, /delete rule name="SquidBots MyServer dashboard"/);
  assert.match(on, /add rule name="SquidBots MyServer dashboard" dir=in action=allow protocol=TCP localport=8089 remoteip=LocalSubnet/);
  assert.match(on, /add rule name="SquidBots MyServer ports" dir=in action=allow protocol=TCP localport=3724,8085\n/);
  const off = firewallScript(root, { auth: 3724, world: 8085 }).join('\n');
  assert.match(off, /delete rule name="SquidBots MyServer dashboard"/);
  assert.doesNotMatch(off, /add rule name="SquidBots MyServer dashboard"/);
  assert.doesNotMatch(off, /8089/);
});
