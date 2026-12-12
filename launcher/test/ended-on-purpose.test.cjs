const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { endedOnPurpose } = require('../src/realms.cjs');

test('a world ending within 5 minutes of a stop or a task of the launcher is not a crash', () => {
  const now = 10 * 60 * 1000;
  assert.equal(endedOnPurpose(now, 0, 0), false);
  assert.equal(endedOnPurpose(now, now - 60000, 0), true);
  assert.equal(endedOnPurpose(now, 0, now - 4 * 60000), true);
  assert.equal(endedOnPurpose(now, 0, now - 6 * 60000), false);
  assert.equal(endedOnPurpose(now, undefined, null), false);
});

test('the world watch counts the end of an update as on purpose, for the CoA world and the realms', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  assert.match(main, /if \(serverBusy\(\)\) watch\.busyAt = Date\.now\(\);/);
  assert.match(main, /stoppedByUs = realms\.endedOnPurpose\(Date\.now\(\), found\.lastStop, watch\.busyAt\)/);
  assert.match(main, /realms\.stoppedOnPurpose\(realm\.key\) \|\| realms\.endedOnPurpose\(Date\.now\(\), watch\.busyAt\)/);
});
