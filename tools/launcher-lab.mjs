// What prove-launcher.mjs and prove-relaunch.mjs share: the registrations set aside, the page read over CDP, real clicks.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------- registrations and shortcuts
// The NSIS installer uninstalls the version registered for this user (HKCU Uninstall\{guid}), whatever its folder:
// it closes that launcher and deletes its folder (26/11: the Builder's install was closed by a proof). On a player's
// PC that is the update of their one install; here other installs are someone else's. So the SquidBots entries are
// set aside during the install and put back after it, and so are the shortcuts the installer rewrites.
const reg = (...a) => spawnSync('reg.exe', a, { encoding: 'utf8', windowsHide: true });
const UNINSTALL = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const keysOf = guid => [`${UNINSTALL}\\${guid}`, `HKCU\\Software\\${guid}`];
export const registered = () => {
  const out = reg('query', UNINSTALL, '/s', '/f', 'SquidBots', '/d').stdout || '';
  return [...new Set([...out.matchAll(/^HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\([^\r\n\\]+)\s*$/gm)].map(m => m[1]))];
};
export const installLocations = () => registered().map(guid => (/REG_SZ\s+(.+?)\s*$/m.exec(reg('query', `HKCU\\Software\\${guid}`, '/v', 'InstallLocation').stdout || '') || [])[1] || '');
export const menuLink = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'SquidBots Server.lnk');
export function setAside() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'prove-reg-'));
  const links = [path.join(os.homedir(), 'Desktop', 'SquidBots Server.lnk'), menuLink].map(file => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]);
  const before = registered();
  const saved = [];
  for (const guid of before) for (const key of keysOf(guid)) {
    const file = path.join(folder, `${saved.length}.reg`);
    if (reg('export', key, file, '/y').status === 0) { saved.push(file); reg('delete', key, '/f'); }
  }
  let done = false;
  const putBack = () => {
    if (done) return;
    done = true;
    for (const guid of registered()) for (const key of keysOf(guid)) reg('delete', key, '/f');
    for (const file of saved) reg('import', file);
    for (const [file, bytes] of links) if (bytes) fs.writeFileSync(file, bytes);
  };
  return { count: before.length, putBack };
}

// ---------------------------------------------------------------- processes
const ps = command => execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8', windowsHide: true }).trim();
export const running = () => ps("@(Get-Process | ?{$_.Path -like '*SquidBots Server*.exe'} | %{ $_.Path }) -join ';'");
// Processes whose program is inside this folder and which started after that time, with their command line.
export const processesOf = (dir, since) => [].concat(JSON.parse(ps(`@(Get-CimInstance Win32_Process | ?{$_.ExecutablePath -like '${dir}\\*' -and $_.CreationDate -gt [datetime]'${since.toISOString()}'} | %{ @{ id = $_.ProcessId; line = [string]$_.CommandLine } }) | ConvertTo-Json -Compress`) || '[]') || []).filter(Boolean);
// A checked list of PIDs, never taskkill /T: a reused parent PID takes unrelated programs with it.
export const killOf = (dir, since) => { for (const p of processesOf(dir, since)) spawnSync('taskkill', ['/PID', String(p.id), '/F'], { stdio: 'ignore' }); };

// ---------------------------------------------------------------- the page
export async function openPage(port, seconds = 60) {
  for (let i = 0; i < seconds; i++) {
    const page = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).then(list => list.find(item => item.type === 'page')).catch(() => null);
    if (page) {
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      const open = await new Promise(resolve => { ws.onopen = () => resolve(true); ws.onerror = () => resolve(false); });
      if (open) {
        // A launcher stopped on an error box has a page that never answers.
        const tab = pageOf(ws);
        return await Promise.race([tab.ev('1'), sleep(30000)]) === 1 ? tab : null;
      }
    }
    await sleep(1000);
  }
  return null;
}
function pageOf(ws) {
  let id = 0;
  const waiting = new Map();
  ws.onmessage = message => { const data = JSON.parse(message.data); waiting.get(data.id)?.(data.result); waiting.delete(data.id); };
  // A launcher that quits (Restart and update) answers nothing more: no call may wait for ever.
  ws.onclose = () => { for (const resolve of waiting.values()) resolve(null); waiting.clear(); };
  const send = (method, params = {}) => new Promise(resolve => {
    if (ws.readyState !== WebSocket.OPEN) return resolve(null);
    const n = ++id;
    waiting.set(n, resolve);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const ev = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result?.result?.value;
  };
  const closeDialogs = async () => { for (let i = 0; i < 4; i++) if (await ev("(() => { const d = document.querySelector('#dialog'); if (!d?.open) return false; d.close(); return true; })()")) await sleep(400); else break; };
  // A real click: the mouse moves, presses for 90 ms (a hand takes 60 to 120), releases. `find` is an expression giving the element.
  const clickOn = async (find, hold = 90) => {
    const at = await ev(`(() => { const e = ${find}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const p = { x: r.x + r.width / 2, y: r.y + r.height / 2 }; const top = document.elementFromPoint(p.x, p.y); return top && (e === top || e.contains(top)) ? p : { covered: top?.className || top?.tagName || 'outside' }; })()`);
    if (!at) return 'absent';
    if (at.covered) return `covered by ${at.covered}`;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 });
    await sleep(hold);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1 });
    await sleep(350);
    return 'ok';
  };
  return { send, ev, closeDialogs, clickOn, click: (selector, hold) => clickOn(`document.querySelector(${JSON.stringify(selector)})`, hold), close: () => ws.close() };
}

// ---------------------------------------------------------------- every button, by real clicks
// 1. the tabs; 2. every button of every page: the click must reach its action (the actions are recorded, not run);
// 3. Start, Play, Update, Who can join, Bots' language, whose real action runs, with the calls to the launcher caught.
// `needs` lists the buttons of (3) which must be there. A click lost once is tried again: a periodic redraw of the page
// can fall between the press and the release.
export async function clickEverything(page, needs) {
  const { ev, closeDialogs, click, clickOn } = page;
  const out = { clicks: 0, first: 0, dead: [], buttons: {} };
  const home = async () => { await ev("App.state.tab !== 'home' && App.go('home')"); await sleep(900); await closeDialogs(); };
  const one = async (name, run) => {
    out.clicks++;
    let why;
    for (let attempt = 0; attempt < 2; attempt++) {
      why = await run();
      if (why === true) { if (!attempt) out.first++; return; }
      await sleep(700);
    }
    out.dead.push(`${name}: ${why || 'no effect'}`);
  };
  await closeDialogs();
  out.redraws = await ev("new Promise(r => { let n = 0; const o = new MutationObserver(() => n++); o.observe(document.querySelector('#view'), { childList: true }); setTimeout(() => { o.disconnect(); r(n); }, 5000); })");
  const tabs = await ev("[...document.querySelectorAll('#tabs [data-tab], #tabs-right [data-tab]')].map(b => b.dataset.tab).filter(id => id !== 'home')");
  for (const tab of [...tabs, ...tabs]) await one(`tab ${tab}`, async () => { await home(); const r = await click(`nav [data-tab="${tab}"]`); return (await ev('App.state.tab')) === tab || r; });
  out.buttons.tabs = tabs.length;

  await ev("(() => { window.__actions = App.actions; window.__hit = []; App.actions = new Proxy(window.__actions, { get: (all, name) => name in all ? () => { window.__hit.push(name); } : undefined }); })()");
  for (const tab of ['home', ...tabs]) {
    await home();
    if (tab !== 'home') { await ev(`App.go(${JSON.stringify(tab)})`); await sleep(2500); }
    const list = "[...document.querySelectorAll('#view button[data-action], #view [data-action][role=button]')].filter(b => !b.disabled && b.getClientRects().length && window.__actions[b.dataset.action])";
    const names = await ev(`[...new Set(${list}.map(b => b.dataset.action))]`);
    for (const name of names) await one(`${tab} > ${name}`, async () => {
      await closeDialogs();
      const n = await ev('window.__hit.length');
      const r = await clickOn(`${list}.find(b => b.dataset.action === ${JSON.stringify(name)})`);
      return (await ev(`window.__hit.slice(${n}).includes(${JSON.stringify(name)})`)) || r;
    });
    out.buttons[tab] = names.length;
  }
  await ev('(() => { App.actions = window.__actions; })()');

  await home();
  await ev("(() => { window.__real = App.api; window.__calls = []; App.api = new Proxy({}, { get: (_, name) => /^(start|stop|restart|save|install|gamePlay|updateRun)/.test(String(name)) ? async () => { window.__calls.push(String(name)); return name === 'saveServerSettings' ? { written: [] } : name === 'gamePlay' ? { started: false } : App.state.server; } : window.__real[name] }); })()");
  const dialogOpens = "!!document.querySelector('#dialog')?.open";
  const actions = {
    update: ['#view [data-action="update-open"]', dialogOpens],
    join: ['#view [data-action="network-open"]', dialogOpens],
    language: ['#view .bot-lang .lang-pick:not([disabled])', "!!document.querySelector('#view .lang-menu')"],
    play: ['#view [data-action="game-play"]', "window.__calls.includes('gamePlay')"],
    start: ['#view [data-action="service-start-all"]', "window.__calls.some(name => /^start/.test(name))"],
  };
  for (const name of needs) await one(`home: ${name}`, async () => {
    await home();
    await ev("(() => { window.__calls.length = 0; if (App.state.botLangOpen) { App.state.botLangOpen = ''; App.render(); } })()");
    const r = await click(actions[name][0]);
    for (let i = 0; i < 8; i++) { if (await ev(actions[name][1])) return true; await sleep(300); }
    return r;
  });
  out.buttons.actions = needs.length;
  await closeDialogs();
  await ev('(() => { App.api = window.__real; })()');
  return out;
}
