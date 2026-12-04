#!/usr/bin/env node
// Proves the self-update of a launcher up to its relaunch, before it is published. Windows only, after prove-launcher.mjs.
//   node tools/prove-relaunch.mjs <Setup.exe> --from <published Setup.exe> --dir <empty install folder> --server <test server> --key <TEST private key> --pub <TEST public key>
// Once published, --public instead of --key and --pub: the real public feed, <Setup.exe> being the downloaded one.
// <Setup.exe> must have its .blockmap and latest.yml next to it. The feed is local and signed with the TEST key.
// 1. Installs the published version in its own folder, which then downloads the new one by itself.
// 2. Presses « Restart and update » with a REAL mouse click: the launcher closes, the installer runs and opens the new one.
// 3. The relaunched launcher must reach its home screen and take real clicks.
// The installer opens the launcher through the Start menu shortcut, without the environment of the test: it would open
// the profile of this PC's user. So that shortcut is given the test profile (--user-data-dir) for the time of the proof,
// and the published installer is first run over itself, without its relaunch, to check that an update leaves it alone.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { parseArgs, loadPrivateKey, writeSigned } from './lib.mjs';
import { sleep, setAside, installLocations, menuLink, running, processesOf, killOf, openPage } from './launcher-lab.mjs';

const args = parseArgs(process.argv.slice(2), { public: 'bool' });
const setup = args._[0] && path.resolve(args._[0]);
const missing = ['from', 'dir', 'server', ...(args.public ? [] : ['key', 'pub'])].filter(name => !args[name]);
if (!setup || missing.length) {
  console.log('Usage: node tools/prove-relaunch.mjs <Setup.exe> --from <published Setup.exe> --dir <empty install folder> --server <test server> --key <TEST private key> --pub <TEST public key>');
  process.exit(1);
}
// The key itself, or the file that holds it.
const pub = args.public ? '' : fs.existsSync(args.pub) ? fs.readFileSync(args.pub, 'utf8').trim() : args.pub;
if (!args.public && Buffer.from(pub, 'base64').length !== 32) { console.error('REFUSED: --pub is not a public key.'); process.exit(2); }
const dir = path.resolve(args.dir), exe = path.join(dir, 'SquidBots Server.exe'), server = path.resolve(args.server);
const work = `${dir}-relaunch`, profile = path.join(work, 'profile'), feed = path.join(work, 'feed');
if (/\s/.test(dir)) { console.error('REFUSED: no space in --dir.'); process.exit(2); }
if (fs.existsSync(dir) || fs.existsSync(work)) { console.error(`REFUSED: ${dir} or ${work} exists: give a new folder.`); process.exit(2); }
const proofFile = `${setup}.proof.json`;
const proof = JSON.parse(fs.readFileSync(proofFile, 'utf8'));
const bytes = fs.readFileSync(setup), file = path.basename(setup), sha512 = crypto.createHash('sha512').update(bytes).digest('base64');
if (proof.sha512 !== sha512) { console.error('REFUSED: the proof is not of this installer.'); process.exit(2); }
const open = running();
if (open) { console.error(`REFUSED: a SquidBots launcher is running: ${open}`); process.exit(2); }

const PORT = 9342, PORT_AFTER = 9343, FEED = 8096, started = new Date();
const step = (name, value = '') => console.log(new Date().toISOString().slice(11, 19), name, typeof value === 'string' ? value : JSON.stringify(value));
const version = () => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim().replace(/^(\d+\.\d+\.\d+)\.0$/, '$1');
const install = (program, ...more) => { const r = spawnSync(program, more, { stdio: 'inherit' }); if (r.status !== 0) throw new Error(`${path.basename(program)}: exit ${r.status}`); };
const cache = path.join(process.env.LOCALAPPDATA, 'coa-launcher-lite-updater', 'pending');
const cacheAside = `${cache}-aside-${Date.now()}`;

async function run() {
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(feed);
  for (const name of [file, `${file}.blockmap`, 'latest.yml']) fs.copyFileSync(path.join(path.dirname(setup), name), path.join(feed, name));
  if (!fs.readFileSync(path.join(feed, 'latest.yml'), 'utf8').includes(sha512)) throw new Error('latest.yml is not of this installer');
  if (!args.public) await writeSigned(path.join(feed, 'launcher.json'), { schema: 1, version: proof.version, file, sha512, size: bytes.length }, loadPrivateKey(args.key));
  const config = JSON.parse(fs.readFileSync(new URL('../launcher/editions/server/launcher.config.json', import.meta.url), 'utf8'));
  config.launcherUpdateUrl = `http://127.0.0.1:${FEED}/`;
  config.launcherUpdateKey = pub;
  fs.writeFileSync(path.join(work, 'config.json'), JSON.stringify(config, null, 2));
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ language: 'en', startServerOnOpen: false, autoCheckAddons: false, notifications: false, dawnriseAsked: true, installPaths: { server }, instances: [server] }, null, 2));
  await new Promise(resolve => http.createServer((req, res) => {
    const name = path.basename(new URL(req.url, 'http://x').pathname), source = path.join(feed, name);
    if (!name || !fs.existsSync(source)) { res.writeHead(404); return res.end(); }
    const size = fs.statSync(source).size, range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const from = range ? Number(range[1]) : 0, to = range?.[2] ? Number(range[2]) : size - 1;
    res.writeHead(range ? 206 : 200, { 'Content-Length': to - from + 1, 'Accept-Ranges': 'bytes', ...(range ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {}) });
    return req.method === 'HEAD' ? res.end() : fs.createReadStream(source, { start: from, end: to }).pipe(res);
  }).listen(FEED, '127.0.0.1', resolve));

  install(path.resolve(args.from), '/S', `/D=${dir}`);
  const before = version();
  step('installed', before);
  // The shortcut, with the test profile.
  const link = `$s = (New-Object -ComObject WScript.Shell).CreateShortcut('${menuLink}')`;
  execFileSync('powershell', ['-NoProfile', '-Command', `${link}; $s.TargetPath = '${exe}'; $s.Arguments = '--user-data-dir=${profile} --remote-debugging-port=${PORT_AFTER}'; $s.Save()`]);
  const ready = () => { const text = execFileSync('powershell', ['-NoProfile', '-Command', `${link}; $s.TargetPath + '|' + $s.Arguments`], { encoding: 'utf8' }).trim(); return text.toLowerCase().startsWith(`${exe}|`.toLowerCase()) && text.includes(`--user-data-dir=${profile}`); };
  const alone = () => { const all = installLocations(); if (all.length !== 1 || all[0].toLowerCase() !== dir.toLowerCase()) throw new Error(`registered installs: ${JSON.stringify(all)}`); };
  alone();
  install(path.resolve(args.from), '--updated', '/S');
  if (!ready()) throw new Error('an update rewrites the shortcut: the relaunch would open the profile of this PC. Nothing was relaunched.');
  alone();
  step('shortcut', 'kept by an update');

  spawn(exe, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`], { env: { ...process.env, COA_LAUNCHER_PROFILE: profile, ...(args.public ? {} : { COA_LAUNCHER_CONFIG: path.join(work, 'config.json') }) }, detached: true, stdio: 'ignore' }).unref();
  let page = await openPage(PORT);
  if (!page) throw new Error('the published launcher shows no page');
  await sleep(12000);
  let state;
  for (let i = 0; i < 120; i++) { state = await page.ev('App.state.launcherUpdate'); if (['downloaded', 'error', 'unavailable'].includes(state?.phase)) break; await sleep(2000); }
  if (state?.phase !== 'downloaded' || state.version !== proof.version) throw new Error(`not downloaded by itself: ${JSON.stringify(state)}`);
  step('downloaded', state.version);
  await page.closeDialogs();
  if (!ready()) throw new Error('the shortcut changed');
  alone();
  const pressed = new Date();
  const answer = await page.click('[data-action="launcher-install"]');
  step('Restart and update pressed', answer);

  // Any launcher of this folder started from now on must have the test profile; another one is ended at once.
  let after = null;
  for (let i = 0; i < 240 && !after; i++) {
    const main = processesOf(dir, pressed).filter(p => /SquidBots Server\.exe/i.test(p.line) && !/--type=/.test(p.line));
    if (main.some(p => !p.line.includes(profile))) { killOf(dir, pressed); throw new Error(`relaunched without the test profile, ended at once: ${main.map(p => p.line).join(' ; ')}`); }
    after = main[0] || null;
    if (!after) await sleep(500);
  }
  if (!after) throw new Error('the installer did not open the new launcher within 2 minutes');
  step('relaunched', after.line);
  page = await openPage(PORT_AFTER);
  if (!page) throw new Error('the relaunched launcher shows no page (an error box?)');
  await sleep(14000);
  const now = { version: await page.ev('App.state.version'), installed: version(), home: await page.ev('!!App.state.server?.path') };
  if (now.version !== proof.version || now.installed !== proof.version || !now.home) throw new Error(`after the relaunch: ${JSON.stringify(now)}`);
  let ok = 0;
  for (let i = 0; i < 10; i++) {
    await page.closeDialogs();
    await page.ev("App.state.tab !== 'home' && App.go('home')");
    await sleep(900);
    await page.closeDialogs();
    await page.click('#tabs-right [data-tab="server"]');
    if ((await page.ev('App.state.tab')) === 'server') ok++;
  }
  page.close();
  step('clicks after the relaunch', `${ok}/10`);
  if (ok < 9) throw new Error(`clicks after the relaunch: ${ok}/10`);
  proof.relaunch = { from: before, to: now.version, clicks: ok, of: 10, at: new Date().toISOString() };
  fs.writeFileSync(proofFile, JSON.stringify(proof, null, 1));
  step('PROVED', `${before} -> ${now.version}, relaunched by the installer, home screen reached, ${ok} clicks out of 10.`);
}

const guard = setAside();
if (fs.existsSync(cache)) fs.renameSync(cache, cacheAside);
let code = 0;
try { await run(); } catch (error) { code = 2; console.error(`REFUSED: ${error?.message || error}`); }
try { killOf(dir, started); } catch {}
await sleep(2000);
guard.putBack();
try {
  if (fs.existsSync(cache)) fs.renameSync(cache, path.join(work, 'pending'));
  if (fs.existsSync(cacheAside)) fs.renameSync(cacheAside, cache);
} catch (error) { console.error(`the download folder was not put back: ${error.message} (${cacheAside})`); }
console.log(`put back: ${installLocations().length} install(s), ${guard.count} before`);
process.exit(code);
