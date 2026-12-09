'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { databaseUpdates, updateFailed } = require('../src/verify.cjs');

// A player, 3.4.6 (09/12): « Database updates failed » while everything was applied. The update file is named
// …_failed_parachute_ground.sql: its name is not a failure.
const NORMAL = '>> Applying update "rev_20261207_14002_worldforged_failed_parachute_ground.sql" \'382BE0E\'...';
const FAILED = 'Applying of file "D:\\CoA\\data\\sql\\updates\\db_world\\rev_20261207_14002_worldforged_failed_parachute_ground.sql" to database "acore_world" failed!';

test('a file name with « failed » or « error » in it is not a failure; the DBUpdater failures are', () => {
  assert.equal(updateFailed(NORMAL), false);
  assert.equal(updateFailed('>> Applying update "rev_1_error_handling_update.sql" \'1A2B3C4\'...'), false);
  assert.equal(updateFailed('>> Applied 3 queries.'), false);
  assert.equal(updateFailed(FAILED), true);
  assert.equal(updateFailed('ERROR 1064 (42000) at line 3: You have an error in your SQL syntax'), true);
  assert.equal(updateFailed('Update rev_x.sql could not be applied'), true);
  assert.equal(updateFailed("Couldn't apply the update: it failed"), true);
});

const log = (...starts) => starts.map(lines => ['AzerothCore rev. 3.4.6 (worldserver-daemon)', 'Updating World database...', ...lines, '>> World database is up-to-date! Applied 1 query.']).flat().join('\r\n') + '\r\n';

test('the card is green when the only « failed » is in a file name, red on a real failure, green again at the next good start', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dbupd-'));
  const file = path.join(root, 'CoA-Bots', 'Core', 'Logs', 'Server.log');
  fs.mkdirSync(path.dirname(file), { recursive: true });

  fs.writeFileSync(file, log([NORMAL]));
  let result = await databaseUpdates(root);
  assert.deepEqual(result.failed, []);
  assert.equal(result.applied, 1);

  fs.writeFileSync(file, log([NORMAL, FAILED]));
  result = await databaseUpdates(root);
  assert.deepEqual(result.failed, [FAILED]);

  // The next start (its own banner) applies everything: the failure of the start before is not counted.
  fs.writeFileSync(file, log([NORMAL, FAILED], [NORMAL]));
  result = await databaseUpdates(root);
  assert.deepEqual(result.failed, []);
});
