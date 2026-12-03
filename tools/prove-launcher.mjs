#!/usr/bin/env node
// Proves that a launcher installer works before it is published (user's rule, 13/11/2026: "always test before
// pushing a launcher"). Windows only.
//   node tools/prove-launcher.mjs <Setup.exe> --dir <empty install folder> --server <test server folder> [--previous <app.asar>] [--port 9334]
// 1. Installs the EXACT installer silently in its own folder (never the player's).
// 2. Checks the installed app.asar: every package it ships has its dependencies inside it, every bare require of
//    src/ resolves (the 0.4.1 installer lacked fs-extra and 13 more and could not start). With --previous, the
//    package list is compared with the published version's: a package that disappears refuses the proof.
// 3. Starts the installed launcher with a profile of its own and reads its page over CDP until the home screen
//    shows. An error box ("The launcher could not start") keeps the process alive but has no page: refused.
// 4. With a test server installed (--server), clicks every tab with REAL mouse events (pressed 90 ms, then released) and
//    counts how often the page is redrawn. In 0.5.5 the home page was redrawn without end: no click got through, and
//    nothing saw it, because the tests called element.click() and had no server.
// Writes <Setup.exe>.proof.json (SHA-512 of the installer, version, packages, home text). publish-launcher.mjs
// publishes nothing without a proof of the same installer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire, builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const [setup] = args._;
const port = Number(args.port || 9334);
if (!setup || !args.dir || !args.server || !fs.existsSync(setup) || !fs.existsSync(path.join(args.server, 'RELEASE.txt'))) {
  console.log('Usage: node tools/prove-launcher.mjs <Setup.exe> --dir <empty install folder> --server <test server folder> [--previous <app.asar>] [--port 9334]');
  process.exit(1);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const asar = createRequire(path.join(here, '..', 'launcher', 'package.json'))('@electron/asar');
const fail = message => { console.error(`REFUSED: ${message}`); process.exit(2); };
const dir = path.resolve(args.dir);
if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail(`${dir} is not empty: give a new folder.`);

const sha512 = crypto.createHash('sha512').update(fs.readFileSync(setup)).digest('base64');

// 1. Silent install (NSIS: /D= last, unquoted).
// The NSIS installer uninstalls the version registered for this user (HKCU Uninstall\{guid}), whatever its folder:
// it closes that launcher and deletes its folder (26/11: the Builder's install was closed by a proof). On a player's
// PC that is the update of their one install; here other installs are someone else's. So the SquidBots entries are
// set aside during the install and put back after it: the proof touches only its own folder.
const reg = (...a) => spawnSync('reg.exe', a, { encoding: 'utf8', windowsHide: true });
const UNINSTALL = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const registered = () => {
  const out = reg('query', UNINSTALL, '/s', '/f', 'SquidBots', '/d').stdout || '';
  return [...new Set([...out.matchAll(/^HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\([^\r\n\\]+)\s*$/gm)].map(m => m[1]))];
};
const aside = fs.mkdtempSync(path.join(process.env.TEMP || dir, 'prove-reg-'));
const keysOf = guid => [`${UNINSTALL}\\${guid}`, `HKCU\\Software\\${guid}`];
const before = registered();
const saved = [];
for (const guid of before) for (const key of keysOf(guid)) {
  const file = path.join(aside, `${saved.length}.reg`);
  if (reg('export', key, file, '/y').status === 0) { saved.push(file); reg('delete', key, '/f'); }
}
const putBack = () => {
  for (const guid of registered()) for (const key of keysOf(guid)) reg('delete', key, '/f');
  for (const file of saved) reg('import', file);
};
let installed;
try { installed = spawnSync(path.resolve(setup), ['/S', `/D=${dir}`], { stdio: 'inherit' }); }
finally { putBack(); }
if (before.length) console.log(`registry: ${before.length} SquidBots install(s) set aside during the install, put back`);
if (installed.status !== 0) fail(`the installer exited with ${installed.status}.`);
const exe = fs.readdirSync(dir).find(name => name.endsWith('.exe') && !/^uninstall/i.test(name));
const archive = path.join(dir, 'resources', 'app.asar');
if (!exe || !fs.existsSync(archive)) fail('no launcher or app.asar in the installed folder.');

// 2. The packages of the asar and their dependencies.
const files = asar.listPackage(archive).map(file => file.replace(/\\/g, '/'));
const packagesOf = list => [...new Set(list.map(file => /^\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1]).filter(Boolean))].sort();
const packages = packagesOf(files);
const read = file => asar.extractFile(archive, file.replace(/^\//, '').replace(/\//g, path.sep)).toString();
const missing = [];
for (const file of files.filter(file => /^\/node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+\/package\.json$/.test(file))) {
  const base = file.slice(0, -'/package.json'.length);
  const name = JSON.parse(read(file)).name;
  if (!base.endsWith(`/${name}`)) continue;
  for (const dep of Object.keys(JSON.parse(read(file)).dependencies || {})) {
    // Node looks in base/node_modules, then up the tree.
    const parts = base.split('/node_modules/');
    let found = false;
    for (let i = parts.length; i >= 1 && !found; i--) found = files.includes(`${parts.slice(0, i).join('/node_modules/')}/node_modules/${dep}/package.json`);
    if (!found) missing.push(`${name} needs ${dep}`);
  }
}
const builtins = new Set([...builtinModules, 'electron', 'original-fs']);
for (const file of files.filter(file => /^\/src\/.*\.(c?js|mjs)$/.test(file))) {
  for (const match of read(file).matchAll(/require\(\s*['"]([^'"./][^'"]*)['"]\s*\)/g)) {
    const name = match[1].startsWith('@') ? match[1].split('/').slice(0, 2).join('/') : match[1].split('/')[0];
    if (!name.startsWith('node:') && !builtins.has(name) && !packages.includes(name)) missing.push(`${file} requires ${name}`);
  }
}
if (missing.length) fail(`missing in app.asar:\n  ${missing.join('\n  ')}`);
let removed = [];
if (args.previous) {
  const before = packagesOf(asar.listPackage(args.previous).map(file => file.replace(/\\/g, '/')));
  removed = before.filter(name => !packages.includes(name));
  const added = packages.filter(name => !before.includes(name));
  console.log(`packages: ${before.length} before, ${packages.length} now${added.length ? `; added ${added.join(', ')}` : ''}${removed.length ? `; REMOVED ${removed.join(', ')}` : ''}`);
  if (removed.length && !args['allow-removed']) fail(`packages removed since the previous version: ${removed.join(', ')} (--allow-removed if meant).`);
}

// 3. A real start, with a profile of its own, up to the home screen.
const profile = path.join(dir, '..', `${path.basename(dir)}-profile`);
fs.mkdirSync(profile, { recursive: true });
const server = path.resolve(args.server);
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ language: 'en', startServerOnOpen: false, autoCheckAddons: false, notifications: false, dawnriseAsked: true, installPaths: { server }, instances: [server] }, null, 2));
const child = spawn(path.join(dir, exe), [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], { env: { ...process.env, COA_LAUNCHER_PROFILE: profile }, detached: true, stdio: 'ignore' });
// Its own process only, through its handle (never taskkill /T: a reused parent PID takes unrelated programs with it).
// Electron's other processes end with it.
const stop = () => child.kill();
let home = null;
for (let i = 0; i < 60 && !home; i++) {
  await new Promise(resolve => setTimeout(resolve, 1000));
  const page = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).then(list => list.find(item => item.type === 'page')).catch(() => null);
  if (!page) continue;
  home = await new Promise(resolve => {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    ws.onerror = () => resolve(null);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "typeof App === 'object' && document.querySelector('nav, header') ? document.body.innerText.slice(0, 200) : ''", returnByValue: true } }));
    ws.onmessage = message => { const data = JSON.parse(message.data); if (data.id === 1) { ws.close(); resolve(data.result?.result?.value || null); } };
  });
}
if (!home) { stop(); fail('the installed launcher did not reach its home screen within 60 s (no page: an error box?).'); }

// 4. Real clicks.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function realClicks() {
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(item => item.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const send = (method, params = {}) => new Promise(resolve => {
    const n = ++id;
    const heard = message => { const data = JSON.parse(message.data); if (data.id === n) { ws.removeEventListener('message', heard); resolve(data.result); } };
    ws.addEventListener('message', heard);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const ev = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
  const closeDialogs = async () => { for (let i = 0; i < 4; i++) { await ev("(() => { const d = document.querySelector('#dialog'); if (d?.open) d.close(); })()"); await sleep(500); } };
  await sleep(12000);
  await closeDialogs();
  if (!(await ev('App.state.server?.path'))) return { error: 'the test server is not seen as installed' };
  const redraws = await ev("new Promise(r => { let n = 0; const o = new MutationObserver(() => n++); o.observe(document.querySelector('#view'), { childList: true }); setTimeout(() => { o.disconnect(); r(n); }, 5000); })");
  const tabs = await ev("[...document.querySelectorAll('#tabs [data-tab], #tabs-right [data-tab]')].map(b => b.dataset.tab).filter(id => id !== 'home')");
  const lost = [];
  for (const tab of [...tabs, ...tabs]) {
    await ev("App.state.tab !== 'home' && App.go('home')");
    await sleep(1200);
    await closeDialogs();
    const at = await ev(`(() => { const r = document.querySelector('nav [data-tab="${tab}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 });
    await sleep(90);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1 });
    await sleep(400);
    if ((await ev('App.state.tab')) !== tab) lost.push(tab);
  }
  ws.close();
  return { clicks: tabs.length * 2, lost, redraws };
}
const clicks = await realClicks().catch(error => ({ error: String(error?.message || error) }));
stop();
// One lost click is let through: a periodic redraw of the home page can fall between the press and the release (0.5.4 too).
if (clicks.error || !clicks.clicks || clicks.lost.length > 1 || clicks.redraws > 10) fail(`the home page does not take real clicks: ${JSON.stringify(clicks)}`);

const version = /"version"\s*:\s*"([^"]+)"/.exec(read('/package.json'))?.[1];
const proof = { installer: path.basename(setup), sha512, version, packages, removed, home: home.replace(/\s+/g, ' ').trim(), clicks, at: new Date().toISOString() };
fs.writeFileSync(`${setup}.proof.json`, JSON.stringify(proof, null, 1));
console.log(`PROVED ${proof.installer} ${version}: ${packages.length} packages, all dependencies in place; home screen reached; ${clicks.clicks} real clicks, ${clicks.lost.length} lost.`);
