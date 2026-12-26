'use strict';
// State, small helpers, dialogs and the two top tabs.

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const int = value => (Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0);
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const loc = value => (value && typeof value === 'object' ? value[I18N.lang] || value.en || '' : String(value ?? ''));

// What's new: a red dot on the places a launcher update changed, until the player has opened them once.
// Raise a number when its place changes again in a later launcher.
const NEW_SPOTS = { modules: 1, settings: 1, realms: 1, wizard: 2, damage: 1, progression: 1, livingOffer: 1 };
// Shown even at the first launch, until the player opens it once.
const FIRST_SPOTS = ['damage', 'progression', 'livingOffer'];
const seenSpots = () => {
  try {
    const saved = localStorage.getItem('seenSpots');
    // First launch: everything counts as seen.
    if (saved === null) { const seen = { ...NEW_SPOTS }; FIRST_SPOTS.forEach(id => delete seen[id]); localStorage.setItem('seenSpots', JSON.stringify(seen)); return seen; }
    return JSON.parse(saved || '{}');
  } catch { return {}; }
};
const isNew = id => (NEW_SPOTS[id] || 0) > (seenSpots()[id] || 0);
function markSeen(id) {
  if (!isNew(id)) return;
  try { localStorage.setItem('seenSpots', JSON.stringify({ ...seenSpots(), [id]: NEW_SPOTS[id] })); } catch {}
}
const newDot = () => `<i class="dot" title="${esc(t('common.new', 'New'))}"></i>`;

const App = {
  api: window.launcher,
  state: {
    tab: 'play', config: null, settings: null, client: null, check: null, realm: null,
    addons: null, addonQuery: '', addonsLoading: false,
    server: null, serverCheck: null, botsCheck: null, srvTab: 'settings',
    conf: null, pending: {}, backups: null, upgrade: null, upgradeLog: [], upgradeStep: '', upgradeLastStep: '', upgradeRunning: false,
    oldRepack: null, oldCheck: null, upgradeFolder: '', task: null, launcherUpdate: null,
    updates: { core: null, bots: null },
  },
  actions: {},
  pages: {},
  render() {
    // Whoever asks: never while the mouse is pressed (0.6.4: a load ending between the press and the release replaced the
    // button, and the first click after the launcher opened was lost). A click's own render comes after the release.
    if (Date.now() - pressedAt < 2000) { redrawDue = true; return; }
    if (App.state.tab === 'addons' && !isClassic()) App.state.tab = 'play';
    // Server edition: Home, Realms, Modules on the left of the crest; Verification, Management and Console on its right.
    const serverTabs = [['home', 'home', t('tab.home', 'Home')], ...(App.state.realms?.available ? [['realms', 'globe', t('tab.realms', 'Realms')]] : []), ['modules', 'addons', t('tab.modules', 'Modules')]];
    const rightTabs = [['verify', 'shield', t('tab.verify', 'Verification')], ['server', 'settings', t('tab.settings', 'Settings')], ['console', 'terminal', t('tab.console', 'Console')]];
    // No server installed yet: Home and Settings only, the other tabs have nothing to show.
    if (App.state.config.edition === 'server' && App.state.server && !App.state.server.path) {
      serverTabs.splice(1);
      rightTabs.splice(0, rightTabs.length, ...rightTabs.filter(([id]) => id === 'server'));
    }
    // IA MIND+ (user 01/12): a page of its own, reached from the home tile, Modules and the realm card; no tab.
    if (App.state.config.edition === 'server' && ![...serverTabs, ...rightTabs].some(([id]) => id === App.state.tab) && !(App.state.tab === 'mind' && App.state.server?.path)) App.state.tab = 'home';
    $('#tabs').innerHTML = (App.state.config.edition === 'server' ? serverTabs : [['play', 'play', t('tab.play', 'Play')], ...(isClassic() && App.state.config.game.hasAddons ? [['addons', 'addons', t('addon.title', 'Addons')]] : []), ...(App.state.config.server ? [['server', 'layers', t('tab.server', 'Local server')]] : [])]
      ).map(([id, iconName, label]) => `<button class="tab${App.state.tab === id ? ' active' : ''}" data-tab="${id}">${icon(iconName)}<span>${esc(label)}</span>${(id === 'server' || id === 'home') && hasUpdates() && !(App.state.config.edition === 'server' && id === 'server') ? `<i class="dot" title="${esc(t('updates.dot', 'A new version is available'))}"></i>` : (id === 'modules' && isNew('modules')) || (id === 'realms' && isNew('realms')) ? newDot() : ''}</button>`).join('');
    $('#tabs-right').innerHTML = App.state.config.edition === 'server' ? rightTabs.map(([id, iconName, label]) => `<button class="tab${App.state.tab === id ? ' active' : ''}" data-tab="${id}">${icon(iconName)}<span>${esc(label)}</span>${id === 'server' && (isNew('settings') || isNew('wizard') || isNew('damage') || isNew('progression')) ? newDot() : ''}</button>`).join('') : '';
    const banner = $('#launcher-banner');
    if (banner) banner.innerHTML = App.state.config.edition === 'server' && typeof launcherBanner === 'function' ? launcherBanner() : '';
    const page = App.pages[App.state.tab];
    // An account being typed outlives the redraw of its page.
    const typed = [...document.querySelectorAll('#home-account input, #game-account input')].map(input => [input.id, input.value]);
    const focused = document.activeElement?.closest?.('#home-account, #game-account') ? document.activeElement.id : '';
    $('#view').innerHTML = page.render();
    for (const [id, value] of typed) { const input = document.getElementById(id); if (input && value) input.value = value; }
    if (focused) document.getElementById(focused)?.focus();
    applyBars();
    page.mount?.();
  },
  refresh(tab) { if (!tab || App.state.tab === tab || (tab === 'play' && App.state.tab === 'addons') || (tab === 'server' && App.state.tab === 'home')) App.redraw(); },
  // The mouse is pressed: a window that opens by itself waits too (26/12: it took the release, and the click was lost).
  pressing: () => Date.now() - pressedAt < 2000,
  // A redraw between the press and the release of the mouse would lose the click: it waits for the release.
  // A list being chosen in (a select with the focus: its list may be open) waits too: a redraw closed it and the
  // choice was lost, e.g. the rights of a new account left at Player (Pilote, 05/12). It is drawn once the choice is made.
  redraw() { if (Date.now() - pressedAt < 2000 || choosing()) redrawDue = true; else App.render(); },
  go(tab) { App.state.tab = tab; if (tab === 'dash') App.state.dashFresh = false; if (tab === 'modules') { App.state.modulesFresh = false; markSeen('modules'); } App.render(); if (tab === 'home' && typeof refreshLive === 'function') refreshLive(); },
};
window.App = App;
let pressedAt = 0;
let redrawDue = false;
addEventListener('pointerdown', () => { pressedAt = Date.now(); }, true);
// Choosing: a select took the focus or a key less than 15 s ago (a list left open does not hold the page for ever).
let selectAt = 0;
const choosing = () => document.activeElement?.tagName === 'SELECT' && Date.now() - selectAt < 15000;
// The redraw put off, once nothing holds it any more (the press released, the choice made).
const redrawLater = () => setTimeout(() => { if (!redrawDue || Date.now() - pressedAt < 2000 || choosing()) return; redrawDue = false; App.render(); }, 50);
// « blur » of the window only: every press also takes the focus off something.
for (const name of ['pointerup', 'pointercancel', 'blur']) addEventListener(name, event => { if (name === 'blur' && event.target !== window) return; pressedAt = 0; if (redrawDue) redrawLater(); }, true);
for (const name of ['pointerdown', 'focusin', 'keydown']) addEventListener(name, event => { if (event.target?.tagName === 'SELECT') selectAt = Date.now(); }, true);
for (const name of ['change', 'focusout']) addEventListener(name, event => { if (event.target?.tagName !== 'SELECT') return; selectAt = 0; if (redrawDue) redrawLater(); }, true);

// New core or bots published? Drives the red dots on "Local server" and on its sub-tabs.
const hasUpdates = () => !!(App.state.updates.core || App.state.updates.bots);
async function refreshUpdates() {
  if (!App.state.config?.server) return;
  const before = JSON.stringify(App.state.updates);
  try { App.state.updates = await App.api.peekUpdates(); } catch { return; }
  if (JSON.stringify(App.state.updates) !== before && !$('#dialog').open) App.redraw();
}

// One look: the classic skin with the SquidBots emblem (older settings may still name another one).
// One layout (classic); two colour sets: amber (default) and abyss (deep blue).
function applyTheme(theme) { const root = document.documentElement; root.dataset.theme = 'classic'; if (theme === 'classic') delete root.dataset.palette; else root.dataset.palette = 'abyss'; }
const isClassic = () => true;

let toastTimer;
function toast(message, kind = 'info') {
  const element = $('#toast');
  // An open dialog sits above the page: the message goes inside it so it is seen, not blurred behind.
  const dialogElement = $('#dialog');
  const host = dialogElement?.open ? dialogElement : document.body;
  if (element.parentElement !== host) host.appendChild(element);
  element.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  if (kind !== 'error') {
    element.innerHTML = `${icon(kind === 'success' ? 'check' : 'info')}<span>${esc(message)}</span>`;
    element.hidden = false;
    toastTimer = setTimeout(() => { element.hidden = true; }, 6000);
    return;
  }
  // An error stays until it is closed, and can be copied (user, 24/11: « pas eu le temps de copier coller le msg »). A
  // world that stopped gets the log and, when a crash report was just written, the line where it stopped.
  const world = /world|startup|log|crash/i.test(message);
  const render = crash => {
    const text = crash?.line ? `${message}
${crash.line}` : message;
    element.innerHTML = `${icon('warning')}<div class="toast-body"><span>${esc(message)}</span>${crash?.line ? `<code class="toast-crash">${esc(crash.line)}</code>` : ''}<div class="toast-actions">${world ? `<button class="button ghost small" data-toast="logs">${esc(t('conf.openLogs', 'Open the logs'))}</button>` : ''}${crash ? `<button class="button ghost small" data-toast="crash">${esc(t('toast.openCrash', 'Open the crash report'))}</button>` : ''}<button class="button ghost small" data-toast="copy">${esc(t('common.copy', 'Copy'))}</button></div></div><button class="icon-button toast-close" data-toast="close" title="${esc(t('common.close', 'Close'))}" aria-label="${esc(t('common.close', 'Close'))}">${icon('close')}</button>`;
    element.onclick = event => {
      const what = event.target.closest('[data-toast]')?.dataset.toast;
      if (what === 'close') element.hidden = true;
      else if (what === 'copy') App.api.copyText(text).then(() => { const b = element.querySelector('[data-toast="copy"]'); if (b) b.textContent = t('net.copiedShort', 'Copied'); }).catch(() => {});
      else if (what === 'logs') App.api.openLogs().catch(() => {});
      else if (what === 'crash') App.api.openCrash().catch(() => {});
    };
  };
  render(null);
  element.hidden = false;
  if (world && App.api.lastCrash) App.api.lastCrash().then(crash => { if (crash && !element.hidden) render(crash); }).catch(() => {});
}

async function guard(action, button) {
  if (button) button.disabled = true;
  try { return await action(); }
  catch (error) {
    const message = translateError(error.message);
    const inline = button?.closest?.('#dialog') ? $('#dialog[open] [data-error]') : null;
    if (inline) { inline.hidden = false; inline.innerHTML = `${icon('warning')}<span>${esc(message)}</span>`; }
    else toast(message, 'error');
    return undefined;
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

// A locked dialog (the server update while it runs) is not closed by a click beside it, Escape or its buttons, and no
// other dialog replaces it: only its owner opens it again, and close(true) or lock('') ends it.
const dialog = {
  locked: '',
  open(html, className = '', owner = '') {
    if (dialog.locked && owner !== dialog.locked) return false;
    const element = $('#dialog');
    element.className = `dialog ${className}`;
    $('#dialog-body').innerHTML = html;
    if (!element.open) element.showModal();
    return true;
  },
  close(force = false) { if (dialog.locked && !force) return; const element = $('#dialog'); if (element.open) element.close(); },
  lock(owner) { dialog.locked = owner || ''; $('#dialog').classList.toggle('locked', !!dialog.locked); },
  header(title, subtitle = '') {
    return `<header class="dialog-head"><div><h2>${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div><button class="icon-button" data-action="dialog-close" aria-label="${esc(t('common.close', 'Close'))}">${icon('close')}</button></header><div class="inline-error" data-error hidden></div>`;
  },
};

// A dialog that cannot be closed while a long task runs (recreating the bots); closed by its caller.
function holdDialog(title, body) {
  const element = $('#dialog');
  $('#dialog-body').innerHTML = `<header class="dialog-head"><div><h2>${esc(title)}</h2></div></header><div class="dialog-content"><div class="task-line">${icon('refresh')}<span>${esc(body)}</span></div></div>`;
  const block = event => event.preventDefault();
  element.addEventListener('cancel', block);
  if (!element.open) element.showModal();
  return () => { element.removeEventListener('cancel', block); element.close(); };
}

function confirmDialog({ title, body, confirm, danger = false, cancel = '' }) {
  return new Promise(resolve => {
    if (!dialog.open(`${dialog.header(title)}<div class="dialog-content"><p>${body}</p></div><footer class="dialog-foot"><button class="button ghost" data-choice="no">${esc(cancel || t('common.cancel', 'Cancel'))}</button><button class="button ${danger ? 'danger' : 'primary'}" data-choice="yes">${esc(confirm)}</button></footer>`, 'small')) return resolve(false);
    const element = $('#dialog');
    const done = value => { element.removeEventListener('click', onClick); element.removeEventListener('close', onClose); dialog.close(); resolve(value); };
    const onClick = event => { const choice = event.target.closest('[data-choice]')?.dataset.choice; if (choice) done(choice === 'yes'); };
    const onClose = () => { if (!element.open) done(false); };
    element.addEventListener('click', onClick);
    element.addEventListener('close', onClose, { once: true });
  });
}

// The end of a long or destructive task: a window that stays until the player clicks OK (never only a toast).
// kind 'success' or 'error'; body is HTML already escaped by the caller.
function resultDialog({ title, body, kind = 'success' }) {
  return new Promise(resolve => {
    if (!dialog.open(`${dialog.header(title)}<div class="dialog-content"><div class="result-line ${kind}">${icon(kind === 'error' ? 'warning' : 'check')}<div>${body}</div></div></div><footer class="dialog-foot"><button class="button primary" data-choice="ok">${esc(t('common.ok', 'OK'))}</button></footer>`, 'small')) return resolve(false);
    const element = $('#dialog');
    const done = () => { element.removeEventListener('click', onClick); element.removeEventListener('close', onClose); dialog.close(); resolve(); };
    const onClick = event => { if (event.target.closest('[data-choice="ok"]')) done(); };
    const onClose = () => { if (!element.open) done(); };
    element.addEventListener('click', onClick);
    element.addEventListener('close', onClose, { once: true });
  });
}

// A long destructive task run behind a hold window, ended by a result window: success(result) gives { title, body },
// a failure shows its message in a window of its own.
async function destructiveTask({ holdTitle, holdBody, work, success, errorTitle }) {
  const release = holdDialog(holdTitle, holdBody);
  let result;
  try { result = await work(); }
  catch (error) {
    release();
    await resultDialog({ title: errorTitle, body: `<p>${esc(translateError(error.message))}</p><p class="muted">${esc(t('realms.nothingChangedMaybe', 'Details in logs\\launcher-realms.log of the server folder.'))}</p>`, kind: 'error' });
    return undefined;
  }
  release();
  const shown = success(result);
  await resultDialog({ ...shown, kind: 'success' });
  return result;
}

function emptyState(iconName, title, text, action = '') {
  return `<div class="empty">${icon(iconName)}<strong>${esc(title)}</strong>${text ? `<span>${esc(text)}</span>` : ''}${action}</div>`;
}

function skeleton(lines = 3) { return `<div class="skeleton">${'<span></span>'.repeat(lines)}</div>`; }

function progressBar(progress) {
  let pct = null;
  if (progress?.totalBytes) pct = Math.floor((100 * (progress.bytes || 0)) / progress.totalBytes);
  else if (progress?.total) pct = Math.floor((100 * (progress.completed || 0)) / progress.total);
  return { pct, html: `<div class="progress${pct === null ? ' indeterminate' : ''}"><span data-pct="${pct ?? 30}"></span></div>` };
}

// Inline style attributes are refused by the page's security policy: widths are set from script.
function applyBars(root = document) {
  for (const bar of $$('[data-pct]', root)) bar.style.width = `${Math.min(100, Number(bar.dataset.pct) || 0)}%`;
}

function progressText(progress) {
  if (!progress) return '';
  if (progress.phase === 'downloading' && progress.totalBytes) {
    return t('progress.download', 'Downloading {done} of {total}{speed}', { done: formatBytes(progress.bytes || 0), total: formatBytes(progress.totalBytes), speed: progress.speed ? ` · ${formatBytes(progress.speed)}/s` : '' });
  }
  if (progress.phase === 'applying') return t('progress.applying', 'Installing verified files ({done}/{total}). Keep the launcher open.', { done: formatNumber(progress.completed || 0), total: formatNumber(progress.total || 0) });
  if (progress.phase === 'checking') return progress.total ? t('progress.checking', 'Checking files ({done}/{total})', { done: formatNumber(progress.completed || 0), total: formatNumber(progress.total) }) : t('progress.looking', 'Looking for a release…');
  return translateError(progress.message || '');
}

const BUSY = ['checking', 'downloading', 'applying'];

// Long server jobs (backup, restore) in the player's language.
function taskText(task) {
  const base = task.phase === 'restore' ? t('backup.restoring', 'Restoring the backup…') : t('backup.saving', 'Saving the database…');
  return task.bytes ? `${base} ${formatBytes(task.bytes)}` : base;
}
