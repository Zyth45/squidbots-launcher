'use strict';
// The Ports panel: who holds each port of the server and of its realms, and ending only the process it showed,
// only one of another folder, never the launcher, a Windows process or a program of this server.
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const { ServerControl } = require('../src/server-control.cjs');

function control(owners) {
  const root = path.join(os.tmpdir(), 'coa-port-scan');
  const item = new ServerControl({ root, services: [
    { id: 'mysql', name: 'MySQL', port: 3306 },
    { id: 'auth', name: 'Authserver', port: 3724 },
    { id: 'world', name: 'Worldserver', port: 8085 },
  ], commands: {} });
  item.portOwner = async port => owners[port] || null;
  item.ended = [];
  item.endPortProcess = async pid => { item.ended.push(pid); delete owners[Object.keys(owners).find(port => owners[port]?.pid === pid)]; };
  return item;
}

test('portScan lists the service ports and the realm ports once, with their holder', async () => {
  const item = control({
    3306: { pid: 10, file: 'C:\\Repack\\mysql\\bin\\mysqld.exe', inside: true },
    8085: { pid: 20, file: 'C:\\Other\\worldserver.exe', inside: false },
    8086: { pid: 30, file: '', inside: null },
  });
  const { ports } = await item.portScan([{ port: 8086, label: 'Warcraft Reborn' }, { port: 8085, label: 'twice' }, { port: 0 }, { port: 70000 }]);
  assert.deepStrictEqual(ports.map(row => [row.port, row.label, row.busy, row.pid, row.inside]), [
    [3306, 'MySQL', true, 10, true],
    [3724, 'Authserver', false, 0, false],
    [8085, 'Worldserver', true, 20, false],
    [8086, 'Warcraft Reborn', true, 30, null],
  ]);
});

test('killPort ends only the process the panel showed, of another folder', async () => {
  // A port nothing listens on here: after the end, the wait for the port to close returns at once.
  const item = control({ 48085: { pid: 20, file: 'C:\\Other\\worldserver.exe', inside: false } });
  await assert.rejects(item.killPort(48085, 21), /another process now/);
  assert.deepStrictEqual(item.ended, []);
  const done = await item.killPort(48085, 20);
  assert.deepStrictEqual(item.ended, [20]);
  assert.strictEqual(done.file, 'C:\\Other\\worldserver.exe');
});

test('killPort never ends a program of this server, the launcher, a Windows process or a free port', async () => {
  const item = control({
    3306: { pid: 10, file: 'C:\\Repack\\mysql\\bin\\mysqld.exe', inside: true },
    3724: { pid: process.pid, file: process.execPath, inside: false },
    445: { pid: 4, file: '', inside: null },
  });
  await assert.rejects(item.killPort(3306, 10), /Stop/);
  await assert.rejects(item.killPort(3724, process.pid), /cannot be ended/);
  await assert.rejects(item.killPort(445, 4), /cannot be ended/);
  await assert.rejects(item.killPort(8085, 20), /free already/);
  await assert.rejects(item.killPort(0, 1), /Invalid port/);
  assert.deepStrictEqual(item.ended, []);
});

test('End it closes by process number with /F and never the children: its own method, not the stop-all one', () => {
  // The class has another endProcess (stop-all: /T, no /F, errors swallowed); a method of the same name was replaced by it.
  const source = String(ServerControl.prototype.endPortProcess);
  assert.match(source, /'\/F'/);
  assert.doesNotMatch(source, /\/T/);
  assert.doesNotMatch(source, /catch/);
});
