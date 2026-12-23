'use strict';
// Starts, stops and watches the services of a local repack (MySQL, authserver, worldserver,
// launcher API). A service is "running" when its port answers; only programs that live inside
// the repack folder can be started or stopped.
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const net = require('node:net');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const exec = promisify(execFile);
const SERVICE_ID = /^[a-z][a-z0-9-]{1,20}$/;
const ACCOUNT = /^[A-Za-z0-9]{3,17}$/;
const PASSWORD = /^[\x21-\x7E]{6,16}$/;

// A command is a program inside the repack plus its arguments, e.g. a repack's own manager script.
function validateCommand(value, label) {
  if (!value) return null;
  if (typeof value.exe !== 'string' || path.isAbsolute(value.exe) || value.exe.split(/[\\/]/).includes('..') || !/\.exe$/i.test(value.exe)) throw new Error(`${label}: exe must be a relative path inside the repack.`);
  const args = (value.args || []).map(String);
  if (args.some(arg => arg.includes('..'))) throw new Error(`${label}: arguments cannot leave the repack folder.`);
  return { exe: value.exe, args, timeout: Math.min(1800, Math.max(5, Number(value.timeout) || 180)) };
}

function validateServices(list) {
  if (!Array.isArray(list) || !list.length || list.length > 8) throw new Error('A local realm needs a list of services.');
  const ids = new Set();
  return list.map(service => {
    if (!SERVICE_ID.test(service.id) || ids.has(service.id)) throw new Error(`Invalid service id: ${service.id}`);
    ids.add(service.id);
    const start = validateCommand(service.start, `${service.id} start`);
    // Another way to start the same service when a file is there (the bot-enabled worldserver of
    // CoA Bots when it is installed): the first match wins, the plain start otherwise.
    const alternatives = (service.alternatives || []).slice(0, 4).map((item, index) => {
      if (typeof item.exists !== 'string' || path.isAbsolute(item.exists) || item.exists.split(/[\\/]/).includes('..')) throw new Error(`${service.id}: alternatives need a relative "exists" path.`);
      return { exists: item.exists, label: String(item.label || '').slice(0, 40), start: validateCommand(item.start, `${service.id} alternative ${index + 1}`) };
    });
    const stop = validateCommand(service.stop, `${service.id} stop`);
    if (!start && (typeof service.exe !== 'string' || path.isAbsolute(service.exe) || service.exe.split(/[\\/]/).includes('..') || !/\.exe$/i.test(service.exe))) throw new Error(`${service.id}: exe must be a relative path inside the repack.`);
    const port = Number(service.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${service.id}: invalid port.`);
    const args = (service.args || []).map(String);
    if (args.some(arg => arg.includes('..'))) throw new Error(`${service.id}: arguments cannot leave the repack folder.`);
    return {
      id: service.id, name: String(service.name || service.id).slice(0, 30), exe: service.exe || '', args, port, start, stop, alternatives,
      cwd: typeof service.cwd === 'string' && !path.isAbsolute(service.cwd) && !service.cwd.includes('..') ? service.cwd : path.dirname(service.exe || '.'),
      console: service.console === true,
      stopCommand: typeof service.stopCommand === 'string' ? service.stopCommand.slice(0, 80) : '',
      stopExe: typeof service.stopExe === 'string' && !path.isAbsolute(service.stopExe) && !service.stopExe.includes('..') ? service.stopExe : '',
      stopArgs: (service.stopArgs || []).map(String),
      startTimeout: Math.min(1800, Math.max(10, Number(service.startTimeout) || 120)),
    };
  });
}

// On 127.0.0.1, or on the precise address the repack's configs bind to (probe.cjs).
const probe = require('./probe.cjs');
const portOpen = port => probe.portOpen(port);
const PIPE_GONE = new Set(['EPIPE', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END']);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// The first start after an install or an update applies the waiting SQL updates (402 s for a fresh 3.1 at Idle
// priority): past its own time, the world gets up to 20 minutes as long as its logs keep moving. A world whose logs
// stay silent for 3 minutes is stuck and still fails at its own time.
const UPDATING_MAX = 20 * 60;
const LOGS_QUIET = 3 * 60 * 1000;

const SERVER_PROGRAMS = new Set(['mysqld.exe', 'authserver.exe', 'worldserver.exe']);

class ServerControl {
  constructor({ root, services, commands = {}, notify = () => {}, onAuthStarted = null, pin = null, shutdownWorld = null, realmPids = null }) {
    this.onAuthStarted = onAuthStarted;
    // A world left running after the repack's stop-all (stopWorldLeft): asked to save and stop through the remote
    // console (shutdownWorld), never one of the realms' worlds (realmPids: the pids of their worldserver.exe).
    this.shutdownWorld = shutdownWorld;
    this.realmPids = realmPids;
    // On a several-node NUMA machine, keeps the world and MySQL on one node (src/numa.cjs); nothing on one node.
    this.pin = pin;
    this.root = path.resolve(root);
    probe.setRoot(this.root);
    this.services = services;
    this.commands = commands;
    this.notify = notify;
    this.children = new Map();
    this.states = new Map();
    // Services asked to stop whose process may still be saving after their port closed: « stopping », never « starting ».
    this.ending = new Set();
    // Services whose start script gave up while they still load (SQL updates): « the database is being updated ».
    this.late = new Set();
    // When a loading seen only from .state was first seen (status): past the longest start it is stuck.
    this.loadingSince = new Map();
  }

  // Runs a repack command to completion, logging its output; stdin lines are sent then closed.
  // keepTree (a start script): at its time only the script is ended, never what it started — a world loading on a
  // slow disk lives on (Pilote 29/11: the 600 s of the script ended a first start with /T, its world included).
  async run(command, logId, input = [], secrets = [], { keepTree = false, onSpawn = null } = {}) {
    const exe = this.resolve(command.exe);
    if (!fs.existsSync(exe)) throw new Error(`${command.exe} is missing. Install or repair the repack first.`);
    await fsp.mkdir(path.dirname(this.logFile(logId)), { recursive: true });
    return new Promise((resolve, reject) => {
      const child = spawn(exe, command.args.map(arg => arg.replace(/\{root\}/g, this.root)), { cwd: this.root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      onSpawn?.(child);
      let output = '';
      const collect = chunk => { output += chunk.toString(); if (output.length > 200000) output = output.slice(-100000); };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      // A command that ended early closes its stdin: writing to it then fails with EPIPE, which must not crash the launcher.
      child.stdin.on('error', () => {});
      for (const line of input) { try { child.stdin.write(`${line}\r\n`); } catch (error) { if (!PIPE_GONE.has(error.code)) throw error; } }
      try { child.stdin.end(); } catch {}
      const timer = setTimeout(() => {
        if (keepTree) { try { child.kill(); } catch {} }
        else exec('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => child.kill());
        reject(Object.assign(new Error(`${command.exe} took too long.`), { code: 'TIMEOUT' }));
      }, command.timeout * 1000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => {
        clearTimeout(timer);
        for (const secret of secrets) output = output.split(secret).join('********');
        fs.appendFileSync(this.logFile(logId), `\n==== ${new Date().toISOString()} ${path.basename(command.exe)} ${command.args.join(' ')} (exit ${code}) ====\n${output}`);
        if (code === 0) resolve(output);
        else reject(new Error(output.split(/\r?\n/).filter(Boolean).slice(-2).join(' ') || `${command.exe} failed (exit ${code}).`));
      });
    });
  }

  resolve(relative) {
    const file = path.resolve(this.root, relative);
    if (!file.startsWith(this.root + path.sep)) throw new Error('Path outside the repack folder.');
    return file;
  }

  logFile(id) { return path.join(this.root, 'logs', `launcher-${id}.log`); }

  // Who listens on a port: { pid, file, inside } (inside = a program of this repack). Several
  // repacks use the same ports, so an answering port is not proof that this server is running.
  async portOwner(port) {
    if (process.platform !== 'win32') return null;
    const stdout = await listening();
    const line = stdout.split(/\r?\n/).find(row => new RegExp(`:${port}\\s+\\S+\\s+LISTENING\\s+\\d+`).test(row));
    let pid = Number(line?.trim().split(/\s+/).pop());
    // Some sandboxed or virtualised Windows list no listener in netstat (or give it process 0); Get-NetTCPConnection
    // still has the socket, sometimes without a state: a socket with no remote end (port 0) is a listener.
    // Fallback taken from xpoo1xp's squidbots-launcher (MIT).
    if (!pid) pid = (await listeningSockets()).find(row => row.port === Number(port))?.pid || 0;
    if (!pid) return null;
    this.paths ||= new Map();
    if (!this.paths.has(pid)) {
      if (this.paths.size > 64) this.paths.clear();
      this.paths.set(pid, await this.exePath(pid));
    }
    const file = this.paths.get(pid);
    if (!file) {
      // Another user's or a system process hides its path, not its name.
      this.names ||= new Map();
      if (this.names.size > 64) this.names.clear();
      if (!this.names.has(pid)) this.names.set(pid, await this.exeName(pid));
      return { pid, file: '', name: this.names.get(pid), inside: null };
    }
    return { pid, file, inside: this.inside(file) };
  }

  // The full path of a running process ('' when it ended or cannot be read).
  async exePath(pid) {
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${Number(pid)}).Path`], { windowsHide: true, timeout: 10000 }).catch(() => ({ stdout: '' }));
    return String(stdout).trim();
  }

  async exeName(pid) {
    const { stdout } = await exec('tasklist.exe', ['/FI', `PID eq ${Number(pid)}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 8000 }).catch(() => ({ stdout: '' }));
    return /^"([^"]+)"/m.exec(String(stdout))?.[1] || '';
  }

  // A port held by a program that is not this server's: outside its folder, or with a hidden path and a name none of its
  // programs has (a system service on 8085 was shown as the world running). An unknown name stays « this server ».
  foreignOwner(owner) {
    if (owner?.inside === false) return owner.file;
    return owner?.inside === null && owner.name && !SERVER_PROGRAMS.has(owner.name.toLowerCase()) ? owner.name : '';
  }

  inside(file) { return !!file && path.resolve(file).toLowerCase().startsWith(this.root.toLowerCase() + path.sep); }

  // Who holds each port of this server (its services, plus the extra ones given: the realms' worlds), for the Ports
  // panel: [{ port, label, busy, pid, file, inside }]. inside: true = a program of this server, false = another one,
  // null = listening but its path could not be read (another user's or a system process).
  // Idea taken from the port check of xpoo1xp's squidbots-launcher (MIT), with the end of a process asked for below.
  async portScan(extra = []) {
    const wanted = this.services.map(service => ({ port: service.port, label: service.name }));
    for (const item of extra) {
      const port = Number(item?.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535 || wanted.some(row => row.port === port)) continue;
      wanted.push({ port, label: String(item.label || `Port ${port}`).slice(0, 40) });
    }
    const rows = [];
    for (const item of wanted) {
      const owner = await this.portOwner(item.port).catch(() => null);
      rows.push({ port: item.port, label: item.label, busy: !!owner?.pid, pid: owner?.pid || 0, file: owner?.file || '', inside: owner?.pid ? owner.inside : false });
    }
    return { ports: rows };
  }

  // Ends the program that holds a port, asked from the Ports panel after its confirmation. Only the very process the
  // panel showed: the port is read again and nothing is ended if another process holds it now, if it is a program of
  // this server (those stop with Stop, which saves), the launcher itself or a Windows process. Never by name, never /T.
  async killPort(port, pid) {
    const wanted = Number(port);
    const expected = Number(pid);
    if (!Number.isInteger(wanted) || wanted < 1 || wanted > 65535) throw new Error('Invalid port.');
    netstatCache = { at: 0, job: null }; socketsCache = { at: 0, job: null };
    const owner = await this.portOwner(wanted);
    if (!owner?.pid) throw new Error(`Port ${wanted} is free already.`);
    if (owner.pid !== expected) throw new Error(`Port ${wanted} is held by another process now (${owner.pid}). Check the ports again.`);
    if (owner.inside) throw new Error(`Port ${wanted} is held by a program of this server: stop it with Stop.`);
    if (owner.pid === process.pid || owner.pid <= 4) throw new Error(`Process ${owner.pid} cannot be ended from here.`);
    await this.endPortProcess(owner.pid).catch(error => {
      const detail = String(error?.stderr || error?.stdout || error?.message || '').trim();
      throw new Error(`Could not end process ${owner.pid}${detail ? `: ${detail}` : ''}`);
    });
    for (let i = 0; i < 50 && await portOpen(wanted).catch(() => false); i++) await pause(100);
    netstatCache = { at: 0, job: null }; socketsCache = { at: 0, job: null };
    this.paths?.delete(owner.pid);
    return { port: wanted, pid: owner.pid, file: owner.file || '' };
  }

  endPortProcess(pid) { return exec('taskkill.exe', ['/PID', String(Number(pid)), '/F'], { windowsHide: true, timeout: 15000 }); }

  // The ports of this server held by a program of another folder (the original beside its copy, another repack with
  // the same ports): [{ name, port, file }]. Its scripts would take that program for their own MySQL or world.
  async foreignListeners() {
    const found = [];
    for (const service of this.services) {
      const owner = await this.portOwner(service.port).catch(() => null);
      const file = this.foreignOwner(owner);
      if (file) found.push({ name: service.name, port: service.port, file });
    }
    return found;
  }

  // The programs of this server still running, whoever started them (a previous launcher, the repack's own scripts):
  // only processes whose executable lies inside the server folder, never another MySQL of the PC.
  async processesInside(names = ['mysqld.exe', 'authserver.exe', 'worldserver.exe']) {
    if (process.platform !== 'win32') return [];
    const filter = names.map(name => `Name='${name.replace(/[^\w.-]/g, '')}'`).join(' OR ');
    const script = `Get-CimInstance Win32_Process -Filter "${filter}" | ForEach-Object { '{0}|{1}' -f $_.ProcessId, $_.ExecutablePath }`;
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 15000 }).catch(() => ({ stdout: '' }));
    return String(stdout).split(/\r?\n/).map(line => {
      const at = line.indexOf('|');
      return at > 0 ? { pid: Number(line.slice(0, at).trim()), file: line.slice(at + 1).trim() } : null;
    }).filter(item => item && Number.isInteger(item.pid) && item.pid > 0 && this.inside(item.file));
  }

  async processAlive(id) {
    try {
      const record = JSON.parse(fs.readFileSync(path.join(this.root, '.state', `${id}.json`), 'utf8'));
      if (!record?.pid || !String(record.exe || '').toLowerCase().startsWith(this.root.toLowerCase())) return false;
      process.kill(Number(record.pid), 0);
      if (process.platform !== 'win32') return true;
      // Windows gives a number again once its process ended (the launcher itself got MySQL's old one): the process
      // must still be the program the repack started.
      const { stdout } = await exec('tasklist.exe', ['/FI', `PID eq ${Number(record.pid)}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 8000 });
      const name = /^"([^"]+)"/m.exec(stdout)?.[1] || '';
      // Same program name is not enough either: Windows may give the number to another copy of it (another server's
      // MySQL). The running file must be the one inside this server, else the record is old (it stays: it is manage.py's).
      if (name.toLowerCase() !== path.basename(String(record.exe)).toLowerCase()) return false;
      const file = await this.exePath(record.pid);
      return !file || this.inside(file);
    } catch { return false; }
  }

  async status() {
    const result = [];
    for (const service of this.services) {
      const open = await portOpen(service.port);
      const transient = this.states.get(service.id);
      let state = transient && (transient === 'starting' ? !open : open) ? transient : open ? 'running' : 'stopped';
      // The repack records the process it started (.state/<service>.json): alive with its port still closed,
      // the service is loading (a first world start with bots takes minutes), not stopped.
      // While it stops, the world closes its port first and saves for a few seconds more: still « stopping ».
      if (state === 'stopped' && await this.processAlive(service.id)) state = transient === 'stopping' || this.ending.has(service.id) ? 'stopping' : 'starting';
      else if (state === 'stopped') this.ending.delete(service.id);
      // Loading seen only from .state (no start of the launcher): past the longest start, it is stuck, not starting
      // for ever (Pilote 29/11, 14 min of « CoA is starting »): the home page then offers to force it to stop.
      let stuck = false;
      if (state === 'starting' && !transient && !this.pending?.has(service.id)) {
        if (!this.loadingSince.has(service.id)) this.loadingSince.set(service.id, Date.now());
        stuck = Date.now() - this.loadingSince.get(service.id) > (this.stuckAfter ?? (service.startTimeout + (service.id === 'world' ? UPDATING_MAX : 0)) * 1000);
      } else this.loadingSince.delete(service.id);
      let other = '';
      if (state === 'running') {
        other = this.foreignOwner(await this.portOwner(service.port));
        if (other) state = 'foreign';
      }
      result.push({ id: service.id, name: service.name, port: service.port, state, other, variant: this.variant(service), updating: state === 'starting' && this.late.has(service.id), stuck, managed: this.children.has(service.id), console: service.console && this.children.has(service.id) });
    }
    return result;
  }

  async assertPortFree(service) {
    if (!(await portOpen(service.port))) return false;
    const owner = await this.portOwner(service.port);
    const file = this.foreignOwner(owner);
    if (file) throw new Error(`${service.name}: port ${service.port} is used by another program (${file}). Stop it first.`);
    return true;
  }

  async emit() { this.notify(await this.status()); }

  // A second Start of a service already starting (double click, home page and a realm card) waits for the first one.
  start(id) {
    this.pending ||= new Map();
    if (this.pending.has(id)) return this.pending.get(id);
    const job = this.startOnce(id).finally(() => this.pending.delete(id));
    this.pending.set(id, job);
    return job;
  }

  async startOnce(id) {
    const service = this.services.find(item => item.id === id);
    if (!service) throw new Error('Unknown service.');
    if (this.states.get(id) === 'stopping') throw new Error(`${service.name} is stopping: wait until it is stopped.`);
    this.ending.delete(id);
    if (await this.assertPortFree(service)) return;
    const start = this.startCommand(service);
    if (start) {
      // The repack's own manager starts the service (and whatever it depends on) and waits for it.
      this.states.set(id, 'starting');
      await this.emit();
      const began = Date.now();
      let script = null;
      const watch = this.watchStart(service, () => script);
      try { await this.run({ ...start, timeout: Math.max(start.timeout, service.startTimeout) }, id, [], [], { keepTree: true, onSpawn: child => { script = child; } }); }
      catch (error) {
        // The world (and its supervisor) ended while loading: said at once, in words, not 10 minutes later.
        if (watch.died) throw new Error(`${service.name} stopped while loading. Look at its log (Core\\Logs\\Server.log), then start the server again.`);
        // CoA 2.9.2 and older give up after 20 s on a slow or busy PC while the supervisor still starts the world:
        // the start is only failed once nothing of it is alive any more, or after the service's own time.
        if (!(await this.lateStart(service, began))) {
          // Still alive but silent: the launcher stops waiting, it never ends a world that loads.
          if (await this.processAlive(id) || (id === 'world' && await this.processAlive('supervisor'))) throw new Error(`${service.name} is still loading after ${Math.round((Date.now() - began) / 60000)} minutes and does not answer yet. It was not stopped: the page shows it as soon as it is up; if it never comes, force it to stop from the home page.`);
          throw error;
        }
      }
      finally { watch.stop(); this.states.delete(id); await this.emit(); }
      if (!(await portOpen(service.port))) throw new Error(`${service.name} did not open port ${service.port}. Look at its log.`);
      if (id === 'auth') await this.onAuthStarted?.().catch(() => {});
      return;
    }
    const exe = this.resolve(service.exe);
    if (!fs.existsSync(exe)) throw new Error(`${service.name}: ${service.exe} is missing. Install or repair the repack first.`);
    await fsp.mkdir(path.dirname(this.logFile(id)), { recursive: true });
    const log = fs.openSync(this.logFile(id), 'a');
    fs.writeSync(log, `\n==== ${new Date().toISOString()} started by the launcher ====\n`);
    // The core's SQL updater writes the MySQL password to %TEMP%\mysql_ac.conf, a fixed name: a temp folder of its
    // own beside the program, so a realm applying its updates at the same time never removes it.
    const tmp = /^(world|auth)server\.exe$/i.test(path.basename(exe)) ? path.join(path.dirname(exe), 'tmp') : '';
    if (tmp) await fsp.mkdir(tmp, { recursive: true });
    // A --port argument follows the port the launcher watches (repack.json may move it), else the light never turns green.
    const args = service.args.map(arg => arg.replace(/\{root\}/g, this.root)).map(arg => /^--port=/i.test(arg) ? `--port=${service.port}` : arg);
    const child = spawn(exe, args, {
      cwd: this.resolve(service.cwd || '.'), windowsHide: true, detached: false,
      stdio: [service.console ? 'pipe' : 'ignore', log, log], env: tmp ? { ...process.env, TEMP: tmp, TMP: tmp } : process.env,
    });
    fs.closeSync(log);
    // The world and MySQL are started by the repack's script: the program itself is pinned once it appears.
    if (this.pin && (id === 'world' || id === 'mysql')) this.pin(id, this.root, Date.now()).catch(() => {});
    this.children.set(id, child);
    this.states.set(id, 'starting');
    // Writing to a program that has just ended fails on its pipe: an unhandled pipe error would crash the launcher.
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.on('error', () => {});
    child.once('exit', () => { this.children.delete(id); this.states.delete(id); this.emit().catch(() => {}); });
    child.once('error', () => { this.children.delete(id); this.states.delete(id); });
    await this.emit();
    const deadline = Date.now() + service.startTimeout * 1000;
    while (Date.now() < deadline) {
      if (!this.children.has(id)) throw new Error(`${service.name} stopped while starting. Look at its log.`);
      if (await portOpen(service.port)) { this.states.delete(id); await this.emit(); if (id === 'auth') await this.onAuthStarted?.().catch(() => {}); return; }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    this.states.delete(id);
    await this.emit();
    throw new Error(`${service.name} did not open port ${service.port} in time. Look at its log.`);
  }

  // While the start script runs: once the service (or the world's supervisor) was seen alive, both gone for two looks
  // in a row with the port closed is a death while loading — the script is ended (only it) and the start fails.
  watchStart(service, script) {
    const state = { died: false, stopped: false, stop() { this.stopped = true; } };
    (async () => {
      let seen = false, misses = 0;
      while (!state.stopped) {
        await pause(this.watchDelay ?? 5000);
        if (state.stopped || await portOpen(service.port)) return;
        const alive = await this.processAlive(service.id) || (service.id === 'world' && await this.processAlive('supervisor'));
        if (alive) { seen = true; misses = 0; continue; }
        if (!seen || ++misses < 2 || state.stopped) continue;
        state.died = true;
        try { const child = script(); if (child && child.exitCode === null) child.kill(); } catch {}
        return;
      }
    })().catch(() => {});
    return state;
  }

  // The port opened after the start script gave up, while the repack's supervisor or the service's own process lived.
  async lateStart(service, began) {
    const deadline = began + service.startTimeout * 1000;
    const longest = began + Math.max(service.startTimeout, service.id === 'world' ? UPDATING_MAX : 0) * 1000;
    this.late.add(service.id);
    await this.emit();
    try {
      for (;;) {
        if (await portOpen(service.port)) return true;
        const now = Date.now();
        if (now >= longest || (now >= deadline && now - this.logsChanged() >= (this.logsQuiet ?? LOGS_QUIET))) return false;
        if (!(await this.processAlive(service.id)) && !(service.id === 'world' && await this.processAlive('supervisor'))) return false;
        await pause(this.lateDelay ?? 2000);
      }
    } finally { this.late.delete(service.id); }
  }

  // When the server's logs (Core\Logs: the world's console, its SQL updates) last changed; 0 without any.
  logsChanged() {
    const dir = path.join(this.root, 'Core', 'Logs');
    try { return fs.readdirSync(dir).reduce((last, name) => { try { return Math.max(last, fs.statSync(path.join(dir, name)).mtimeMs); } catch { return last; } }, 0); } catch { return 0; }
  }

  startCommand(service) {
    if (this.withBots === false) return service.start;
    const alternative = (service.alternatives || []).find(item => fs.existsSync(path.join(this.root, item.exists)));
    return alternative?.start || service.start;
  }

  // Which variant a service will start with, for the page ("Worldserver · with CoA Bots").
  variant(service) {
    if (this.withBots === false) return '';
    return (service.alternatives || []).find(item => fs.existsSync(path.join(this.root, item.exists)))?.label || '';
  }

  // The worldserver applies the updates of the auth database too: the authserver starts once the world is up
  // (an authserver of CoA Bots 2.6 stops at start when its new tables are not there yet).
  async startAll() {
    const order = [...this.services.filter(service => service.id !== 'auth'), ...this.services.filter(service => service.id === 'auth')];
    for (const service of order) await this.start(service.id);
  }

  // Finds the process listening on a port and returns it only if it lives in the repack folder.
  async ownedProcess(port) {
    const owner = await this.portOwner(port);
    return owner?.inside ? { pid: owner.pid, file: owner.file } : null;
  }

  // A stop done outside this class (the world by its console): shown « stopping » while it runs and afterwards, as long
  // as the process is still saving.
  async stopping(id, work) {
    this.states.set(id, 'stopping');
    this.ending.add(id);
    await this.emit();
    try { return await work(); } finally { this.states.delete(id); await this.emit(); }
  }

  async stop(id) {
    this.lastStop = Date.now();
    const service = this.services.find(item => item.id === id);
    if (!service) throw new Error('Unknown service.');
    if (!(await portOpen(service.port))) return;
    // A service started by the repack's manager is stopped the way the manager wants: all together, in order.
    if (service.start && !service.stop && this.commands.stopAll) { await this.stopAll(); return; }
    this.states.set(id, 'stopping');
    this.ending.add(id);
    await this.emit();
    const child = this.children.get(id);
    try {
      if (service.stop) {
        await this.run(service.stop, id);
      } else if (child && service.console && service.stopCommand) {
        // A console already closed means the world ended by itself: the wait below sees it.
        if (child.stdin?.writable) { try { child.stdin.write(`${service.stopCommand}\r\n`); } catch (error) { if (!PIPE_GONE.has(error.code)) throw error; } }
      } else if (service.stopExe) {
        // A busy MySQL (the world has just saved) may answer late or fail: the wait and the last resort below still stop it.
        await this.gracefulStop(service);
      } else if (child) {
        await exec('taskkill.exe', ['/PID', String(child.pid), '/T'], { windowsHide: true }).catch(() => {});
      } else {
        const owner = await this.ownedProcess(service.port);
        if (!owner) throw new Error(`${service.name} was not started from this repack; stop it where it was started.`);
        await exec('taskkill.exe', ['/PID', String(owner.pid), '/T'], { windowsHide: true }).catch(() => {});
      }
      const deadline = Date.now() + 90 * 1000;
      while (Date.now() < deadline && await portOpen(service.port)) await pause(1000);
      if (await portOpen(service.port)) {
        const owner = child ? { pid: child.pid } : await this.ownedProcess(service.port);
        if (owner) await exec('taskkill.exe', ['/PID', String(owner.pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
      }
    } finally {
      this.states.delete(id);
      await this.emit();
    }
  }

  async gracefulStop(service) {
    await exec(this.resolve(service.stopExe), service.stopArgs, { cwd: this.root, windowsHide: true, timeout: 60000 })
      .catch(error => { this.note(service.id, `${path.basename(service.stopExe)} failed (${error.message}); the launcher waits for the port, then stops it itself.`); });
  }

  async anyOpen(services) {
    for (const service of services) if (await portOpen(service.port)) return true;
    return false;
  }

  // Never under a world or an authserver still at work (the world closes its port first and saves for a while):
  // once they are gone, a MySQL of this server still running gets a minute to end, then is ended.
  // The CoA world and the authserver of THIS repack (the exe under its folder) still alive after the repack's stop-all.
  // Rehearsal 29/11: manage.py's supervisor died on a locked .state\world.json, its worldserver went on alone, stop-all
  // said all was stopped and « Stop the server » left it running. The world is asked to save and stop by the remote
  // console (asked again while it does not answer, for up to a minute), then given the save time; ended by force only
  // as a last resort. The realms' worlds (same exe, own pids) are never touched.
  async worldsLeftInside() {
    // A plain list or a promise (a failing one: no realm skipped is safer than no stop at all).
    const skip = new Set(this.realmPids ? await Promise.resolve().then(() => this.realmPids()).catch(() => []) : []);
    return (await this.processesInside(['worldserver.exe', 'authserver.exe'])).filter(item => !skip.has(item.pid));
  }

  // taskkill /T (the program is asked to end), or /T /F (forced).
  endProcess(pid, force) { return exec('taskkill.exe', ['/PID', String(pid), '/T', ...(force ? ['/F'] : [])], { windowsHide: true }).catch(() => {}); }

  async stopWorldLeft() {
    let found = await this.worldsLeftInside();
    if (!found.length) return;
    const list = () => found.map(item => `${path.basename(item.file)} PID ${item.pid}`).join(', ');
    this.note('world', `Still running after the stop (${list()}): asked to save and stop.`);
    const isWorld = item => /worldserver\.exe$/i.test(item.file);
    // The authserver keeps nothing: ended as usual.
    for (const item of found.filter(item => !isWorld(item))) await this.endProcess(item.pid, false);
    let asked = !found.some(isWorld);
    const answer = Date.now() + (this.shutdownWait ?? 60000);
    while (!asked && Date.now() < answer) {
      asked = this.shutdownWorld ? await this.shutdownWorld().then(() => true, () => false) : false;
      if (!asked) { await pause(this.shutdownRetry ?? 10000); if (!(found = await this.worldsLeftInside()).some(isWorld)) { asked = true; } }
    }
    const until = Date.now() + (asked ? (this.saveWait ?? 300000) : 0);
    while ((found = await this.worldsLeftInside()).length && Date.now() < until) await pause(this.leftPoll ?? 2000);
    if (!found.length) { this.note('world', 'Stopped.'); return; }
    for (const item of found) await this.endProcess(item.pid, false);
    const last = Date.now() + (this.killWait ?? 20000);
    while ((found = await this.worldsLeftInside()).length && Date.now() < last) await pause(this.leftPoll ?? 2000);
    for (const item of found) await this.endProcess(item.pid, true);
    if (found.length) this.note('world', `Forced to stop (${list()}).`);
  }

  async stopMysqlLeft() {
    const mysql = this.services.find(service => service.id === 'mysql');
    if (!mysql || process.platform !== 'win32') return;
    const others = this.services.filter(service => service.id !== 'mysql');
    const until = Date.now() + (this.saveWait ?? 300000);
    for (;;) {
      if (await this.anyOpen(others)) return;
      if (!(await this.processesInside(['worldserver.exe', 'authserver.exe'])).length) break;
      if (Date.now() >= until) return;
      await pause(2000);
    }
    const left = async () => (await this.processesInside(['mysqld.exe'])).length > 0 || (await this.ownedProcess(mysql.port)) !== null;
    const grace = Date.now() + (this.mysqlWait ?? 60000);
    while (Date.now() < grace && await left()) await pause(2000);
    let found = await this.processesInside(['mysqld.exe']);
    if (!found.length) return;
    this.note('mysql', `MySQL still running after the stop (${found.map(item => `PID ${item.pid}`).join(', ')}): ending it.`);
    for (const item of found) await exec('taskkill.exe', ['/PID', String(item.pid), '/T'], { windowsHide: true }).catch(() => {});
    const last = Date.now() + 20000;
    while (Date.now() < last && (found = await this.processesInside(['mysqld.exe'])).length) await pause(2000);
    for (const item of found) await exec('taskkill.exe', ['/PID', String(item.pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
    if (found.length) this.note('mysql', `MySQL forced to stop (${found.map(item => `PID ${item.pid}`).join(', ')}).`);
  }

  note(id, text) { try { fs.mkdirSync(path.dirname(this.logFile(id)), { recursive: true }); fs.appendFileSync(this.logFile(id), `\n==== ${new Date().toISOString()} ${text}\n`); } catch {} }

  async stopAll() {
    this.lastStop = Date.now();
    if (this.commands.stopAll) {
      for (const service of this.services) { this.states.set(service.id, 'stopping'); this.ending.add(service.id); }
      await this.emit();
      let failure = null;
      try {
        // A worldserver that has only just started may refuse the graceful-shutdown connection:
        // one more try a few seconds later, before reporting a failure.
        try { await this.run(this.commands.stopAll, 'stop-all'); }
        catch {
          await pause(this.retryDelay ?? 15000);
          try { await this.run(this.commands.stopAll, 'stop-all'); } catch (error) { failure = error; }
        }
        // A world or authserver of this repack still running (its supervisor died, 29/11): saved and stopped anyway.
        await this.stopWorldLeft();
        // MySQL left behind (the stop script failed, or a previous launcher started it): stopped anyway.
        await this.stopMysqlLeft();
      } finally { this.states.clear(); await this.emit(); }
      if (failure && this.services.some(service => service.id !== 'mysql') && await this.anyOpen(this.services.filter(service => service.id !== 'mysql'))) throw failure;
      return;
    }
    for (const service of [...this.services].reverse()) await this.stop(service.id);
  }

  // Creates a game account (or gives an existing one a new password) through the repack console command, or the worldserver we started.
  // level: its rights on every realm (0 player to 3 administrator), see accounts.cjs.
  async createAccount(name, password, level, { change = false } = {}) {
    if (!ACCOUNT.test(name) || !PASSWORD.test(password)) throw new Error('Account names use 3-17 letters or digits; passwords 6-16 characters without spaces.');
    const commands = change ? [`account set password ${name} ${password} ${password}`] : [`account create ${name} ${password}`, ...(level ? [`account set gmlevel ${name} ${Number(level)} -1`] : [])];
    return this.accountCommands(commands, password);
  }

  accountLevel(name, level) {
    if (!ACCOUNT.test(name)) throw new Error('Account names use 3 to 17 letters or digits.');
    return this.accountCommands([`account set gmlevel ${name} ${Number(level)} -1`]);
  }

  async accountCommands(commands, password = '') {
    if (this.commands.console) {
      const lines = [...commands, 'exit'];
      const output = await this.run(this.commands.console, 'console', lines, password ? [password] : []);
      // The password went through stdin only; strip it from anything we keep or show.
      // The console echoes its "AC>" prompt around each answer: keep the answers only.
      return (password ? output.split(password).join('********') : output).split(/\r?\n/).map(line => line.replace(/AC>\s*/g, '').trim())
        .filter(line => line && !/^World console/i.test(line)).slice(-6).join('\n');
    }
    const world = this.services.find(service => service.console);
    const child = world && this.children.get(world.id);
    if (!child?.stdin?.writable) throw new Error('Start the worldserver from the launcher first.');
    for (const command of commands) {
      try { child.stdin.write(`${command}\r\n`); }
      catch (error) { if (PIPE_GONE.has(error.code)) throw new Error('The worldserver has just stopped: the command was not sent.'); throw error; }
    }
  }

  async tail(id, lines = 200) {
    if (!this.services.some(service => service.id === id)) throw new Error('Unknown service.');
    const file = this.logFile(id);
    const stat = await fsp.stat(file).catch(() => null);
    if (!stat) return '';
    const size = Math.min(stat.size, 256 * 1024);
    const handle = await fsp.open(file, 'r');
    try {
      const buffer = Buffer.alloc(size);
      await handle.read(buffer, 0, size, stat.size - size);
      return buffer.toString('utf8').split(/\r?\n/).slice(-lines).join('\n');
    } finally { await handle.close(); }
  }

}

// The listening sockets seen by Get-NetTCPConnection, [{ port, pid }], read once for every question of the same tick.
let socketsCache = { at: 0, job: null };
function listeningSockets() {
  if (process.platform !== 'win32') return Promise.resolve([]);
  if (socketsCache.job && Date.now() - socketsCache.at < 3000) return socketsCache.job;
  const script = "Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $_.RemotePort -eq 0 -and $_.OwningProcess -gt 0 } | ForEach-Object { '{0}|{1}' -f $_.LocalPort, $_.OwningProcess }";
  socketsCache = { at: Date.now(), job: exec('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 15000 })
    .then(result => String(result.stdout).split(/\r?\n/).map(line => line.trim().split('|').map(Number)).filter(([port, pid]) => port > 0 && pid > 0).map(([port, pid]) => ({ port, pid })))
    .catch(() => []) };
  return socketsCache.job;
}

// netstat once for every question of the same tick (status() asks it for each running service).
let netstatCache = { at: 0, job: null };
function listening() {
  if (process.platform !== 'win32') return Promise.resolve('');
  if (netstatCache.job && Date.now() - netstatCache.at < 3000) return netstatCache.job;
  netstatCache = { at: Date.now(), job: exec('netstat.exe', ['-ano', '-p', 'TCP'], { windowsHide: true, timeout: 10000 }).then(result => result.stdout).catch(() => '') };
  return netstatCache.job;
}

module.exports = { ServerControl, validateServices, validateCommand, portOpen };
