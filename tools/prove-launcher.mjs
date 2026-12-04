#!/usr/bin/env node
// Proves that a launcher installer works before it is published (user's rule, 13/11/2026: "always test before
// pushing a launcher"). Windows only.
//   node tools/prove-launcher.mjs <Setup.exe> --dir <empty install folder> --server <server in the NEW version> --server-previous <server in the previous version> [--previous <app.asar>] [--port 9334]
// 1. Installs the EXACT installer silently in its own folder (never the player's).
// 2. Checks the installed app.asar: every package it ships has its dependencies inside it, every bare require of
//    src/ resolves (the 0.4.1 installer lacked fs-extra and 13 more and could not start). With --previous, the
//    package list is compared with the published version's: a package that disappears refuses the proof.
// 3. Starts the installed launcher with a profile of its own and reads its page over CDP until the home screen
//    shows. An error box ("The launcher could not start") keeps the process alive but has no page: refused.
// 4. With a test server installed in the previous version, then in the new one: clicks every tab and every button of every
//    page, then Start, Play, Update, Who can join and Bots' language, with REAL mouse events (launcher-lab.mjs). In 0.5.5
//    the home page was redrawn without end: no click got through, and nothing saw it, because the tests called
//    element.click() and had no server. User's rule, 03/12/2026: always test the buttons before publishing.
// 5. prove-relaunch.mjs then proves the self-update and its relaunch, and adds them to the same proof.
// Writes <Setup.exe>.proof.json (SHA-512 of the installer, version, packages, home text). publish-launcher.mjs
// publishes nothing without a proof of the same installer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire, builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib.mjs';
import { sleep, setAside, openPage, clickEverything } from './launcher-lab.mjs';

const args = parseArgs(process.argv.slice(2));
const [setup] = args._;
const port = Number(args.port || 9334);
const isServer = folder => !!folder && fs.existsSync(path.join(folder, 'RELEASE.txt'));
if (!setup || !args.dir || !fs.existsSync(setup) || !isServer(args.server) || !isServer(args['server-previous'])) {
  console.log('Usage: node tools/prove-launcher.mjs <Setup.exe> --dir <empty install folder> --server <server in the NEW version> --server-previous <server in the previous version> [--previous <app.asar>] [--port 9334]');
  process.exit(1);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const asar = createRequire(path.join(here, '..', 'launcher', 'package.json'))('@electron/asar');
const fail = message => { console.error(`REFUSED: ${message}`); process.exit(2); };
const dir = path.resolve(args.dir);
if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail(`${dir} is not empty: give a new folder.`);

const sha512 = crypto.createHash('sha512').update(fs.readFileSync(setup)).digest('base64');

// 1. Silent install (NSIS: /D= last, unquoted).
const guard = setAside();
let installed;
try { installed = spawnSync(path.resolve(setup), ['/S', `/D=${dir}`], { stdio: 'inherit' }); }
finally { guard.putBack(); }
if (guard.count) console.log(`registry: ${guard.count} SquidBots install(s) set aside during the install, put back`);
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

// 3 and 4. A real start with a profile of its own, up to the home screen, then every button. Once per server.
async function visit(label, server, needs) {
  const profile = path.join(dir, '..', `${path.basename(dir)}-profile-${label}`);
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ language: 'en', startServerOnOpen: false, autoCheckAddons: false, notifications: false, dawnriseAsked: true, installPaths: { server }, instances: [server] }, null, 2));
  const child = spawn(path.join(dir, exe), [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], { env: { ...process.env, COA_LAUNCHER_PROFILE: profile }, detached: true, stdio: 'ignore' });
  // Its own process only, through its handle (never taskkill /T: a reused parent PID takes unrelated programs with it).
  // Electron's other processes end with it.
  try {
    const page = await openPage(port);
    let home = '';
    for (let i = 0; page && i < 60 && !home; i++) { await sleep(1000); home = await page.ev("typeof App === 'object' && document.querySelector('nav, header') ? document.body.innerText.slice(0, 200) : ''"); }
    if (!home) return { error: 'the installed launcher did not reach its home screen within 60 s (no page: an error box?).' };
    await sleep(12000);
    if (!(await page.ev('App.state.server?.path'))) return { error: 'the test server is not seen as installed.' };
    const clicks = await clickEverything(page, needs);
    page.close();
    return { home, server: fs.readFileSync(path.join(server, 'RELEASE.txt'), 'utf8').split(/\r?\n/)[0], ...clicks };
  } catch (error) { return { error: String(error?.message || error) }; }
  finally { child.kill(); await sleep(4000); }
}
const visits = {};
for (const [label, server, needs] of [
  ['previous', path.resolve(args['server-previous']), ['update', 'join', 'play', 'start']],
  ['new', path.resolve(args.server), ['join', 'language', 'play', 'start']],
]) {
  const v = visits[label] = await visit(label, server, needs);
  if (v.error) fail(`server ${label}: ${v.error}`);
  console.log(`server ${label} (${v.server}): ${v.clicks - v.dead.length} clicks out of ${v.clicks}, ${v.first} at the first try; ${v.redraws} redraws in 5 s; ${JSON.stringify(v.buttons)}`);
  // A periodic redraw may lose a click now and then (0.5.4 too), never one in twenty.
  if (v.dead.length || v.redraws > 10 || v.clicks - v.first > Math.max(1, v.clicks / 20)) fail(`server ${label}: buttons which do not answer:\n  ${v.dead.join('\n  ') || `${v.clicks - v.first} clicks lost at the first try, ${v.redraws} redraws`}`);
}
if (visits.previous.server === visits.new.server) fail('the two servers are in the same version.');

const version = /"version"\s*:\s*"([^"]+)"/.exec(read('/package.json'))?.[1];
const clicks = { total: visits.previous.clicks + visits.new.clicks, previous: visits.previous, new: visits.new };
const proof = { installer: path.basename(setup), sha512, version, packages, removed, home: visits.new.home.replace(/\s+/g, ' ').trim(), clicks, at: new Date().toISOString() };
fs.writeFileSync(`${setup}.proof.json`, JSON.stringify(proof, null, 1));
console.log(`PROVED ${proof.installer} ${version}: ${packages.length} packages, all dependencies in place; home screen reached; ${clicks.total} clicks out of ${clicks.total}. Next: prove-relaunch.mjs.`);
