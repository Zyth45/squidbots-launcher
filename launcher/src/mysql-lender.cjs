'use strict';
// MySQL lent to a realm task (switch on, new bots, switch off) on a stopped server: started for the task and stopped
// again when the last such task ends, success or failure, so the home page never shows a server half started that
// the player did not start. Kept running when it already ran, or when a world, the authserver or a realm runs.
function mysqlLender({ status, start, stopAll, realmRunning }) {
  let tasks = 0;
  let stopAfter = false;
  return async function withMysql(work) {
    if (tasks === 0) stopAfter = !(await status()).some(service => service.id === 'mysql' && service.state === 'running');
    tasks++;
    try {
      await start('mysql');
      return await work();
    } finally {
      tasks--;
      if (tasks === 0 && stopAfter) {
        const now = await status();
        // MySQL never started (a task that did not need it, as « Who can join » in « This PC only »): nothing to stop
        // (the full stop took 8 s for nothing, bench 05/12).
        const mysql = now.some(service => service.id === 'mysql' && ['running', 'starting'].includes(service.state));
        const others = now.some(service => service.id !== 'mysql' && ['running', 'starting', 'stopping'].includes(service.state));
        if (mysql && !others && !(await realmRunning().catch(() => false))) await stopAll().catch(() => {});
      }
    }
  };
}

module.exports = { mysqlLender };
