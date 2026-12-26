'use strict';
// « Restart now » (0.6.5): a restart takes minutes, and the page says which step it is at until the end.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cards = fs.readFileSync(path.join(__dirname, '..', 'public/js/realms.js'), 'utf8').replace(/\r\n/g, '\n');
const shown = /function realmShownState[\s\S]*?\n}/.exec(cards)[0];
const page = fs.readFileSync(path.join(__dirname, '..', 'public/js/server.js'), 'utf8').replace(/\r\n/g, '\n');
const code = page.slice(page.indexOf('const restartKey = '), page.indexOf("Object.assign(App.actions, {\n  'restart-now'"));

const moves = /const moves = .*;/.exec(page)[0];

function load({ fail = '', others = [] } = {}) {
  const calls = [], seen = [];
  const main = { on: true }, living = state => ({ realms: [{ key: 'living', state }] });
  const App = { state: { server: main, restartWaits: { coa: 2, living: 1 }, realms: living('running') }, render() { const s = App.state; seen.push([s.restarting?.step || '', !!s.stoppingAll, !!s.startingAll, s.realmBusy || '', box.restartNotice(box.target), box.realmShownState(s.realms.realms[0], s.realmBusy || ''), box.greyed()]); } };
  const act = name => async key => { calls.push(`${name} ${key}`); if (fail === name) throw new Error('no'); return main; };
  App.api = { stopService: act('stop'), startService: act('start'), realmsStop: async key => { await act('stop')(key); return living('stopped'); }, realmsStart: async key => { await act('start')(key); return living('running'); }, realmsStatus: async () => ({ realms: others.map(key => ({ key, state: 'stopped' })) }) };
  const box = { App, target: '', t: (key, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, name) => vars[name] ?? all), esc: String, icon: () => '', toast() {}, translateError: String, loadRealms() {}, realmTitle: key => (key === 'living' ? 'Squid World' : key), worldRunning: server => server.on, realmList: () => [{ key: 'living', state: 'running' }, ...others.map(key => ({ key, state: 'running' }))] };
  vm.runInNewContext(`${code}\nthis.restartNotice = restartNotice; this.restartRealmNow = restartRealmNow;\n${shown}\nthis.realmShownState = realmShownState;\nthis.greyed = () => { ${moves} return moves; };`, box);
  return { App, box, calls, seen };
}

test('the main realm: « stopping », « starting », then nothing left', async () => {
  const { App, box, calls, seen } = load();
  assert.match(box.restartNotice(''), /2 saved change/);
  await box.restartRealmNow('');
  assert.deepEqual(calls.slice(0, 2), ['stop all', 'start all']);
  assert.deepEqual(seen.map(row => row.slice(0, 4)), [['stop', true, false, ''], ['start', false, true, ''], ['', false, false, '']]);
  assert.match(seen[0][4], /Stopping the server/); assert.match(seen[1][4], /Starting the server/);
  assert.equal(box.restartNotice(''), '');
  assert.match(box.restartNotice('living'), /1 saved change/);
  assert.equal(App.state.startFailed, '');
});

test('another realm: its card is busy, the big button is not', async () => {
  const { box, calls, seen } = load(); box.target = 'living';
  await box.restartRealmNow('living');
  assert.deepEqual(calls, ['stop living', 'start living']);
  assert.deepEqual(seen.map(row => row.slice(0, 4)), [['stop', false, false, 'living'], ['start', false, false, 'living'], ['', false, false, '']]);
  assert.match(seen[0][4], /Squid World is stopping/); assert.match(seen[1][4], /Squid World is starting/);
  // What its card says: the state read when the restart began must not come back as « running » while it starts,
  // nor the one read after the stop as « stopped » once it runs.
  assert.deepEqual(seen.map(row => row[5]), ['stopping', 'starting', 'running']);
  assert.equal(box.restartNotice('living'), '');
});

test('« Recreate its bots » is greyed during a restart, of this realm or of the server', async () => {
  for (const target of ['', 'living']) {
    const { box, seen } = load(); box.target = target;
    await box.restartRealmNow(target);
    assert.deepEqual(seen.map(row => row[6]), [true, true, false], target || 'coa');
  }
  const line = page.split('\n').find(row => row.includes('const purge = realmKey'));
  assert.match(line, /data-action="realm-purge" data-key="\$\{realmKey\}" \$\{realmOn \|\| moves \? 'disabled'/);
  assert.match(line, /data-action="purge-bots" \$\{worldRunning\(info\) \|\| moves \? `disabled/);
});

test('another realm that does not start again: nothing stays busy, its card says stopped, its notice stays', async () => {
  const { App, box, seen } = load({ fail: 'start' }); box.target = 'living';
  await assert.rejects(box.restartRealmNow('living'), /no/);
  assert.deepEqual(seen.at(-1).slice(0, 4), ['', false, false, '']);
  assert.equal(seen.at(-1)[5], 'stopped');
  assert.equal(App.state.startFailed || '', '');
});

test('a start that fails stays said on the home page, and nothing stays busy', async () => {
  const { App, box, seen } = load({ fail: 'start' });
  await assert.rejects(box.restartRealmNow(''), /no/);
  assert.equal(App.state.startFailed, 'no');
  assert.deepEqual(seen.at(-1).slice(0, 4), ['', false, false, '']);
});

test('a stop that fails is not said as a failed start', async () => {
  const { App, box } = load({ fail: 'stop' });
  await assert.rejects(box.restartRealmNow(''), /no/);
  assert.equal(App.state.startFailed, '');
  assert.equal(App.state.stoppingAll, false);
});
