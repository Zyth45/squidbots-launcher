'use strict';
// The dashboard's port: one already open is used as it is (the next dashboard refuses a port still taken), and a
// stop waits until the old one has exited and its port is free before a new one may start.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Dashboard, portOpen } = require('../src/dashboard.cjs');

const freePort = () => new Promise(resolve => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

function fakeRoot(port) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-port-'));
  const folder = path.join(root, 'CoA-Bots', 'Tools', 'Dashboard');
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(path.join(root, 'Runtime', 'python'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'squidbots.py'), '');
  fs.writeFileSync(path.join(root, 'Runtime', 'python', 'python.exe'), '');
  fs.writeFileSync(path.join(folder, 'dashboard.json'), JSON.stringify({ port }));
  return root;
}

test('a dashboard already open on the port: the launcher starts no second one', async () => {
  const port = await freePort();
  const root = fakeRoot(port);
  const other = net.createServer().listen(port, '127.0.0.1');
  await new Promise(resolve => other.once('listening', resolve));
  try {
    const dashboard = new Dashboard();
    // python.exe is an empty file here: a spawn would fail, so a status back means nothing was started.
    const status = await dashboard.start(root);
    assert.strictEqual(status.running, true);
    assert.strictEqual(status.managed, false);
    assert.strictEqual(dashboard.child, null);
  } finally { other.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('stop waits until the old dashboard has exited and its port is free', async () => {
  const port = await freePort();
  const root = fakeRoot(port);
  const child = spawn(process.execPath, ['-e', `require('net').createServer().listen(${port}, '127.0.0.1')`], { stdio: 'ignore' });
  try {
    const dashboard = new Dashboard();
    dashboard.child = child;
    dashboard.root = root;
    const deadline = Date.now() + 10000;
    while (!await portOpen(port) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    assert.strictEqual(await portOpen(port), true);
    await dashboard.stop();
    assert.ok(child.exitCode !== null || child.signalCode !== null, 'the old dashboard has exited');
    assert.strictEqual(await portOpen(port), false, 'its port is free');
    assert.strictEqual(dashboard.child, null);
  } finally { if (child.exitCode === null) child.kill(); fs.rmSync(root, { recursive: true, force: true }); }
});
