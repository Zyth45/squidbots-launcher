'use strict';
// A component refused or failed (a damaged zip, a broken download, a copy that fails): a dashboard that was running runs
// again, one that was stopped stays stopped. The real handler of main.cjs runs here, its helpers are doubles.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function install({ running, fails }) {
  const main = fs.readFileSync(path.join(__dirname, '../src/main.cjs'), 'utf8').replace(/\r\n/g, '\n');
  const start = "  handle('components:install', ", from = main.indexOf(start) + start.length;
  assert.ok(from >= start.length);
  const done = [], sent = [];
  const context = vm.createContext({
    path, process, componentsBusy: false, update: { busy: false }, settings: { installPaths: {} }, netFetch: null,
    componentLists: { dashboard: { name: 'dashboard', version: '3.7.0' } }, serverPath: () => 'S', text: String, app: { getPath: () => 'P', getVersion: () => '0.6.5' },
    repackUpdate: { compareVersions: () => 0 }, componentsState: () => ({ busy: vm.runInContext('componentsBusy', context) }), send: (name, state) => sent.push(state),
    components: { NAMES: ['addon', 'dashboard'], blocker: () => '', install: async () => { done.push('install'); if (fails) throw new Error('The downloaded file did not pass its check.'); return '3.7.0'; } },
    dashboard: { status: async () => ({ running }), stop: async () => { done.push('stop'); }, start: async () => { done.push('start'); } },
  });
  const handler = vm.runInContext(`(${main.slice(from, main.indexOf('\n  });', from))}\n  })`, context);
  const result = await handler('dashboard').then(value => ({ value }), error => ({ error: error.message }));
  assert.equal(sent.at(-1).busy, false, 'another component can be installed after it');
  return { done, ...result };
}

test('a refused dashboard: the one that was running runs again, and the player reads why', async () => {
  const { done, error } = await install({ running: true, fails: true });
  assert.deepEqual(done, ['stop', 'install', 'start']);
  assert.match(error, /did not pass its check/);
});
test('a refused dashboard: one that was stopped stays stopped', async () => {
  assert.deepEqual((await install({ running: false, fails: true })).done, ['install']);
});
test('an installed dashboard: stopped, installed, started once', async () => {
  const { done, value } = await install({ running: true, fails: false });
  assert.deepEqual(done, ['stop', 'install', 'start']);
  assert.equal(value.version, '3.7.0');
  assert.equal(value.state.busy, false);
  assert.deepEqual((await install({ running: false, fails: false })).done, ['install']);
});
