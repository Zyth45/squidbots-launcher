'use strict';
// The SquidBots dashboard (CoA-Bots/Dashboard/squidbots.py): started with the repack's own Python,
// local only (it listens on localhost), shown inside the launcher, stopped with it.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const portOpen = port => new Promise(resolve => {
  const socket = net.connect({ host: '127.0.0.1', port });
  socket.setTimeout(800);
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('timeout', () => { socket.destroy(); resolve(false); });
  socket.once('error', () => resolve(false));
});

// The shared page of the dashboard (3.4.3 and later, with a login): the port the launcher gives it (8088 is the private
// page, 8089 the read-only lanPort one), and the mark that says the launcher turned it on (with what it added).
const ACCESS_SINCE = '3.4.3';
const ACCESS_PORT = 8090;
const LOCAL = /^(127\.\d+\.\d+\.\d+|localhost|::1)$/i;
const LAN_MARK = '.state/dashboard-lan-by-launcher';
const atLeast = (version, wanted) => {
  if (!version) return false;
  const a = version.split('.').map(Number), b = wanted.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
};

class Dashboard {
  constructor({ botsFolder = 'CoA-Bots' } = {}) {
    this.botsFolder = botsFolder;
    this.child = null;
    this.root = '';
  }

  paths(root) {
    // CoA Bots 2.x keeps it in Tools\Dashboard, older ones in Dashboard.
    const tools = path.join(root, this.botsFolder, 'Tools', 'Dashboard');
    const folder = fs.existsSync(path.join(tools, 'squidbots.py')) ? tools : path.join(root, this.botsFolder, 'Dashboard');
    return { folder, script: path.join(folder, 'squidbots.py'), python: path.join(root, 'Runtime', 'python', 'python.exe'), settings: path.join(folder, 'dashboard.json') };
  }

  async port(root) {
    try { return Number(JSON.parse(await fsp.readFile(this.paths(root).settings, 'utf8')).port) || 8088; } catch { return 8088; }
  }

  // The page shared on the home network (3.4.3 and later): "access": { port, listen } in dashboard.json, off without
  // a port. It asks a game account (level 1 or more). lanPort is another page (public, read-only, no login): not used.
  async shared(root) {
    let value = {};
    try { value = JSON.parse(await fsp.readFile(this.paths(root).settings, 'utf8')); } catch {}
    const port = Number(value?.access?.port) || 0;
    // listen: one address or a list; without it the dashboard listens on 127.0.0.1 (this PC only).
    const listen = [value?.access?.listen ?? '127.0.0.1'].flat().map(String);
    return { port: port > 0 && port < 65536 ? port : 0, network: listen.some(address => !LOCAL.test(address)), ours: fs.existsSync(path.join(root, LAN_MARK)) };
  }

  // What « Who can join » shows about the shared page, without changing anything. state: 'on' (reachable from the
  // home network), 'local' (the player's page listens on this PC only), 'restart' (written, the running dashboard has
  // not read it yet), 'declined' (the player turned it off), 'old' (before 3.4.3), 'busy' (8090 taken), 'off' (turned
  // on at the next Save or « Open the firewall »), 'none' (no dashboard).
  async sharedState(root) {
    if (!fs.existsSync(this.paths(root).script)) return { state: 'none', port: 0 };
    const page = await this.shared(root);
    let mark = null;
    try { mark = JSON.parse(fs.readFileSync(path.join(root, LAN_MARK), 'utf8') || '{}'); } catch {}
    if (page.port) {
      if (!page.network) return { state: 'local', port: page.port };
      const running = await portOpen(await this.port(root));
      return { state: running && !await portOpen(page.port) ? 'restart' : 'on', port: page.port };
    }
    if (mark) return { state: 'declined', port: 0 };
    if (!atLeast(this.version(root), ACCESS_SINCE)) return { state: 'old', port: 0 };
    let value = {};
    try { value = JSON.parse(await fsp.readFile(this.paths(root).settings, 'utf8')); } catch {}
    if (new Set([Number(value.port) || 8088, Number(value.lanPort) || 0]).has(ACCESS_PORT) || await portOpen(ACCESS_PORT)) return { state: 'busy', port: ACCESS_PORT };
    return { state: 'off', port: ACCESS_PORT };
  }

  // Turned on when the server opens to other PCs, off when it goes back to « This PC only », but only if the launcher
  // turned it on (the mark): a page the player turned on stays on, and a player who turns it off is never overruled
  // (the mark then says declined). Runs at a Save of « Who can join » and at « Open the firewall » (a server already
  // open gets it too), never at a start. Only access.port and access.listen change (listen only
  // when absent or this PC's own 127.0.0.1): every other key stays as it is, the private page (port, 8088 on
  // 127.0.0.1, full admin without login) above all. The dashboard reads the file at its start only: one the launcher
  // runs is restarted. Returns 'on', 'off', 'kept', 'declined', 'busy' (port 8090 taken), 'old' (a dashboard
  // before 3.4.3) or 'none'.
  async setShared(root, on) {
    const file = this.paths(root).settings;
    if (!fs.existsSync(this.paths(root).script)) return 'none';
    let text = '';
    try { text = await fsp.readFile(file, 'utf8'); } catch {}
    let value = {};
    try { value = text.trim() ? JSON.parse(text) : {}; } catch { return 'kept'; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return 'kept';
    const access = value.access && typeof value.access === 'object' && !Array.isArray(value.access) ? value.access : null;
    if (value.access !== undefined && !access) return 'kept';
    const current = Number(access?.port) || 0;
    const mark = path.join(root, LAN_MARK);
    let added = {};
    let before = null;
    try { before = JSON.parse(fs.readFileSync(mark, 'utf8') || '{}'); } catch {}
    if (on) {
      if (current > 0) return 'kept';
      // The launcher turned it on and it is off now: the player turned it off. That is his choice, kept for good.
      if (before?.declined) return 'declined';
      if (before && !before.declined) { await fsp.writeFile(mark, JSON.stringify({ declined: true })); return 'declined'; }
      if (!atLeast(this.version(root), ACCESS_SINCE)) return 'old';
      // Port 8090, never forced: taken by the private page, the read-only page (lanPort) or any program of this PC,
      // nothing is written and the player is told.
      const port = ACCESS_PORT;
      if (new Set([Number(value.port) || 8088, Number(value.lanPort) || 0]).has(port) || await portOpen(port)) return 'busy';
      const next = { ...(access || {}), port };
      added = { listen: !next.listen || [next.listen].flat().every(address => LOCAL.test(String(address))) };
      if (added.listen) next.listen = '0.0.0.0';
      value.access = next;
    } else {
      if (!current || !before || before.declined) return 'kept';
      added = before;
      const next = { ...access };
      delete next.port;
      if (added.listen) delete next.listen;
      if (Object.keys(next).length) value.access = next; else delete value.access;
    }
    const temp = `${file}.tmp-${process.pid}`;
    await fsp.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
    await fsp.rename(temp, file);
    if (on) await fsp.mkdir(path.dirname(mark), { recursive: true }).then(() => fsp.writeFile(mark, JSON.stringify({ on: true, ...added })));
    else await fsp.rm(mark, { force: true });
    if (this.child && this.root === root) { await this.stop(); await this.start(root).catch(() => {}); }
    return on ? 'on' : 'off';
  }

  // Its VERSION file (2.2.2 and later, what the components update writes), else the first entry of its CHANGELOG: the
  // 3.2.2 zip's CHANGELOG still starts at 3.1.0 (bench 24/11).
  version(root) {
    let version = '';
    try { version = fs.readFileSync(path.join(this.paths(root).folder, 'VERSION'), 'utf8').trim(); } catch {}
    if (!/^\d+(\.\d+){0,3}$/.test(version)) version = '';
    if (!version) try { version = /^##\s*([\d.]+)/m.exec(fs.readFileSync(path.join(this.paths(root).folder, 'CHANGELOG.md'), 'utf8'))?.[1] || ''; } catch {}
    return version;
  }

  async status(root) {
    if (!root) return { available: false };
    const { script, python } = this.paths(root);
    const available = fs.existsSync(script) && fs.existsSync(python);
    const port = await this.port(root);
    const running = available && await portOpen(port);
    const version = this.version(root);
    return { available, running, managed: !!this.child && this.root === root, port, url: `http://localhost:${port}/`, version };
  }

  async start(root) {
    const { folder, script, python } = this.paths(root);
    if (!fs.existsSync(script)) throw new Error('The bots dashboard is not installed with this server (install the bots).');
    if (!fs.existsSync(python)) throw new Error('This repack has no Python (Runtime/python).');
    const port = await this.port(root);
    if (await portOpen(port)) return this.status(root);
    if (this.child) await this.stop();
    await fsp.mkdir(path.join(root, 'logs'), { recursive: true });
    const log = fs.createWriteStream(path.join(root, 'logs', 'launcher-dashboard.log'), { flags: 'a' });
    log.write(`\n==== ${new Date().toISOString()} squidbots.py ====\n`);
    const child = spawn(python, ['-B', script], { cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    this.child = child;
    this.root = root;
    let exited = null;
    child.once('exit', code => { exited = code; if (this.child === child) this.child = null; });
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (await portOpen(port)) return this.status(root);
      if (exited !== null) throw new Error(`The dashboard stopped at once (code ${exited}). See logs/launcher-dashboard.log.`);
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    throw new Error('The dashboard did not answer in 30 seconds. See logs/launcher-dashboard.log.');
  }

  // Ends the dashboard the launcher started. The kill starts at once (the quit does not wait); the promise settles
  // once it has exited and its port is free, at most 10 s: a new dashboard (3.4.3 and later) refuses a port still
  // taken and stops with code 1, so a restart waits for it.
  async stop() {
    const child = this.child;
    const root = this.root;
    this.child = null;
    if (!child || child.exitCode !== null) return;
    const gone = new Promise(resolve => child.once('exit', resolve));
    // The dashboard runs a few threads: end the whole process tree.
    if (process.platform === 'win32') spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else child.kill();
    const deadline = Date.now() + 10000;
    await Promise.race([gone, new Promise(resolve => setTimeout(resolve, 10000))]);
    const port = root ? await this.port(root) : 0;
    while (port && Date.now() < deadline && await portOpen(port)) await new Promise(resolve => setTimeout(resolve, 250));
  }
}

module.exports = { Dashboard, portOpen, ACCESS_PORT };
