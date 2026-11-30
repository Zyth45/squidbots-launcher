// Run by test/net-guard.test.cjs inside Electron: net.fetch against a raw server answering odd status lines,
// with or without the guards of src/net-guard.cjs. Prints one JSON line.
const { app, net, session } = require('electron');
const tcp = require('node:net');
const netGuard = require('../../src/net-guard.cjs');
const guarded = process.argv.includes('--guarded');
const codes = ['0', '600', '999', '200', '500'];
const logs = [], uncaught = [];
if (guarded) netGuard.guardProcess(process, { log: line => logs.push(line), showErrorBox: (title, body) => uncaught.push(`BOX ${body}`) });
else process.on('uncaughtException', error => uncaught.push(String(error.message)));
const server = tcp.createServer(socket => socket.once('data', buf => {
  const code = /GET \/(\S+)/.exec(String(buf))[1];
  socket.end(`HTTP/1.1 ${code} Odd\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok`);
}));
app.whenReady().then(() => {
  if (guarded) netGuard.guardSession(session.defaultSession, line => logs.push(line));
  server.listen(0, '127.0.0.1', async () => {
    const results = {};
    for (const code of codes) {
      const url = `http://127.0.0.1:${server.address().port}/${code}`;
      results[code] = await Promise.race([
        net.fetch(url).then(r => `status ${r.status}`, e => `rejected ${e.message}`),
        new Promise(r => setTimeout(() => r('never settled'), 4000))
      ]);
    }
    await new Promise(r => setTimeout(r, 300));
    console.log(JSON.stringify({ results, logs, uncaught }));
    app.exit(0);
  });
});
