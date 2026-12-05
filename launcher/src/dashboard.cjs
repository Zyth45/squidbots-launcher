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

// The shared page of the dashboard (3.4.2 and later): its key, the port the launcher gives it, and the mark that says
// the launcher turned it on.
const LAN_KEY = 'lanPort';
const LAN_DEFAULT_PORT = 8089;
const LAN_MARK = '.state/dashboard-lan-by-launcher';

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

  // The page shared on the home network (lanPort in dashboard.json, 0 = off; the dashboard asks an account there).
  async shared(root) {
    let value = {};
    try { value = JSON.parse(await fsp.readFile(this.paths(root).settings, 'utf8')); } catch {}
    const port = Number(value[LAN_KEY]) || 0;
    return { port: port > 0 && port < 65536 ? port : 0, ours: fs.existsSync(path.join(root, LAN_MARK)) };
  }

  // Turned on when the server opens to other PCs, off when it goes back to « This PC only », but only if the launcher
  // turned it on (the mark): a page the player turned on stays on, and a player who turns it off is never overruled
  // (this runs at the change of mode only, never at a start). Only lanPort changes: every other key of the file stays
  // as it is. A dashboard the launcher runs is restarted to take it; returns 'on', 'off', 'kept' or 'none'.
  async setShared(root, on) {
    const file = this.paths(root).settings;
    if (!fs.existsSync(this.paths(root).script)) return 'none';
    let text = '';
    try { text = await fsp.readFile(file, 'utf8'); } catch {}
    let value = {};
    try { value = text.trim() ? JSON.parse(text) : {}; } catch { return 'kept'; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return 'kept';
    const current = Number(value[LAN_KEY]) || 0;
    const mark = path.join(root, LAN_MARK);
    if (on) {
      if (current > 0) return 'kept';
      value[LAN_KEY] = LAN_DEFAULT_PORT;
    } else {
      if (!current || !fs.existsSync(mark)) return 'kept';
      value[LAN_KEY] = 0;
    }
    const temp = `${file}.tmp-${process.pid}`;
    await fsp.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
    await fsp.rename(temp, file);
    if (on) await fsp.mkdir(path.dirname(mark), { recursive: true }).then(() => fsp.writeFile(mark, ''));
    else await fsp.rm(mark, { force: true });
    if (this.child && this.root === root) { await this.stop(); await this.start(root).catch(() => {}); }
    return on ? 'on' : 'off';
  }

  async status(root) {
    if (!root) return { available: false };
    const { script, python } = this.paths(root);
    const available = fs.existsSync(script) && fs.existsSync(python);
    const port = await this.port(root);
    const running = available && await portOpen(port);
    let version = '';
    // Its VERSION file (2.2.2 and later, what the components update writes), else the first entry of its CHANGELOG: the
    // 3.2.2 zip's CHANGELOG still starts at 3.1.0 (bench 24/11).
    try { version = fs.readFileSync(path.join(this.paths(root).folder, 'VERSION'), 'utf8').trim(); } catch {}
    if (!/^\d+(\.\d+){0,3}$/.test(version)) version = '';
    if (!version) try { version = /^##\s*([\d.]+)/m.exec(fs.readFileSync(path.join(this.paths(root).folder, 'CHANGELOG.md'), 'utf8'))?.[1] || ''; } catch {}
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

module.exports = { Dashboard, portOpen, LAN_DEFAULT_PORT };
