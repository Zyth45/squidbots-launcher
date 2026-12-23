'use strict';
// The automatic backup of the day (characters, accounts, bots), the last 7 kept. The day is noted once the backup is
// there: one that failed is tried again an hour later, and the player is told once a day.
const RETRY_MS = 60 * 60 * 1000, KEPT = 7;

const due = (watch, now = Date.now()) => watch.backupDay !== new Date(now).toISOString().slice(0, 10) && now >= (watch.backupRetryAt || 0);

async function run(watch, backup, { now = Date.now(), job = work => work(), failed = () => {} } = {}) {
  const day = new Date(now).toISOString().slice(0, 10);
  // Set before the work: the watch comes back every 20 seconds.
  watch.backupRetryAt = now + RETRY_MS;
  try {
    const daily = (await backup.list()).filter(item => item.label === 'daily').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (!daily.some(item => item.createdAt.slice(0, 10) === day)) {
      await job(() => backup.create({ label: 'daily', reason: 'automatic' }));
      for (const old of daily.slice(KEPT - 1)) await backup.remove(old.name).catch(() => {});
    }
    watch.backupDay = day;
    return true;
  } catch (error) {
    if (watch.backupToldDay !== day) { watch.backupToldDay = day; failed(error); }
    return false;
  }
}

module.exports = { due, run };
