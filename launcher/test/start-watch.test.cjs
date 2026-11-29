'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { ServerControl } = require('../src/server-control.cjs');

// Pilote 29/11, 09:42: the world froze on a saturated disk, the 600 s of the start script then ended the whole tree
// (the world with it), the failure came 10 minutes late and « CoA is starting » stayed on the home page.
const freePort = () => new Promise(resolve => { const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

function control(port, isAlive) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  const world = { id: 'world', name: 'Worldserver', port, startTimeout: 10, start: { exe: 'Runtime/python/python.exe', args: ['start-world'], timeout: 10 } };
  const item = new ServerControl({ root, services: [world], commands: {} });
  item.processAlive = async id => isAlive(id);
  item.watchDelay = 30;
  item.lateDelay = 30;
  return item;
}

// A start script that only waits (its child, the world, may die): ended by the watch through its child handle.
function waitingRun(item, calls) {
  item.run = (command, id, input, secrets, options = {}) => new Promise((resolve, reject) => {
    calls.options = options;
    options.onSpawn?.({ exitCode: null, kill() { calls.killed = (calls.killed || 0) + 1; reject(new Error('python.exe failed (exit 1).')); } });
  });
}

test('the world and its supervisor dead while the script waits: the start fails at once, in words, the script ended', async () => {
  let up = true;
  const item = control(await freePort(), id => up && id === 'world');
  const calls = {};
  waitingRun(item, calls);
  setTimeout(() => { up = false; }, 150);
  const began = Date.now();
  await assert.rejects(item.start('world'), /Worldserver stopped while loading\. Look at its log \(Core\\Logs\\Server\.log\)/);
  assert.ok(Date.now() - began < 3000);
  assert.equal(calls.killed, 1);
  assert.equal(calls.options.keepTree, true);
  assert.equal((await item.status())[0].state, 'stopped');
});

test('nothing seen alive yet (the script still starts MySQL): no death is read, the script goes on', async () => {
  const item = control(await freePort(), () => false);
  const calls = {};
  item.run = (command, id, input, secrets, options = {}) => new Promise((resolve, reject) => {
    options.onSpawn?.({ exitCode: null, kill() { calls.killed = true; } });
    setTimeout(() => reject(new Error('MySQL did not start.')), 400);
  });
  await assert.rejects(item.start('world'), /MySQL did not start/);
  assert.equal(calls.killed, undefined);
});

test('the supervisor alive while the world restarts: not a death', async () => {
  let world = true;
  const item = control(await freePort(), id => id === 'supervisor' || (id === 'world' && world));
  const calls = {};
  item.run = (command, id, input, secrets, options = {}) => new Promise((resolve, reject) => {
    options.onSpawn?.({ exitCode: null, kill() { calls.killed = true; } });
    setTimeout(() => { world = false; }, 100);
    setTimeout(() => reject(new Error('python.exe took too long.')), 500);
  });
  item.services[0].startTimeout = 0.2;
  item.logsChanged = () => 0;
  await assert.rejects(item.start('world'), /still loading after \d+ minutes/);
  assert.equal(calls.killed, undefined);
});

test('a world still alive but silent past its time: the launcher stops waiting, says so, never ends it', async () => {
  const item = control(await freePort(), id => id === 'world');
  const calls = {};
  item.run = (command, id, input, secrets, options = {}) => new Promise((resolve, reject) => {
    options.onSpawn?.({ exitCode: null, kill() { calls.killed = true; } });
    setTimeout(() => reject(new Error('python.exe took too long.')), 300);
  });
  item.services[0].startTimeout = 0.2;
  item.logsChanged = () => 0;
  await assert.rejects(item.start('world'), /Worldserver is still loading after \d+ minutes and does not answer yet\. It was not stopped/);
  assert.equal(calls.killed, undefined);
  assert.equal((await item.status())[0].state, 'starting');
});

test('loading seen only from .state: « starting » until the longest start, then stuck; a dead pid is stopped', async () => {
  let up = true;
  const item = control(await freePort(), id => up && id === 'world');
  item.stuckAfter = 150;
  let [world] = await item.status();
  assert.equal(world.state, 'starting');
  assert.equal(world.stuck, false);
  await new Promise(resolve => setTimeout(resolve, 250));
  [world] = await item.status();
  assert.equal(world.state, 'starting');
  assert.equal(world.stuck, true);
  up = false;
  [world] = await item.status();
  assert.equal(world.state, 'stopped');
  assert.equal(world.stuck, false);
  up = true;
  [world] = await item.status();
  assert.equal(world.stuck, false);
});

test('a start of the launcher in progress is never stuck', async () => {
  const item = control(await freePort(), id => id === 'world');
  item.stuckAfter = 0;
  let release;
  item.run = () => new Promise(resolve => { release = resolve; });
  const job = item.start('world').catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 50));
  const [world] = await item.status();
  assert.equal(world.state, 'starting');
  assert.equal(world.stuck, false);
  release('');
  await job;
});

// The real run(): at its time (the child is detached: a node parent would end its own children through its job
// object, which Python's subprocess, the repack's, does not) a start script is ended alone, what it started lives on; other commands end their tree.
test('run keepTree: at the timeout only the script ends, its child (the world) lives on', { skip: process.platform !== 'win32' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-'));
  fs.mkdirSync(path.join(root, 'bin'));
  fs.copyFileSync(process.execPath, path.join(root, 'bin', 'node.exe'));
  const item = new ServerControl({ root, services: [], commands: {} });
  const pidFile = name => path.join(root, `${name}.pid`);
  const script = name => ['-e', `const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', detached: true }); require('fs').writeFileSync(${JSON.stringify(pidFile(name))}, String(c.pid)); setTimeout(() => {}, 60000)`];
  const waitPid = async name => { for (let i = 0; i < 100 && !fs.existsSync(pidFile(name)); i++) await new Promise(resolve => setTimeout(resolve, 100)); return Number(fs.readFileSync(pidFile(name), 'utf8')); };
  await assert.rejects(item.run({ exe: 'bin/node.exe', args: script('kept'), timeout: 3 }, 'world', [], [], { keepTree: true }), error => error.code === 'TIMEOUT');
  const kept = await waitPid('kept');
  await new Promise(resolve => setTimeout(resolve, 1500));
  assert.equal(alive(kept), true);
  process.kill(kept);
  await assert.rejects(item.run({ exe: 'bin/node.exe', args: script('tree'), timeout: 3 }, 'world'), /took too long/);
  const tree = await waitPid('tree');
  let gone = false;
  for (let i = 0; i < 50 && !gone; i++) { await new Promise(resolve => setTimeout(resolve, 200)); gone = !alive(tree); }
  assert.equal(gone, true);
});
