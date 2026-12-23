'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { due, run } = require('../src/daily-backup.cjs');
const NOW = Date.parse('2026-12-23T10:00:00Z'), HOUR = 3600000;

test('a failed daily backup is tried again an hour later, and told once a day', async () => {
  const watch = { backupDay: '' }, told = [], made = [];
  let broken = true;
  const backup = { list: async () => [], create: async () => { if (broken) throw new Error('No space left.'); made.push(1); }, remove: async () => {} };
  const go = now => run(watch, backup, { now, failed: error => told.push(error.message) });
  assert.equal(due(watch, NOW), true);
  assert.equal(await go(NOW), false);
  assert.equal(due(watch, NOW + 20000), false); assert.equal(due(watch, NOW + HOUR), true);
  await go(NOW + HOUR); assert.deepEqual(told, ['No space left.']);
  broken = false;
  assert.equal(await go(NOW + 2 * HOUR), true); assert.equal(made.length, 1);
  assert.equal(due(watch, NOW + 4 * HOUR), false, 'done for today'); assert.equal(due(watch, NOW + 24 * HOUR), true);
});

test('one a day, the last 7 kept, the player\'s own never removed', async () => {
  const list = Array.from({ length: 8 }, (_x, i) => ({ name: `d${i}`, label: 'daily', createdAt: `2026-12-${String(22 - i).padStart(2, '0')}T10:00:00Z` })).concat({ name: 'mine', label: '', createdAt: '2026-01-01T00:00:00Z' });
  const removed = [], made = [];
  const backup = { list: async () => list, create: async options => made.push(options.label), remove: async name => removed.push(name) };
  await run({}, backup, { now: NOW });
  assert.deepEqual(made, ['daily']); assert.deepEqual(removed, ['d6', 'd7']);
  list.push({ name: 'today', label: 'daily', createdAt: '2026-12-23T08:00:00Z' });
  const watch = {}; await run(watch, backup, { now: NOW });
  assert.equal(made.length, 1); assert.equal(watch.backupDay, '2026-12-23');
});
