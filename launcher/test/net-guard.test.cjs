'use strict';
// « Uncaught Exception: RangeError: init["status"] must be in the range of 200 to 599 » at start (player, 30/11):
// an answer with an HTTP status Electron cannot hold. See src/net-guard.cjs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const netGuard = require('../src/net-guard.cjs');

test('only statuses a Response cannot hold are rewritten', () => {
  for (const code of [0, -1, 600, 999, 1000, 199, 102, NaN]) assert.equal(netGuard.badStatus(code), true, String(code));
  for (const code of [101, 200, 204, 301, 304, 404, 500, 599]) assert.equal(netGuard.badStatus(code), false, String(code));
});

test('the session guard reads an odd status as 502 and logs the address and the code', () => {
  let listener; const logs = [];
  netGuard.guardSession({ webRequest: { onHeadersReceived: fn => { listener = fn; } } }, line => logs.push(line));
  const answers = [];
  listener({ url: 'https://example.org/a.json', statusCode: 999, statusLine: 'HTTP/1.1 999 Blocked', responseHeaders: { x: ['1'] } }, a => answers.push(a));
  listener({ url: 'https://example.org/b.json', statusCode: 404, statusLine: 'HTTP/1.1 404 Not Found', responseHeaders: {} }, a => answers.push(a));
  assert.deepEqual(answers, [{ statusLine: 'HTTP/1.1 502 Bad Gateway', responseHeaders: { x: ['1'] } }, {}]);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /https:\/\/example\.org\/a\.json answered HTTP 999 .*read as 502/);
});

test('the process guard logs everything, and keeps the error box for every other failure', () => {
  const proc = new EventEmitter(), logs = [], boxes = [];
  netGuard.guardProcess(proc, { log: line => logs.push(line), showErrorBox: (title, body) => boxes.push(body) });
  proc.emit('uncaughtException', new RangeError('init["status"] must be in the range of 200 to 599, inclusive.'));
  assert.equal(boxes.length, 0);
  proc.emit('uncaughtException', new TypeError('real bug'));
  assert.equal(boxes.length, 1);
  assert.match(boxes[0], /real bug/);
  proc.emit('unhandledRejection', new Error('lost promise'));
  assert.equal(boxes.length, 1);
  assert.equal(logs.length, 3);
  assert.match(logs.join('\n'), /init\["status"\][\s\S]*real bug[\s\S]*lost promise/);
});

// The player's case replayed in the real Electron of the launcher (skipped where it is not installed).
const electron = (() => { try { return require('electron'); } catch { return null; } })();
const run = flag => JSON.parse(execFileSync(electron, [path.join(__dirname, 'fixtures', 'net-status-electron.cjs'), ...flag], { encoding: 'utf8', timeout: 90000, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE')) }).split(/\r?\n/).find(line => line.startsWith('{')));
test('in Electron: odd statuses escaped net.fetch, the guards turn them into 502', { skip: !electron || !fs.existsSync(electron) }, () => {
  const bare = run([]);
  for (const code of ['0', '600', '999']) assert.equal(bare.results[code], 'never settled', code);
  assert.equal(bare.uncaught.length, 3);
  assert.match(bare.uncaught[0], /init\["status"\] must be in the range of 200 to 599/);
  const guarded = run(['--guarded']);
  assert.deepEqual(guarded.results, { 0: 'status 502', 600: 'status 502', 999: 'status 502', 200: 'status 200', 500: 'status 500' });
  assert.deepEqual(guarded.uncaught, []);
  for (const code of ['0', '600', '999']) assert.ok(guarded.logs.some(line => line.includes(`/${code} answered HTTP ${code}`)), code);
});
