// A world left running after the repack's stop-all (rehearsal 29/11): manage.py's supervisor died on a locked
// .state\world.json, its worldserver went on alone, stop-all said all was stopped and « Stop the server » left it.
// stopWorldLeft asks it to save and stop (remote console) first, waits, and ends it by force only as a last resort;
// only the programs of this repack, never a realm's world.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ServerControl } = require('../src/server-control.cjs');

function control({ procs, shutdown, realmPids = [], onEnd } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-left-'));
  const services = [{ id: 'mysql', name: 'MySQL', port: 1, start: { exe: 'x', args: [] } }, { id: 'world', name: 'Worldserver', port: 2, start: { exe: 'x', args: [] } }];
  const events = [];
  const item = new ServerControl({ root, services, commands: {}, shutdownWorld: shutdown && (async () => { events.push('shutdown'); return shutdown(); }), realmPids: async () => realmPids });
  Object.assign(item, { shutdownWait: 300, shutdownRetry: 20, saveWait: 400, killWait: 100, leftPoll: 10 });
  // processesInside: the repack's own filter (path under root) is real; the process list is the test's.
  item.processesInside = async names => procs().filter(p => names.includes(path.basename(p.file).toLowerCase()) && item.inside(p.file));
  item.endProcess = async (pid, force) => { events.push(`${force ? 'force' : 'end'} ${pid}`); onEnd?.(pid, force); };
  return { item, root, events };
}

test('a world left alive: asked to stop by the remote console, never forced when it saves and ends', async () => {
  let alive = true;
  const { item, root, events } = control({ procs: () => (alive ? [{ pid: 10, file: '' }] : []), shutdown: async () => { setTimeout(() => { alive = false; }, 60); } });
  const file = path.join(root, 'CoA-Bots', 'Core', 'worldserver.exe');
  item.processesInside = async () => (alive ? [{ pid: 10, file }] : []);
  await item.stopWorldLeft();
  assert.deepEqual(events, ['shutdown']);
  assert.match(fs.readFileSync(item.logFile('world'), 'utf8'), /Still running after the stop \(worldserver\.exe PID 10\)[\s\S]*Stopped\./);
});

test('the remote console does not answer: asked again, then ended (taskkill), forced last', async () => {
  const { item, root, events } = control({ shutdown: async () => { throw new Error('no RA'); } });
  const file = path.join(root, 'Core', 'worldserver.exe');
  item.processesInside = async () => [{ pid: 11, file }];
  await item.stopWorldLeft();
  const asked = events.filter(e => e === 'shutdown').length;
  assert.ok(asked >= 2, `asked ${asked} times`);
  assert.deepEqual(events.filter(e => e !== 'shutdown'), ['end 11', 'force 11']);
  assert.ok(events.lastIndexOf('shutdown') < events.indexOf('end 11'), 'graceful before any kill');
  assert.match(fs.readFileSync(item.logFile('world'), 'utf8'), /Forced to stop \(worldserver\.exe PID 11\)/);
});

test('a world still saving past the wait: ended, and forced only if it is still there', async () => {
  let alive = true;
  const { item, root, events } = control({ shutdown: async () => {}, onEnd: (pid, force) => { if (!force) alive = false; } });
  const file = path.join(root, 'CoA-Bots', 'Core', 'worldserver.exe');
  item.processesInside = async () => (alive ? [{ pid: 12, file }] : []);
  await item.stopWorldLeft();
  assert.deepEqual(events, ['shutdown', 'end 12']);
});

test('only the programs of THIS repack, never a realm world, the authserver ended without force', async () => {
  let auth = true;
  const { item, root, events } = control({ shutdown: async () => {}, realmPids: [20], onEnd: pid => { if (pid === 21) auth = false; } });
  const other = path.join(path.dirname(root), 'another-repack', 'Core', 'worldserver.exe');
  const list = () => [
    { pid: 20, file: path.join(root, 'CoA-Bots', 'Core', 'worldserver.exe') }, // a realm's world: same exe, its pid
    ...(auth ? [{ pid: 21, file: path.join(root, 'Core', 'authserver.exe') }] : []),
    { pid: 22, file: other },
  ];
  item.processesInside = async names => list().filter(p => names.includes(path.basename(p.file).toLowerCase()) && item.inside(p.file));
  await item.stopWorldLeft();
  assert.deepEqual(events, ['end 21'], 'no shutdown asked (no CoA world), nothing forced, the realm and the other repack untouched');
});

test('nothing left: nothing done, no line in the log', async () => {
  const { item, events } = control({ shutdown: async () => {} });
  item.processesInside = async () => [];
  await item.stopWorldLeft();
  assert.deepEqual(events, []);
  assert.equal(fs.existsSync(item.logFile('world')), false);
});

test('stopAll runs it after the repack\'s stop-all and before MySQL', async () => {
  const { item } = control({ shutdown: async () => {} });
  const order = [];
  item.commands = { stopAll: { exe: 'x', args: [], timeout: 1 } };
  item.run = async () => { order.push('stop-all'); };
  item.stopWorldLeft = async () => { order.push('world-left'); };
  item.stopMysqlLeft = async () => { order.push('mysql-left'); };
  item.anyOpen = async () => false;
  await item.stopAll();
  assert.deepEqual(order, ['stop-all', 'world-left', 'mysql-left']);
});
