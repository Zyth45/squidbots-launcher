'use strict';
// "Local server": the repack and its bots on this PC — services, installation and updates,
// backups, moving to a new version, and the bot settings that matter.

const SERVICE_STATE = {
  running: ['on', () => t('server.running', 'Running')],
  starting: ['busy', () => t('server.starting', 'Starting…')],
  stopping: ['busy', () => t('server.stopping', 'Stopping…')],
  stopped: ['off', () => t('server.stopped', 'Stopped')],
  foreign: ['busy', () => t('server.foreign', 'Port used by another program')],
  unknown: ['unknown', () => t('server.unknown', 'Unknown')],
};
const SRV_TABS = [['settings', 'settings', 'srv.tab.settings', 'Server settings'], ['services', 'layers', 'srv.tab.services', 'Services'], ['install', 'download', 'srv.tab.install', 'Installation'], ['backups', 'database', 'srv.tab.backups', 'Backups']];
const UPGRADE_STEPS = [['stop', 'srv.step.stop', 'Stop the server'], ['install', 'srv.step.install', 'Install the new version'], ['prepare', 'srv.step.prepare', 'Create its database'], ['bots', 'srv.step.bots', 'Put the bots back'], ['migrate', 'srv.step.migrate', 'Copy accounts, characters and bots'], ['settings', 'srv.step.settings', 'Carry your settings over'], ['switch', 'srv.step.switch', 'Switch to the new version']];
const pendingKey = (file, key) => `${file}|${key}`;
const worldRunning = info => (info?.services || []).some(service => service.id === 'world' && service.state === 'running');

async function loadServer() {
  try { App.state.server = await App.api.serverInfo(); }
  catch (error) { App.state.server = { error: translateError(error.message) }; }
  App.refresh('server');
  loadServerTab();
}

function loadServerTab(force = false) {
  const s = App.state;
  if (!s.server?.path) return;
  if (s.srvTab === 'settings' && (force || !s.conf)) loadConf();
  if (s.srvTab === 'backups' && (force || !s.backups)) { loadBackups(); App.api.achievementsSize().then(size => { s.achSize = size; if (s.srvTab === 'backups') App.refresh('server'); }).catch(() => {}); }
  if (s.srvTab === 'modules' && (force || !s.modules)) loadModules();
  if (s.srvTab === 'upgrade' && (force || !s.upgrade)) loadUpgrade();
}

// ---------------------------------------------------------------- services
function servicesView(info) {
  const running = info.services.filter(service => service.state === 'running').length;
  const all = running === info.services.length;
  const any = info.services.some(service => !['stopped', 'unknown', 'foreign'].includes(service.state));
  // While something starts or stops, say so: "stopped" only when every service really is.
  const moving = info.services.find(service => service.state === 'starting' || service.state === 'stopping');
  const summary = moving
    ? `<div class="summary busy"><span class="light busy"></span><div><strong>${esc(moving.state === 'starting' ? t('server.startingAll', 'Starting the server…') : t('server.stoppingAll', 'Stopping the server…'))}</strong><small>${esc(info.services.some(service => service.updating) ? t('server.dbUpdating', 'First start: the database is being updated, this can take several minutes. Keep the launcher open.') : t('server.keepOpen', 'Keep the launcher open until it is done.'))}</small></div></div>`
    : `<div class="summary ${all ? 'on' : running ? 'partial' : 'off'}"><span class="light ${all ? 'on' : running ? 'busy' : 'off'}"></span><div><strong>${esc(all ? t('server.allGood', 'Everything is running') : running ? t('server.partial', '{n} of {total} services running', { n: running, total: info.services.length }) : t('server.allStopped', 'The server is stopped'))}</strong><small>${esc(all ? t('server.allGoodHint', 'Set the server address to 127.0.0.1 and play.') : t('server.startHint', 'Start the services in order: database, login, world.'))}</small></div></div>`;
  const list = info.services.map(service => {
    const [kind, label] = SERVICE_STATE[service.state] || SERVICE_STATE.unknown;
    return `<div class="service"><span class="light ${kind}"></span><div class="service-text"><strong>${esc(service.name)}${service.variant ? ` <span class="pill info">${icon('bot')}${esc(service.variant)}</span>` : ''}</strong><small>${esc(label())} · ${esc(t('server.port', 'port {port}', { port: service.port }))}${service.other ? ` · ${esc(service.other)}` : ''}</small></div>
      <button class="button ghost small" data-action="service-log" data-id="${esc(service.id)}">${esc(t('server.log', 'Log'))}</button>
      ${service.state === 'running' ? `<button class="button ghost small" data-action="service-stop" data-id="${esc(service.id)}">${esc(t('server.stop', 'Stop'))}</button>` : `<button class="button ghost small" data-action="service-start" data-id="${esc(service.id)}" ${info.installed && service.state === 'stopped' ? '' : 'disabled'}>${esc(t('server.start', 'Start'))}</button>`}</div>`;
  }).join('');
  const restart = `<label class="check page-option"><input type="checkbox" data-setting="restartWorldOnCrash" data-page-setting="1" ${App.state.settings.restartWorldOnCrash ? 'checked' : ''}><span>${esc(t('settings.restartOnCrash', 'Start the world again after a crash (3 times an hour at most)'))}</span></label>`;
  // A machine with several NUMA nodes (two-socket servers): the world and MySQL kept on one node, chosen here or by
  // the launcher (most free memory). Not shown on a one-node machine.
  if (App.state.numaNodes === undefined) { App.state.numaNodes = null; App.api.numaNodes().then(nodes => { App.state.numaNodes = nodes || []; if (nodes?.length > 1) App.refresh(App.state.tab); }).catch(() => { App.state.numaNodes = []; }); }
  const nodes = App.state.numaNodes || [];
  const numa = nodes.length > 1 ? `<label class="field page-option"><span>${esc(t('settings.numaNode', 'Processor node (NUMA) of the world and MySQL'))}</span><select data-setting="numaNode" data-page-setting="1" data-numeric="1"><option value="auto" ${App.state.settings.numaNode === 'auto' ? 'selected' : ''}>${esc(t('settings.numaAuto', 'Automatic (the node with the most free memory)'))}</option>${nodes.map(node => `<option value="${node.node}" ${App.state.settings.numaNode === node.node ? 'selected' : ''}>${esc(t('settings.numaNodeN', 'Node {n} ({free} free)', { n: node.node, free: formatBytes(node.free) }))}</option>`).join('')}</select><small class="muted">${esc(t('settings.numaHint', 'Applied at the next start of the world.'))}</small></label>` : '';
  return `${restart}${numa}<div class="grid-2">
    <section class="panel" id="srv-services"><header><h2>${icon('layers')}${esc(t('server.services', 'Services'))}</h2><div class="button-row"><button class="button primary small" data-action="service-start-all" ${info.installed ? '' : 'disabled'}>${icon('play')}${esc(t('server.startAll', 'Start all'))}</button><button class="button ghost small" data-action="service-stop-all" ${any ? '' : 'disabled'}>${icon('pause')}${esc(t('server.stopAll', 'Stop all'))}</button></div></header>
      ${summary}<div class="service-list">${list}</div>${consoleAccountView()}${portsView()}</section>
    <section class="panel"><header><h2>${icon('user')}${esc(t('server.account', 'Game account'))}</h2></header>
      <p class="muted">${esc(t('server.accountHint', 'Create the account you log in with on your own server. The worldserver must be running.'))}</p>
      <form id="game-account" class="form-grid"><input id="ga-name" maxlength="17" placeholder="${esc(t('server.accountName', 'Account name'))}" autocomplete="off"><input id="ga-password" type="password" maxlength="16" placeholder="${esc(t('server.password', 'Password'))}" autocomplete="new-password">${accountRights()}<button class="button primary small" type="submit" ${worldRunning(info) ? '' : 'disabled'}>${esc(t('server.create', 'Create'))}</button><button class="button ghost small" type="button" data-action="account-password" title="${esc(t('server.passwordHint', 'Give this existing account the password typed here'))}" ${worldRunning(info) ? '' : 'disabled'}>${esc(t('server.newPassword', 'New password'))}</button><button class="button ghost small" type="button" data-action="accounts-open" ${worldRunning(info) ? '' : 'disabled'}>${esc(t('accounts.open', 'Rights of the accounts'))}</button></form>
      ${info.bots?.installed && info.canPurgeBots ? `<div class="line-action">${icon('bot')}<span>${esc(t('server.purgeHint', 'Bots acting strangely after an update? Recreate them: your own characters stay.'))}</span><button class="button ghost small" data-action="purge-bots" ${worldRunning(info) || App.state.realmBusy || App.state.stoppingAll || App.state.startingAll ? 'disabled' : ''}>${esc(t('server.purge', 'Recreate the bots'))}</button>${worldRunning(info) ? `<small class="muted purge-stop">${esc(t('server.purgeStop', 'Stop the server first.'))}</small>` : ''}</div>` : ''}
    </section></div>`;
}

// ---------------------------------------------------------------- installation
// The repack comes from Jealous: the player downloads the zip, the launcher checks it and unpacks it.
// Who holds the ports of the server and of its realms, read on demand. A program of another folder can be ended,
// after a confirmation that names it; a program of this server is stopped with its own Stop button.
// The world console account of Settings\repack.json (raUsername / raPassword), used by the launcher, the dashboard and the
// update: shown only when the server refuses it. Its password is never shown.
function consoleAccountView() {
  const account = App.state.consoleAccount;
  if (!account || account.state === 'ok') return '';
  const text = account.state === 'absent'
    ? t('server.console.absent', 'The world console account {name} does not exist: the launcher, the dashboard and the updates cannot use the console. Write an existing administrator account in raUsername and raPassword of Settings\\repack.json, or give the console an account of its own.', { name: account.name })
    : t('server.console.changed', 'The password of {name} was changed: the launcher, the dashboard and the updates can no longer use the world console. Write the new password in raPassword of Settings\\repack.json, or give the console an account of its own.', { name: account.name });
  return `<div class="line-action">${icon('warning')}<span>${esc(text)}</span><button class="button ghost small" data-action="console-own">${esc(t('server.console.own', 'Give the console its own account'))}</button></div>`;
}
App.api.onConsoleState?.(account => { App.state.consoleAccount = account; App.refresh?.('server'); });
App.api.consoleAccount?.().then(account => { if (account) { App.state.consoleAccount = account; App.refresh?.('server'); } }).catch(() => {});

function portsView() {
  const scan = App.state.portScan;
  const head = `<div class="line-action">${icon('shield')}<span><strong>${esc(t('server.ports.title', 'Ports in use'))}</strong><br><small class="muted">${esc(t('server.ports.hint', 'See which program holds the ports of this server and its realms.'))}</small></span><button class="button ghost small" data-action="ports-scan">${icon('search')}${esc(scan ? t('server.ports.again', 'Check again') : t('server.ports.check', 'Check the ports'))}</button></div>`;
  if (!scan) return head;
  if (scan.error) return `${head}<p class="status-line warn">${icon('warning')}${esc(scan.error)}</p>`;
  const rows = (scan.ports || []).map(row => {
    const state = !row.busy ? 'free' : row.inside ? 'inside' : 'other';
    const note = state === 'free' ? t('server.ports.free', 'Free')
      : state === 'inside' ? t('server.ports.inside', 'A program of this server')
        : `${row.file ? String(row.file).replace(/^.*[\\/]/, '') : t('server.ports.unknown', 'A program the launcher cannot read')} · ${t('server.ports.pid', 'process {pid}', { pid: row.pid })}`;
    const end = state === 'other' ? `<button class="button ghost small" data-action="port-kill" data-port="${row.port}" data-pid="${row.pid}">${esc(t('server.ports.end', 'End it'))}</button>` : '';
    return `<div class="service"><span class="light ${state === 'free' ? 'off' : state === 'inside' ? 'on' : 'busy'}"></span><div class="service-text"><strong>${esc(row.label)}</strong><small>${esc(t('server.port', 'port {port}', { port: row.port }))} · ${esc(note)}</small></div>${end}</div>`;
  }).join('');
  const clear = (scan.ports || []).some(row => row.busy && !row.inside) ? '' : `<p class="muted small">${esc(t('server.ports.clear', 'No other program holds these ports.'))}</p>`;
  return `${head}${clear}<div class="service-list">${rows}</div>`;
}

function importView(info) {
  const server = App.state.config.server || {};
  const p = App.state.importProgress;
  const pct = p?.total ? Math.floor((100 * p.done) / p.total) : null;
  const working = p ? `<div class="hero-progress"><div class="progress${pct === null ? ' indeterminate' : ''}"><span data-pct="${pct ?? 30}"></span></div><span>${pct === null ? '' : `${pct}%`}</span></div><p class="muted small">${esc(p.phase === 'hash' ? t('import.hashing', 'Checking the zip…') : t('import.unpacking', 'Unpacking the repack… ({done}/{total} files)', { done: formatNumber(p.done), total: formatNumber(p.total) }))}</p>` : '';
  // Since 2.8 the server comes without game data: the launcher downloads it, then prepares it from the player's game.
  const offer = App.state.feed?.repack;
  if (!info.installed) return installTail(info, directInstallCard(working, p));
  const source = loc(server.repackSource) || t('import.sourceDefault', 'the latest release of the CoA repack by Jealous (Proton link on Discord, #js-3067-server)');
  const repack = `<section class="panel" id="srv-repack"><header><h2>${icon('download')}${esc(t('server.repack', 'Server (repack)'))}</h2>${info.details?.release ? `<code>${esc(info.details.release)}</code>` : ''}</header>
    <p class="muted">${esc(info.installed ? (App.state.config.hasUpdates ? t('update.installedHint', 'Updates of the core, the bots and the addon come from the launcher in one click, with a backup: the card on the home page tells when one is out.') : t('import.installedHint', 'To move to a newer repack, import its zip: it goes into a new folder and this one stays as it is.')) : t('import.hint', 'Download {source}, then show the zip here: the launcher checks it, unpacks it and installs the bots.', { source }))}</p>
    <div class="folder-line">${icon('folder')}<span>${esc(info.path || t('server.noFolder', 'No folder chosen yet'))}</span><button class="button ghost small" data-action="server-choose">${esc(info.path ? t('common.change', 'Change') : t('server.chooseFolder', 'Choose a folder'))}</button>${info.path ? `<button class="icon-button" data-action="server-folder" title="${esc(t('play.openFolder', 'Open the folder'))}">${icon('external')}</button>` : ''}</div>
    ${working || `${!info.installed && info.bots ? `<label class="check with-bots"><input type="checkbox" id="with-bots" ${App.state.withBots === false ? '' : 'checked'}><span>${esc(t('server.withBots', 'Also install {name} (recommended)', { name: info.bots.name }))}</span></label>` : ''}
    <div class="button-row">${info.installed && App.state.config.hasUpdates ? `<button class="button primary" data-action="update-check">${icon('refresh')}${esc(t('update.check', 'Check for an update'))}</button>` : ''}${info.installed ? `<button class="button ghost" data-action="server-repair">${icon('shield')}${esc(t('play.repair', 'Scan and repair'))}</button>` : ''}</div>`}
  </section>`;
  return installTail(info, repack);
}

function directInstallCard(working, p) {
  const gameOk = !!App.state.client?.path;
  const downloading = p?.phase === 'download' ? `<p class="muted small">${esc(t('install.downloading', 'Downloading the server… {done} / {total}', { done: formatBytes(p.done), total: formatBytes(p.total) }))}</p><button class="button ghost small" data-action="install-cancel">${icon('pause')}${esc(t('play.pause', 'Pause'))}</button>` : '';
  return `<section class="panel" id="srv-repack"><header><h2>${icon('download')}${esc(t('install.title', 'Install the server'))}</h2></header>
    <p class="muted">${esc(t('install.serverTab', 'The launcher downloads the server (about 150 MB, without any game data) into an empty folder you choose, then takes the game data from your own Conquest of Azeroth client (about 30 minutes) and installs the bots.'))}</p>
    ${working ? (downloading || working) : `${gameOk ? '' : `<p class="status-line warn">${icon('warning')}${esc(t('setup.gameFirst', 'Choose your game folder first.'))}</p>`}<div class="button-row">${gameOk ? `<button class="button primary" data-action="install-server">${icon('download')}${esc(t('install.title', 'Install the server'))}</button>` : `<button class="button primary" data-action="client-locate">${icon('folder')}${esc(t('setup.pickGame', 'Choose the game folder'))}</button>`}<button class="button ghost" data-action="server-choose">${icon('folder')}${esc(t('home.haveServer', 'I already have a server folder'))}</button></div>`}
  </section>`;
}

function installTail(info, repack) {
  const b = info.bots;
  const botsProgress = App.state.botsProgress || {};
  const botsBusy = BUSY.includes(botsProgress.phase) || b?.installing;
  const botsCheck = App.state.botsCheck;
  const bots = b ? `<section class="panel" id="srv-bots"><header><h2>${icon('bot')}${esc(b.name)}</h2>${b.installed ? `<code>${esc(b.version || '?')}</code>` : ''}</header>
    <p class="muted">${esc(loc(b.description))}</p>
    <div class="state-line">${b.installed ? `<span class="pill ok">${icon('check')}${esc(t('bots.installed', 'Installed'))}</span>${b.builtFor ? `<span class="pill">${esc(t('bots.builtFor', 'for {release}', { release: b.builtFor }))}</span>` : ''}` : `<span class="pill">${esc(t('bots.notInstalled', 'Not installed'))}</span>`}${botsCheck?.needsUpdate && !App.state.config.hasUpdates ? `<span class="pill warn">${esc(t('bots.update', 'Update {version}: {size}', { version: botsCheck.version, size: formatBytes(botsCheck.bytes) }))}</span>` : ''}</div>
    ${App.state.botsError && !b.installed && !botsBusy ? `<div class="conf-warn">${icon('warning')}<span>${esc(t('bots.failed', 'The bots were not installed: {reason}', { reason: App.state.botsError }))}</span></div>` : ''}
    ${botsBusy ? `<p class="muted small">${esc(BUSY.includes(botsProgress.phase) ? progressText(botsProgress) : t('bots.installing', 'The bot installer is preparing the database…'))}</p>` : ''}
    ${b.installed && App.state.config.hasUpdates ? `<p class="muted small">${icon('info')}${esc(t('bots.withUpdates', 'The bots are updated with the server (core, bots and addon in one update).'))}</p>` : `<div class="button-row"><button class="button ${b.installed && !botsCheck?.needsUpdate ? 'ghost' : 'primary'}" data-action="bots-install" ${info.installed && !botsBusy ? '' : 'disabled'}>${icon('download')}${esc(b.installed ? t('bots.reinstall', 'Update / repair the bots') : t('bots.install', 'Install the bots'))}</button>${b.installed ? `<button class="button ghost" data-action="bots-check" ${botsBusy ? 'disabled' : ''}>${icon('refresh')}${esc(t('play.check', 'Check for updates'))}</button>` : ''}</div>`}
    ${!info.installed ? `<p class="muted small">${icon('info')}${esc(t('bots.needsServer', 'Install the server first: the bots go on top of it.'))}</p>` : ''}
    ${App.state.upgradeLog.length && !App.state.upgradeRunning && App.state.srvTab === 'install' ? `<pre class="log" id="job-log">${esc(App.state.upgradeLog.join('\n'))}</pre>` : ''}
  </section>` : '';
  return `<div class="grid-2">${repack}${bots}</div>${info.installed ? `<div class="grid-2 bring-players">${bringPlayersView()}</div>` : ''}`;
}

function installView(info) {
  const progress = info.progress || {};
  const busy = BUSY.includes(progress.phase);
  const check = App.state.serverCheck;
  const bar = busy ? progressBar(progress) : null;
  if (!info.updatesEnabled) return importView(info);
  const repack = `<section class="panel" id="srv-repack"><header><h2>${icon('download')}${esc(t('server.repack', 'Server (repack)'))}</h2>${info.version ? `<code>${esc(info.version)}</code>` : ''}</header>
    <p class="muted">${esc(t('server.repackHint', 'The server files come from a signed release, like the game. Your database and your settings are never overwritten by an update.'))}</p>
    <div class="folder-line">${icon('folder')}<span>${esc(info.path || t('server.noFolder', 'No folder chosen yet'))}</span><button class="button ghost small" data-action="server-choose">${esc(info.path ? t('common.change', 'Change') : t('server.chooseFolder', 'Choose a folder'))}</button>${info.path ? `<button class="icon-button" data-action="server-folder" title="${esc(t('play.openFolder', 'Open the folder'))}">${icon('external')}</button>` : ''}</div>
    ${busy ? `<div class="hero-progress">${bar.html}<span>${bar.pct === null ? '' : `${bar.pct}%`}</span></div><p class="muted small">${esc(progressText(progress))}</p><button class="button ghost small" data-action="server-pause">${icon('pause')}${esc(t('play.pause', 'Pause'))}</button>`
      : `${!info.installed && info.bots ? `<label class="check with-bots"><input type="checkbox" id="with-bots" ${App.state.withBots === false ? '' : 'checked'}><span>${esc(t('server.withBots', 'Also install {name} (recommended)', { name: info.bots.name }))}</span></label>` : ''}<div class="state-line">${check ? (check.needsUpdate ? `<span class="pill warn">${esc(t('server.updateAvailable', 'Update {version}: {files} files, {size}', { version: check.version, files: formatNumber(check.files), size: formatBytes(check.bytes) }))}</span>` : check.ahead ? `<span class="pill info">${esc(t('server.ahead', 'Test release {version} kept (newer than stable)', { version: check.ahead }))}</span>` : `<span class="pill ok">${icon('check')}${esc(t('server.upToDate', 'Up to date'))}</span>`) : ''}${progress.phase === 'error' ? `<span class="pill bad">${esc(translateError(progress.message || ''))}</span>` : ''}</div>
      <div class="button-row"><button class="button ${!info.installed || check?.needsUpdate ? 'primary' : 'ghost'}" data-action="server-update" ${info.updatesEnabled && info.path ? '' : 'disabled'}>${icon('download')}${esc(info.installed ? t('server.update', 'Update') : t('server.install', 'Install the server'))}</button><button class="button ghost" data-action="server-check" ${info.updatesEnabled && info.installed ? '' : 'disabled'}>${icon('refresh')}${esc(t('play.check', 'Check for updates'))}</button><button class="button ghost" data-action="server-repair" ${info.installed ? '' : 'disabled'}>${icon('shield')}${esc(t('play.repair', 'Scan and repair'))}</button></div>`}
  </section>`;

  return installTail(info, repack);
}

// ---------------------------------------------------------------- backups
async function loadBackups() {
  App.api.updateUndoInfo().then(info => { App.state.undoInfo = info; App.refresh('server'); }).catch(() => {});
  App.api.updatePlaySaved().then(list => { App.state.playSaved = list; App.refresh('server'); }).catch(() => { App.state.playSaved = []; });
  try { App.state.backups = await App.api.backups(); }
  catch (error) { App.state.backups = { error: translateError(error.message) }; }
  App.refresh('server');
}

function backupsView() {
  const backups = App.state.backups;
  if (!backups) return skeleton(4);
  if (backups.error) return emptyState('warning', t('backup.error', 'Backups are unavailable'), backups.error);
  const task = App.state.task && ['backup', 'restore'].includes(App.state.task.phase) ? `<div class="task-line">${icon('refresh')}<span>${esc(taskText(App.state.task))}</span></div>` : '';
  // The last CoA Bots update can be undone from here too (not only after an error).
  const undo = App.state.undoInfo?.available ? `<section class="panel undo-panel"><header><h2>${icon('refresh')}${esc(t('update.undoLastTitle', 'Undo the last update'))}</h2><button class="button ghost small" data-action="update-undo">${icon('refresh')}${esc(t('update.undo', 'Undo the update'))}</button></header><p class="muted">${esc(t('update.undoLastText', 'Puts the server back exactly as it was before the CoA Bots {version} update of {at} (database and files). What was played since is kept aside in its backup.', { version: App.state.undoInfo.version, at: App.state.undoInfo.at }))}</p></section>` : '';
  // What was played after an undone update, kept aside by the undo: the player alone deletes it (3.2.1).
  const saved = App.state.playSaved || [];
  const play = saved.length ? `<section class="panel play-saved"><header><h2>${icon('folder')}${esc(t('playSaved.title', 'Play kept after an undone update'))}</h2></header><p class="muted">${esc(t('playSaved.text', 'When an update is undone, what was played after it (characters, bots, the database) is kept here. The launcher never deletes it: delete one only if you will not need it again.'))}</p><div class="backup-list">${saved.map(item => `<div class="backup"><div><strong>${esc(t('playSaved.item', 'Played on version {version}, set aside on {date}', { version: item.version, date: formatDate(item.at, true) }))}</strong><small>${esc(item.backup)} · ${esc(formatBytes(item.bytes))}</small></div><button class="button ghost small" data-action="play-remove" data-backup="${esc(item.backup)}" data-name="${esc(item.name)}" data-size="${esc(formatBytes(item.bytes))}">${icon('trash')}${esc(t('common.remove', 'Remove'))}</button></div>`).join('')}</div></section>` : '';
  return `${undo}${play}<section class="panel"><header><h2>${icon('database')}${esc(t('backup.title', 'Database backups'))}</h2><div class="button-row"><button class="button ghost small" data-action="backup-folder">${icon('folder')}${esc(t('backup.folder', 'Folder'))}</button><button class="button primary small" data-action="backup-create">${icon('download')}${esc(t('backup.now', 'Back up now'))}</button></div></header>
    <p class="muted">${esc(t('backup.hint', 'Accounts, characters and bots, compressed, in the Backups folder of the server. One is also made before every restore and every new version.'))}</p>
    <label class="check"><input type="checkbox" id="backup-world"><span>${esc(t('backup.world', 'Also the world database (large, only if you changed it)'))}</span></label>
    <div class="lighten"><div><strong>${esc(t('ach.title', 'Lighter database: achievements of the bots'))}</strong><small>${esc(App.state.achSize ? t('ach.size', 'Now {mb} MB in the achievement progress table.', { mb: App.state.achSize.reduce((sum, item) => sum + item.mb, 0) }) : t('ach.hint', 'Older versions of the bots wrote millions of achievement rows nobody reads. The rows of the random bots are deleted (a backup first); yours stay.'))}</small></div><button class="button ghost small" data-action="ach-clean">${icon('trash')}${esc(t('ach.button', 'Clean'))}</button></div>
    <label class="check"><input type="checkbox" data-setting="dailyBackup" data-page-setting="1" ${App.state.settings.dailyBackup ? 'checked' : ''}><span>${esc(t('settings.dailyBackup', 'One automatic backup a day while the server runs (the last 7 kept)'))}</span></label>
    ${task}
    ${backups.length ? `<div class="backup-list">${backups.map(item => `<div class="backup"><div><strong>${esc(formatDate(item.createdAt, true))}</strong><small>${esc(item.databases.map(name => name.replace('acore_', '')).join(', '))} · ${esc(formatBytes(item.size))}${item.reason === 'automatic' ? ` · ${esc(t('backup.auto', 'automatic'))}` : ''}${item.label ? ` · ${esc(item.label)}` : ''}</small></div><button class="button ghost small" data-action="backup-restore" data-name="${esc(item.name)}">${esc(t('common.restore', 'Restore'))}</button><button class="icon-button" data-action="backup-remove" data-name="${esc(item.name)}" title="${esc(t('common.remove', 'Remove'))}">${icon('close')}</button></div>`).join('')}</div>` : emptyState('database', t('backup.none', 'No backup yet'), t('backup.noneHint', 'Make one before changing anything important.'))}
  </section>`;
}

// ---------------------------------------------------------------- new version
async function loadUpgrade() {
  try {
    const [prepared, state] = await Promise.all([App.api.prepareUpgrade(), App.api.upgradeState()]);
    App.state.upgrade = prepared;
    App.state.upgradeRunning = state.running;
    if (state.log?.length) App.state.upgradeLog = state.log;
    if (!App.state.upgradeFolder) App.state.upgradeFolder = prepared.suggested;
  } catch (error) { App.state.upgrade = { error: translateError(error.message) }; }
  App.refresh('server');
}

function stepper() {
  const s = App.state;
  const done = s.upgradeStep === 'done';
  const failed = s.upgradeStep === 'failed';
  const steps = UPGRADE_STEPS.filter(([id]) => id !== 'bots' || s.server?.bots);
  const index = steps.findIndex(([id]) => id === (failed ? s.upgradeLastStep : s.upgradeStep));
  return `<ol class="stepper"${done || failed ? ` data-end="${done ? 'done' : 'failed'}"` : ''}>${steps.map(([, key, fallback], i) => `<li class="${done || i < index ? 'done' : i === index ? (failed ? 'failed' : 'active') : ''}"><i>${done || i < index ? icon('check') : i + 1}</i><span>${esc(t(key, fallback))}</span></li>`).join('')}</ol>`;
}

function upgradeView() {
  const s = App.state;
  const data = s.upgrade;
  if (!data) return skeleton(6);
  if (data.error) return emptyState('warning', t('upgrade.error', 'This panel is unavailable'), data.error);
  const release = data.release;
  const same = release?.version && data.current?.installed === release.version;
  const running = s.upgradeRunning;
  const wizard = `<section class="panel"><header><h2>${icon('refresh')}${esc(t('upgrade.title', 'Move to a new version'))}</h2></header>
    ${release?.error ? `<span class="pill bad">${esc(release.error)}</span>` : release?.version ? `<div class="state-line"><span class="pill ${same ? 'ok' : 'warn'}">${esc(same ? t('upgrade.latest', 'Latest version: {version}', { version: release.version }) : t('upgrade.new', 'New version {version} · {size}', { version: release.version, size: formatBytes(release.bytes) }))}</span>${data.botsRelease?.version ? `<span class="pill">${icon('bot')}${esc(data.botsRelease.version)}</span>` : ''}</div>` : `<p class="muted">${esc(t('upgrade.noRelease', 'No server release is published.'))}</p>`}
    <p class="muted">${esc(t('upgrade.how', 'The new version is installed in a folder of its own with a fresh database. The bots are put back, then your accounts, characters and bots are copied into it and your settings carried over. The current folder is not touched: it stays your way back.'))}</p>
    <div class="field"><span>${esc(t('upgrade.folder', 'Folder for the new version'))}</span><div class="field-inline"><input id="upgrade-folder" value="${esc(s.upgradeFolder || '')}" spellcheck="false"><button class="button ghost small" data-action="upgrade-pick">${icon('folder')}${esc(t('common.change', 'Change'))}</button></div></div>
    <label class="check"><input type="checkbox" id="upgrade-migrate" checked><span>${esc(t('upgrade.migrate', 'Copy accounts and characters'))}</span></label>
    ${s.server?.bots ? `<label class="check"><input type="checkbox" id="upgrade-bots" checked><span>${esc(t('upgrade.bots', 'Put the bots back and copy their data'))}</span></label>` : ''}
    <div class="button-row"><button class="button primary" data-action="upgrade-run" ${running || !release?.version || same ? 'disabled' : ''}>${icon('play')}${esc(t('upgrade.start', 'Start'))}</button>${running ? `<button class="button ghost" data-action="upgrade-cancel">${esc(t('common.cancel', 'Cancel'))}</button>` : ''}</div>
    ${s.upgradeStep && !['idle', 'check', 'migrate-only'].includes(s.upgradeStep) ? stepper() : ''}
    ${data.previous ? `<div class="line-action">${icon('refresh')}<span>${esc(t('upgrade.previous', 'Previous version kept in {path}', { path: data.previous.path }))}</span><button class="button ghost small" data-action="upgrade-revert" ${running ? 'disabled' : ''}>${esc(t('upgrade.revert', 'Go back to it'))}</button></div>` : ''}
  </section>`;
  const log = s.upgradeLog.length ? `<section class="panel"><header><h2>${icon('book')}${esc(t('upgrade.log', 'Journal'))}</h2>${running ? `<span class="pill warn">${esc(t('upgrade.running', 'in progress…'))}</span>` : ''}</header><pre class="log" id="upgrade-log">${esc(s.upgradeLog.join('\n'))}</pre></section>` : '';
  return `<div class="grid-2"><div class="stack">${wizard}${log}</div><div class="stack">${bringPlayersView()}</div></div>`;
}

// Bring the accounts, characters and bots of another repack into this server (in the Installation tab).
function bringPlayersView() {
  const s = App.state;
  const running = s.upgradeRunning;
  const old = s.oldRepack;
  const check = s.oldCheck;
  return `<section class="panel"><header><h2>${icon('user')}${esc(t('import.title', 'Bring players over from another repack'))}</h2></header>
    <p class="muted">${esc(t('bring.hint', 'A repack installed by hand? Copy its accounts, characters and bots into this server. The other folder is only read.'))}</p>
    <div class="button-row"><button class="button ghost" data-action="import-pick" ${running ? 'disabled' : ''}>${icon('folder')}${esc(old ? t('common.change', 'Change') : t('import.choose', 'Choose the old repack'))}</button></div>
    ${old ? `<p class="folder-line">${icon('folder')}<span>${esc(old.path)}</span>${old.repack ? `<code>${esc(old.release || '?')}</code>` : `<span class="pill bad">${esc(t('import.notRepack', 'Not a repack folder'))}</span>`}</p>
      ${check ? `<div class="facts-box">${check.old ? `<span>${esc(t('import.old', 'Old: {accounts} accounts, {characters} characters', check.old))}</span>` : ''}${check.new ? `<span>${esc(t('import.here', 'Here: {accounts} accounts, {characters} characters', check.new))}</span>` : ''}${check.clashes ? `<span class="pill bad">${esc(t('import.clashes', 'Some accounts exist in both: see the log.'))}</span>` : ''}</div>` : ''}
      <div class="button-row"><button class="button ghost" data-action="import-check" ${old.repack && !running ? '' : 'disabled'}>${icon('search')}${esc(t('import.check', 'Check (changes nothing)'))}</button><button class="button primary" data-action="import-run" ${old.repack && check && !check.clashes && !running ? '' : 'disabled'}>${esc(t('import.run', 'Copy into this server'))}</button></div>` : ''}
  </section>`;
}

function appendLog(line) {
  const s = App.state;
  s.upgradeLog.push(line);
  if (s.upgradeLog.length > 400) s.upgradeLog.shift();
  const pre = $('#upgrade-log') || $('#job-log');
  if (pre) { pre.textContent = s.upgradeLog.join('\n'); pre.scrollTop = pre.scrollHeight; }
}

// ---------------------------------------------------------------- bot settings
async function loadConf() {
  App.state.confIndex = null;
  App.state.realmQuick = {}; // the realm cards read their values again too (a save, a reset or an import changed them)
  if (!App.state.realms && typeof loadRealms === 'function') loadRealms();
  try { App.state.conf = await App.api.serverSettings(confRealm()); }
  catch (error) { App.state.conf = { error: translateError(error.message) }; }
  App.refresh('server');
}

// The realm the settings page works on: '' is Conquest of Azeroth (the files of the repack).
const confRealm = () => (App.state.confRealm && App.state.confRealm !== 'coa' ? App.state.confRealm : '');

function confValue(setting) {
  const pending = App.state.pending[pendingKey(setting.file, setting.key)];
  return pending !== undefined ? pending.value : setting.value;
}

// Solo self-found: the module turns the level brackets and the random levels off, the bots only level up by playing.
function selfFoundOn() {
  const setting = App.state.conf?.settings.find(item => item.key === 'AiPlayerbot.CoaSelfFound');
  return !!setting && String(confValue(setting)).trim() === '1';
}

// A setting without effect while another holds one of its values (offWhen in the catalog): shown greyed.
function settingOff(setting) {
  const rule = setting.offWhen;
  if (!rule) return false;
  const other = App.state.conf?.settings.find(item => item.key === rule.key);
  // A master not shown in these settings (overview's masters, for example IA MIND+ set on Modules).
  const value = other ? confValue(other) : App.state.conf?.masters?.[rule.key];
  return value !== undefined && rule.values.includes(String(value).trim());
}

// An override's condition: a value, a list of values, or { "min": n } for a number at least n.
function ruleHolds(rule) {
  const conf = App.state.conf;
  return Object.entries(rule.if).every(([name, wanted]) => {
    const setting = conf.settings.find(item => item.key === name);
    if (!setting) return false;
    const value = String(confValue(setting)).trim();
    if (Array.isArray(wanted)) return wanted.map(String).includes(value);
    if (wanted && typeof wanted === 'object') return value !== '' && Number.isFinite(Number(value)) && Number(value) >= Number(wanted.min);
    return value === String(wanted);
  });
}
function warningRules(key) {
  const conf = App.state.conf;
  const levelsOff = conf.settings.find(item => item.key === key);
  if (selfFoundOn() && levelsOff?.group === 'levels' && !levelsOff.selfFoundOk) return [];
  return (conf.overrides || []).filter(rule => rule.warn.includes(key) && ruleHolds(rule));
}
function warnings(key) { return warningRules(key).map(rule => loc(rule.text)); }
// The text of the warnings of a setting, and for a rule with a fix { key, value, label } a button that proposes it.
function warnHtml(key) {
  return warningRules(key).map(rule => `<span>${esc(loc(rule.text))}</span>${rule.fix ? ` <button class="button ghost small" data-action="conf-fix" data-fix-key="${esc(rule.fix.key)}" data-fix-value="${esc(rule.fix.value)}">${esc(loc(rule.fix.label))}</button>` : ''}`).join(' ');
}

function control(setting) {
  const value = confValue(setting);
  const attrs = `data-conf-file="${esc(setting.file)}" data-conf-key="${esc(setting.key)}" data-conf-kind="${esc(setting.kind)}"${setting.origin === 'mode' ? ' disabled' : ''}`;
  if (setting.kind === 'bool') return `<label class="switch"><input type="checkbox" ${attrs} ${String(value).trim() === '1' ? 'checked' : ''}><span></span></label>`;
  if (setting.kind === 'choice') {
    // 1.0 in a .conf is the choice 1; a value set by hand that is not in the list stays shown as it is.
    const current = String(value).trim();
    const same = choice => String(choice.value) === current || (current !== '' && !Number.isNaN(Number(current)) && Number(choice.value) === Number(current));
    const extra = current && !setting.choices.some(same) ? `<option value="${esc(current)}" selected>${esc(current)}</option>` : '';
    return `<select ${attrs}>${setting.choices.map(choice => `<option value="${esc(choice.value)}" ${same(choice) ? 'selected' : ''}>${esc(loc(choice.label))}</option>`).join('')}${extra}</select>`;
  }
  // A bar for an int of the manifest with a slider; a value written by hand off the bar stays a number field.
  const slider = setting.slider;
  const number = Number(String(value).trim());
  if (slider && Number.isInteger(number) && number >= setting.min && number <= setting.max && (number - setting.min) % slider.step === 0) {
    const list = `marks-${String(setting.key).replace(/[^A-Za-z0-9]/g, '-')}`;
    const unit = slider.unit ? ` ${slider.unit}` : '';
    return `<span class="conf-range"><input type="range" min="${setting.min}" max="${setting.max}" step="${slider.step}" value="${number}" list="${list}" ${attrs}><output>${number}${esc(unit)}</output><datalist id="${list}">${slider.marks.map(mark => `<option value="${mark}" label="${mark}${esc(unit)}"></option>`).join('')}</datalist>${slider.marks.length ? `<span class="conf-marks">${slider.marks.map(mark => `<small style="left:${((mark - setting.min) / (setting.max - setting.min)) * 100}%">${mark}${esc(unit)}</small>`).join('')}</span>` : ''}</span>`;
  }
  if (setting.kind === 'int' || setting.kind === 'float') return `<input class="num-input" type="number" ${setting.kind === 'float' ? 'step="any"' : 'step="1"'} value="${esc(value)}" ${attrs}>`;
  return `<input class="text-input" type="text" maxlength="400" value="${esc(value)}" ${attrs}>`;
}

// ---------------------------------------------------------------- modules
async function loadModules() {
  try { App.state.modules = await App.api.modulesStatus(); } catch (error) { App.state.modules = { error: translateError(error.message) }; }
  App.refresh('modules');
  if (!App.state.realms && typeof loadRealms === 'function') loadRealms();
}

// The Modules tab of the top bar (second, so nobody misses it). Read again at each visit.
App.pages.modules = {
  render: () => `<div class="page classic"><div class="page-head"><p class="eyebrow">${esc(t('server.eyebrow', 'On this PC'))}</p><h1>${esc(t('tab.modules', 'Modules'))}</h1></div>${App.state.server?.path ? modulesView() : emptyState('addons', t('modules.noServer', 'No server yet'), t('modules.noServerText', 'Install or choose your server first.'))}</div>`,
  mount() { if (!App.state.modulesFresh && App.state.server?.path) { App.state.modulesFresh = true; loadModules(); } },
};

// The base races by id; an added race is shown by its number.
function raceName(id) {
  const names = { 1: 'Human', 2: 'Orc', 3: 'Dwarf', 4: 'Night Elf', 5: 'Undead', 6: 'Tauren', 7: 'Gnome', 8: 'Troll', 10: 'Blood Elf', 11: 'Draenei' };
  return names[Number(id)] ? t(`race.${id}`, names[Number(id)]) : t('race.added', 'race {id}', { id });
}

// Who made the module, and a link to its source code.
function moduleCredit(id, author) {
  return `<p class="module-credit"><span>${esc(t('modules.by', 'By {author}', { author }))}</span><button class="link-button" data-action="source-link" data-id="${id}">${icon('external')}${esc(t('modules.source', 'Source code'))}</button></p>`;
}

function moduleSwitch(action, on, disabled) {
  return `<button class="switch ${on ? 'on' : ''}" data-action="${action}" data-on="${on ? '1' : '0'}" ${disabled ? 'disabled' : ''} role="switch" aria-checked="${on}"><span></span></button>`;
}

// SquidChat: its switch and its settings are on the realm cards (Realms); its module card left (user, 26/11).
Object.assign(App.actions, {
  'squidchat-switch': button => guard(() => realmQuickSet('', CHAT_KEY, button.dataset.on !== '1'), button),
  'squidchat-settings': button => { App.state.confRealm = button?.dataset?.key || 'coa'; App.state.pending = {}; App.state.conf = null; App.state.srvTab = 'settings'; App.state.confGroup = 'lw-social'; App.go('server'); loadConf(); },
});

// The Enchanter NPC: working once the server has its module (CoA Bots 2.8.4), a "coming soon" preview before.
function enchanterCard(e, running, stopFirst) {
  const live = !!e?.available;
  const tiers = live ? e.tiers : ['60'];
  const costs = live ? e.costs : { 60: 1, 70: 5, 80: 10 };
  const locked = !live || running;
  const tierBox = tier => `<label class="tier-check"><input type="checkbox" data-enchanter-tier="${tier}" ${tiers.includes(tier) ? 'checked' : ''} ${locked || tier === '60' ? 'disabled' : ''}> ${esc(t('modules.enchanterTier', 'Level {n}', { n: tier }))}</label>`;
  const price = tier => `<label class="tier-price">${tier}<input type="number" min="0" max="100000" step="1" data-enchanter-cost="${tier}" value="${Number(costs[tier]) || 0}" ${locked ? 'disabled' : ''}><span>${esc(t('modules.enchanterGold', 'gold'))}</span></label>`;
  return `<section class="panel module-card${live ? '' : ' soon coming'}">${moduleArt('enchanter')}<header><h2>${icon('star')}${esc(t('modules.enchanter', 'Enchanter NPC'))}</h2>${live ? moduleSwitch('modules-enchanter', e.enabled, running) : `<span class="pill info">${esc(t('modules.comingSoon', 'Coming soon'))}</span>`}</header>
      <p class="muted">${esc(t('modules.enchanterText', 'An NPC that applies enchantments to your gear. By default only enchantments up to level 60.'))}</p>
      ${live ? '' : `<div class="module-extra tier-row">${moduleSwitch('modules-enchanter', false, true)}<span>${esc(t('modules.enchanterEnable', 'Enable the module'))}</span></div>`}
      <div class="module-extra"><span>${esc(t('modules.enchanterTiers', 'Highest enchantment level:'))}</span>${['60', '70', '80'].map(tierBox).join('')}</div>
      <div class="module-extra tier-prices"><span>${esc(t('modules.enchanterPrice', 'Price of one enchantment:'))}</span>${['60', '70', '80'].map(price).join('')}</div>
      <p class="small muted">${esc(t('modules.enchanterCounts', 'Level 60: 219 enchantments. Level 70: 55 more. Level 80: 81 more.'))}</p>
      ${live ? `<p class="module-note">${icon('info')}${esc(t('modules.enchanterSpawn', 'Ilyra Spellweave appears in the enchanting shop of each capital after the next server start. Game masters: .npc add 9785001 places her elsewhere.'))}</p>${stopFirst}` : ''}
      <p class="module-credit long"><span>${esc(t('modules.enchanterCredit', "SquidBots module (AGPL) · idea from AzerothCore's mod-npc-enchanter (StygianTheBest)"))}</span><button class="link-button" data-action="source-link" data-id="enchanter">${icon('external')}${esc(t('modules.enchanterOriginal', 'Original module'))}</button></p>
    </section>`;
}

// The chat commands of Dungeon Clear (its session's list, 24/12). « pull fast » only when the installed module names it.
const DC_COMMANDS = [
  ['dc on', () => t('modules.dcOn', 'Start the clear, inside a dungeon.')],
  ['dc off', () => t('modules.dcOff', 'Stop, and give the bots back to you.')],
  ['dc pause', () => t('modules.dcPause', 'Hold in place; the same command resumes.')],
  ['dc skip', () => t('modules.dcSkip', 'Skip the current objective when the tank is stuck.')],
  ['dc pull dynamic', () => t('modules.dcPullDynamic', 'Decide pack by pack: charge the small ones, pull back the big ones. Recommended.')],
  ['dc pull on', () => t('modules.dcPullOn', 'Pull every pack back to a safe spot. Slowest and safest.')],
  ['dc pull off', () => t('modules.dcPullOff', 'Charge every pack, with the usual breaks for mana.')],
  ['dc pull fast', () => t('modules.dcPullFast', 'For a group that outgears the dungeon: the tank runs straight into every pack and waits only 5 seconds for the damage dealers\' mana. It still waits for the tank and the healer, and for everyone before a boss. Pick another pull mode to stop it; it also ends with the run.')],
  ['dc status', () => t('modules.dcStatus', 'Show what the run is doing.')],
  ['dc bosses', () => t('modules.dcBosses', 'List the bosses and which are dead.')],
  ['dc wing', () => t('modules.dcWing', 'Show or choose the wing (Blackrock Spire: lbrs or ubrs).')],
  ['.dc go <boss>', () => t('modules.dcGo', 'Go straight to a boss. Only with the dot.')],
  ['.dc config', () => t('modules.dcConfig', 'Show the settings of this run. Only with the dot.')],
];
function dungeonCommands(m) {
  return `<details class="dc-commands"><summary>${icon('chevron')}${esc(t('modules.dcTitle', 'Commands'))}</summary><p class="muted small">${esc(t('modules.dcIntro', "Type these in party chat, or with a dot in front (.dc on). They act on your group's tank bot."))}</p><dl>${DC_COMMANDS.filter(([command]) => command !== 'dc pull fast' || m.pullFast).map(([command, text]) => `<dt><code>${esc(command)}</code></dt><dd>${esc(text())}</dd>`).join('')}</dl></details>`;
}

function modulesView() {
  const m = App.state.modules;
  if (!m) return skeleton(4);
  if (m.error) return emptyState('warning', t('modules.error', 'The modules cannot be read'), m.error);
  // A realm picked above the modules: its own view (realms.js).
  const modRealm = App.state.modRealm && App.state.modRealm !== 'coa' && createdRealms().some(realm => realm.key === App.state.modRealm) ? App.state.modRealm : '';
  if (modRealm) return modulesRealmHead(modRealm) + realmModulesView(modRealm);
  const r = m.multirace;
  const stopFirst = m.worldRunning ? `<p class="module-note">${icon('info')}${esc(t('modules.stopFirst', 'Stop the server to switch a module: it is read when the server starts.'))}</p>` : '';
  const facts = [
    [r.core, r.core ? t('modules.coreYes', 'The core of this server knows the added races.') : t('modules.coreNo', 'The core of this server does not have the added races yet: a CoA Bots update will bring it.')],
    [r.dbc >= r.dbcNeeded, t('modules.dbc', 'Race data: {n} of {need} files in Data\\dbc_races.', { n: r.dbc, need: r.dbcNeeded })],
  ];
  const client = { yes: t('modules.clientYes', 'Your game has the race patch.'), partial: t('modules.clientPartial', 'Your game has only part of the race patch.'), no: t('modules.clientNo', 'Your game does not have the race patch.'), disabled: t('modules.clientDisabled', 'The race patch of your game is switched off (.disabled).'), unknown: t('modules.clientUnknown', 'Game folder not chosen yet (SquidBots addon card).') }[r.client.state];
  const clientAction = r.client.state === 'disabled' ? `<button class="button ghost small" data-action="modules-client" data-on="1">${esc(t('modules.clientOn', 'Switch it back on'))}</button>`
    : ['yes', 'partial'].includes(r.client.state) ? `<button class="button ghost small" data-action="modules-client" data-on="0">${esc(t('modules.clientOff', 'Switch it off in my game'))}</button>` : '';
  // Where to get the patched client (link of the signed feed).
  const getClient = App.state.feed?.clientRaces && r.client.state !== 'yes' ? `<button class="button ghost small" data-action="feed-open" data-kind="clientRaces">${icon('download')}${esc(t('modules.getClient', 'Get the patched client'))}</button>` : '';
  return `${modulesRealmHead('coa')}<div class="grid-2 modules">
    ${/* Order of the user (26/11, IA MIND+ second since 29/11): SquidBots, IA MIND+, Dawnrise, Manastorm; then Dungeon Clear, SquidBots-AH, Enchanter, Rotation. SquidChat is on the realm cards. */""}
    <section class="panel module-card">${moduleArt('squidbots')}<header><h2>${icon('bot')}SquidBots</h2>${moduleSwitch('modules-squidbots', m.squidbots.enabled, m.worldRunning || !m.squidbots.installed)}</header>
      <p class="muted">${esc(t('modules.squidbotsText', 'The random bots and the group AI. Off, the server starts without them (your own characters are not changed).'))}</p>
      ${m.squidbots.installed ? '' : `<p class="small">${esc(t('modules.squidbotsMissing', 'CoA Bots is not installed in this server.'))}</p>`}${stopFirst}
      ${moduleCredit('squidbots', 'SquidBots (Zyth45)')}
    </section>
    ${mindCard()}
    ${dawnriseCard(m.dawnrise, m.worldRunning)}
    <section class="panel module-card ${m.manastorm?.available ? '' : 'soon'}">${moduleArt('manastorm')}<header><h2>${icon('play')}Manastorm Endless</h2>${moduleSwitch('modules-manastorm', !!m.manastorm?.enabled, m.worldRunning || !m.manastorm?.available)}</header>
      <p class="muted">${esc(t('modules.manastormText', 'Endless runs of Manastorm rooms, with its native window in game. Every player needs the updated client files of Manastorm.'))}</p>
      ${m.manastorm?.available ? '' : ''}${m.manastorm?.available ? stopFirst : ''}
      ${m.manastorm?.available && App.state.feed?.manastormClient ? `<div class="button-row module-actions"><button class="button ghost small" data-action="manastorm-files">${icon('download')}${esc(t('modules.manastormFiles', 'Client files'))}</button></div>` : ''}
      <p class="module-note">${icon('info')}${esc(t('modules.newModule', 'New module, not tried with the bots yet: feedback is welcome.'))}</p>
      ${moduleCredit('core', 'Conquest of Azeroth (core)')}
    </section>
    ${m.dungeonclear?.available ? `<section class="panel module-card">${moduleArt('dungeonclear')}<header><h2>${icon('shield')}Dungeon Clear</h2>${moduleSwitch('modules-dungeon', m.dungeonclear.enabled, m.worldRunning)}</header>
      <p class="muted">${esc(t('modules.dungeonText', 'The bots of your group clear the dungeon on their own: start it from the SquidBots Lite addon, they pull, fight and loot room after room.'))}</p>
      <div class="module-extra"><span class="pill warn">${esc(t('modules.experimental', 'Experimental'))}</span><span>${esc(t('modules.raidWithBots', 'Raids too: start it the same way in a raid with your bots. Boss health counts a bot as 0.3 of a player (Settings > Creature difficulty).'))}</span></div>
      <div class="module-extra soon"><span class="soon-tag">${esc(t('conf.soon', 'Coming soon'))}</span><span>${esc(t('modules.raidBotsAlone', 'Raids of bots alone, like the self-found dungeon parties.'))}</span></div>
      ${stopFirst}
      ${dungeonCommands(m.dungeonclear)}
      <p class="module-credit long"><span>${esc(t('modules.dungeonCredit', 'SquidBots version (AGPL) · original module by Jared Wright'))}</span><span class="credit-links"><button class="link-button" data-action="source-link" data-id="dungeonclear">${icon('external')}${esc(t('modules.source', 'Source code'))}</button><button class="link-button" data-action="source-link" data-id="dungeonclearOriginal">${icon('external')}${esc(t('modules.enchanterOriginal', 'Original module'))}</button></span></p>
    </section>` : ''}
    ${m.ahbot.kind === 'squidbots' ? `<section class="panel module-card ${m.ahbot.available ? '' : 'soon'}">${moduleArt('ahbot')}<header><h2>${icon('coin')}${esc(m.ahbot.kind === 'squidbots' ? 'SquidBots-AH' : t('modules.ahbot', 'Auction house'))}</h2>${moduleSwitch('modules-ahbot', m.ahbot.enabled, m.worldRunning || !m.ahbot.available)}</header>
      ${m.ahbot.kind === 'squidbots' ? `<p class="muted">${esc(t('modules.ahbotSquid', 'The auction house bot is now part of SquidBots: Gavelgrin keeps the auction house busy and buys what players sell, with our recommended settings. It replaces the old auction house module (mod-ah-bot-plus), which left CoA Bots in 3.0. Its finer options are in Server settings > Living world > Economy and auction house.'))}</p>` : ''}
      <p class="muted" ${m.ahbot.kind === 'squidbots' ? 'hidden' : ''}>${esc(t('modules.ahbotText2', 'Gavelgrin, an auctioneer with its own account, keeps about 3000 auctions of items you can get in game (up to level 60, nothing from TBC or WotLK) and buys what players sell. Its account is never removed when the bots are recreated.'))}</p>
      ${m.ahbot.available ? '' : ''}${m.ahbot.available ? stopFirst : ''}
      ${m.ahbot.available ? `<div class="button-row module-actions"><button class="button ghost small" data-action="ahbot-settings">${icon('settings')}${esc(t('ah.settings', 'Settings'))}</button><button class="button ghost small" data-action="modules-ahbot-empty" ${m.worldRunning ? '' : `disabled title="${esc(t('modules.ahbotEmptyStopped', 'Start the server to empty the auction house.'))}"`}>${icon('trash')}${esc(t('modules.ahbotEmpty', 'Empty the auction house'))}</button>${m.worldRunning ? '' : `<small class="muted">${esc(t('modules.ahbotEmptyStopped', 'Start the server to empty the auction house.'))}</small>`}</div>` : ''}
      ${moduleCredit('squidbots', 'SquidBots (Zyth45), from mod-ah-bot-plus by Nathan Handley')}
    </section>` : ''}
    ${enchanterCard(m.enchanter, m.worldRunning, stopFirst)}
    ${(App.state.realms?.realms || []).some(realm => realm.key === 'reborn' && !['absent', 'disabled'].includes(realm.state)) ? `<section class="panel module-card soon coming">${moduleArt('enchanter')}<header><h2>${icon('star')}${esc(t('modules.enchanterWcr', 'Enchanter NPC: Warcraft Reborn'))}</h2><span class="pill info">${esc(t('modules.comingSoon', 'Coming soon'))}</span></header>
      <p class="muted">${esc(t('modules.enchanterWcrText', 'The Enchanter NPC on the Warcraft Reborn realm too, with the enchantments of that realm.'))}</p>
    </section>` : ''}
    <section class="panel module-card ${m.rotation?.available ? '' : 'soon'}">${moduleArt('rotation')}<header><h2>${icon('refresh')}${esc(t('modules.rotation', 'Rotation assistant'))}</h2>${moduleSwitch('modules-rotation', !!(m.rotation?.available && m.rotation.enabled), m.worldRunning || !m.rotation?.available)}</header>
      <p class="muted">${esc(t('modules.rotationText', 'One button that casts the next spell of your rotation for you.'))}</p>
      ${m.rotation?.available ? '' : ''}${m.rotation?.available ? stopFirst : ''}
      <p class="module-note">${icon('info')}${esc(t('modules.newModule', 'New module, not tried with the bots yet: feedback is welcome.'))}</p>
      ${moduleCredit('core', 'Conquest of Azeroth (core)')}
    </section>
    ${App.state.config.hasMultirace ?`<section class="panel module-card"><header><h2>${icon('user')}Multirace</h2>${moduleSwitch('modules-multirace', r.enabled, m.worldRunning || (!r.enabled && (!r.core || r.dbc < r.dbcNeeded)))}</header>
      <p class="muted">${esc(t('modules.multiraceText', 'More playable races. Every player then needs the patched game client: a game without it crashes when it meets a character or a bot of an added race.'))}</p>
      <ul class="module-facts">${facts.map(([ok, text]) => `<li class="${ok ? 'ok' : 'bad'}">${icon(ok ? 'check' : 'warning')}<span>${esc(text)}</span></li>`).join('')}<li class="${r.client.state === 'yes' ? 'ok' : 'warn'}">${icon(r.client.state === 'yes' ? 'check' : 'info')}<span>${esc(client)}</span></li></ul>${clientAction || getClient ? `<div class="button-row module-actions">${clientAction}${getClient}</div>` : ''}
      <p class="small">${esc(r.enabled ? (r.bots ? t('modules.multiraceOnBots', 'On, bots included.') : t('modules.multiraceOn', 'On, players only.')) : t('modules.multiraceOff', 'Off.'))}</p>${stopFirst}
      ${moduleCredit('multirace', 'Ilusixn')}
    </section>` : ''}
  </div>
  <p class="modules-foot">${esc(t('modules.foot', 'SquidBots Server is open source.'))} <button class="link-button" data-action="source-link" data-id="launcher">${icon('external')}${esc(t('modules.source', 'Source code'))}</button></p>`;
}

// Dawnrise Island (3.3.1): extra content in the CoA world, off by default. The switch needs MySQL on and the world server off.
// It is a component of its own, downloaded at the first « On »: offline, a server that never had it cannot switch it on.
// The two game files every player needs, and where they are on this server (for the other PCs that connect).
const dawnriseOtherPcs = d => t('modules.dawnriseOtherPcs', 'Every other PC that plays on this server needs the same two files ({files}) in the Data folder of its game. They are on this server in {folder}.', { files: (d?.clientNames || ['patch-ZZZT.MPQ', 'patch-ZZZW.MPQ']).join(', '), folder: d?.clientSource || 'CoA-Bots\\Modules\\dawnrise\\client' });
// Switching the island: a running world or realm is stopped first (asked), started again after; MySQL is lent by the
// launcher. Then the two game files: put in the game known to the launcher, or asked for, or left for when it is closed.
async function dawnriseSwitch(on) {
  const run = () => {
    const release = holdDialog(t('modules.dawnrise', 'Dawnrise Island'), t('modules.dawnriseWorking', 'Backup, then the databases: a few minutes. Keep the launcher open.'));
    return App.api.modulesDawnrise(on).finally(release);
  };
  let restart = false;
  let state;
  try { state = await run(); }
  catch (error) {
    if (!/Stop the world server first|Stop every realm first/.test(String(error?.message))) throw error;
    if (!await confirmDialog({ title: t('modules.dawnriseStopTitle', 'Stop the server for a few minutes?'), body: esc(t('modules.dawnriseStopBody', 'The island changes the world database every realm shares: the server and its realms are stopped, the island is switched, then they start again.')), confirm: t('modules.dawnriseStopGo', 'Stop, switch, start again') })) return;
    const release = holdDialog(t('modules.dawnrise', 'Dawnrise Island'), t('server.stoppingAll', 'Stopping the server…'));
    try { App.state.server = await App.api.stopService('all'); } finally { release(); }
    restart = true;
    state = await run();
  }
  App.state.modules = state;
  const d = state?.dawnrise || {};
  const game = state?.result?.game;
  if (restart) {
    const release = holdDialog(t('modules.dawnrise', 'Dawnrise Island'), t('server.startingAll', 'Starting the server…'));
    try { App.state.server = await App.api.startService('all'); } catch (error) { toast(translateError(error.message), 'error'); } finally { release(); }
  }
  App.render();
  if (!on) { toast(t('modules.dawnriseRemoved', 'Dawnrise Island removed. Its two game files are switched off in your game.'), 'success'); return; }
  const next = restart ? '' : ` ${t('modules.restartNeeded', 'Saved: it applies at the next start of the server.')}`;
  const others = `<p class="small muted">${esc(dawnriseOtherPcs(d))}</p>`;
  if (game === 'yes' || d.client === 'yes') return resultDialog({ title: t('modules.dawnriseOnDone', 'Dawnrise Island is on'), body: `${esc(t('modules.dawnriseOnFiles', 'The island is in the world and its two files are in your game.') + next)}${others}` });
  if (game === 'running') return resultDialog({ title: t('modules.dawnriseOnDone', 'Dawnrise Island is on'), body: `${esc(t('modules.dawnriseOnGameOpen', 'Your game is open: close it, then click « Install the game files » on the Dawnrise card.') + next)}${others}` });
  // Game folder not known yet: asked now (it is remembered).
  if (await confirmDialog({ title: t('modules.dawnriseOnDone', 'Dawnrise Island is on'), body: `${esc(t('modules.dawnriseOnPick', 'Choose your game folder: the launcher puts the two files of the island in it.') + next)}${others}`, confirm: t('modules.dawnrisePick', 'Choose the game folder'), cancel: t('modules.later', 'Later') })) {
    App.state.modules = await App.api.modulesDawnriseClient();
    App.render();
    if (App.state.modules?.dawnrise?.client === 'yes') toast(t('modules.dawnriseClientDone', 'Done: the two files of Dawnrise are in your game.'), 'success');
  }
}
// Once, after an update that brings it: « Turn on Dawnrise Island (by Nightlund)? » Yes or Later, never asked again.
let dawnriseAsking = false;
async function maybeProposeDawnrise() {
  if (dawnriseAsking || App.state.config?.edition !== 'server') return;
  dawnriseAsking = true;
  try {
    const proposal = await App.api.modulesDawnriseProposal().catch(() => null);
    if (!proposal?.propose) return;
    // Another window (What is new, an update) first.
    for (let i = 0; i < 600 && $('#dialog')?.open; i++) await new Promise(resolve => setTimeout(resolve, 1000));
    if ($('#dialog')?.open) return;
    await App.api.modulesDawnriseAsked().catch(() => {});
    const mb = Math.max(1, Math.round((proposal.size || 0) / 1048576));
    const body = `${esc(t('modules.dawnriseProposeBody', 'Your server can now have Dawnrise Island: a new island and the Azzar Faire with its mini-games, reached by portal tents in Stormwind and Orgrimmar. A backup is made first; the island can be removed later from Modules.'))}${proposal.size ? `<br><small class="muted">${esc(t('modules.dawnriseDownload', 'Downloaded when you switch it on: {mb} MB.', { mb }))}</small>` : ''}`;
    if (!await confirmDialog({ title: t('modules.dawnrisePropose', 'Turn on Dawnrise Island (by Nightlund)?'), body, confirm: t('modules.dawnriseYes', 'Yes, turn it on'), cancel: t('modules.later', 'Later') })) return;
    await guard(() => dawnriseSwitch(true));
  } finally { dawnriseAsking = false; }
}

// 0.6.1: the island moved into the server's core (3.5.1): the launcher took out what its component had left, once.
App.api.onDawnriseCore?.(done => {
  if (done?.error) toast(t('modules.dawnriseCoreFailed', 'Dawnrise Island is now in the server, but the old island could not be taken out: {error} It is tried again at the next start.', { error: translateError(done.error) }), 'error');
  else if (done) toast(t('modules.dawnriseCoreDone', 'Dawnrise Island is now part of the server: the launcher took out its old copy (backup {backup}).', { backup: done.backup }));
});

// IA MIND+ (CoA Bots 3.4, user 28/11): the bots' chat written by an Ollama the player runs himself, on this PC or another
// one of his network. The launcher connects and configures (Enable, Url, Model of playerbots.conf, as the dashboard
// does); it never blocks a start: off, or with Ollama silent, the bots answer from their message banks.
function loadMind() {
  if (App.state.mindLoading) return;
  App.state.mindLoading = true;
  App.api.mindStatus().then(state => {
    App.state.mind = state;
    if (!App.state.mindForm) App.state.mindForm = { url: state.url || 'http://127.0.0.1:11434', model: state.model || 'gemma3n:e4b', keepAlive: String(state.keepAlive ?? 10) };
  }).catch(error => { App.state.mind = { known: false, error: error.message }; })
    .finally(() => { App.state.mindLoading = false; App.refresh('modules'); App.refresh('realms'); });
}

// IA MIND+ on the CoA realm card, beside the chat settings (user 29/11): its state and a link to its card on Modules,
// never a second switch (one place changes it, the race of 29/11 stays closed). Shown only with CoA Bots 3.4.
function mindLink() {
  const s = App.state.mind;
  if (!s) { loadMind(); return ''; }
  if (!s.known) return '';
  const on = mindEnable();
  // Does Ollama answer? What the running server saw, else a test of the address (one, in the background).
  const test = App.state.mindTest;
  if (on && !s.live && !test && !App.state.mindAutoTest) {
    App.state.mindAutoTest = true;
    App.api.mindTest(s.url).then(result => { App.state.mindTest = result; }, error => { App.state.mindTest = { ok: false, error: error.message }; }).finally(() => App.refresh('realms'));
  }
  const reach = s.enable && s.live ? s.live.reachable : test && !test.busy ? test.ok : null;
  const [cls, text] = !on ? ['', t('mind.linkOff', 'IA MIND+: off · turn it on')]
    : reach === true ? ['ok', t('mind.linkOk', 'IA MIND+: on · Ollama answers')]
    : reach === false ? ['warn', t('mind.linkBad', 'IA MIND+: on · Ollama does not answer')]
    : ['ok', t('mind.linkOn', 'IA MIND+: on')];
  return `<button class="link-button mind-link" data-action="mind-open" title="${esc(t('mind.linkPage', 'Open the IA MIND+ page'))}"><span class="pill ${cls}">${icon('chat')}${esc(text)}</span></button>`;
}
// Its short card on Modules, the page of its own beside (mind.js, user 01/12).
function mindCard() { return typeof mindModuleCard === 'function' ? mindModuleCard() : ''; }
// One save at a time (Pilote 29/11): the switch saves at once, and « Save » clicked while that save (and the reload by the
// running server) is still going used to send the old Enable and write it last. The value asked for (mindWanted) wins
// until every queued save has answered; the switch shows it at once.
let mindQueue = Promise.resolve();
let mindQueued = 0;
function mindEnable() { return App.state.mindWanted ?? (App.state.mind?.enable === true); }
function mindSave(enable) {
  if (typeof enable === 'boolean') App.state.mindWanted = enable;
  mindQueued++;
  const job = mindQueue.then(async () => {
    const form = App.state.mindForm || {};
    const state = await App.api.mindSave({ enable: mindEnable(), url: form.url, model: form.model, keepAlive: form.keepAlive });
    App.state.mind = state;
    if (mindQueued === 1) {
      App.state.mindWanted = undefined;
      App.state.mindForm = { url: state.url, model: state.model, keepAlive: String(state.keepAlive) };
      toast(state.reloaded ? t('mind.savedNow', 'Saved: the running server took it at once.')
        : state.running ? t('mind.savedRestart', 'Saved: the running server could not read it again; it applies at its next start.')
          : t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success');
    }
  }).catch(error => { App.state.mindWanted = undefined; throw error; })
    .finally(() => { mindQueued--; App.render(); });
  mindQueue = job.catch(() => {});
  return job;
}
Object.assign(App.actions, {
  // From the realm card: the Modules page, its IA MIND+ card in view.
  'mind-open': () => { App.go('mind'); if (typeof mindPoll === 'function') mindPoll(true); },
  'mind-test': button => guard(async () => {
    const url = App.state.mindForm?.url || '';
    App.state.mindTest = { busy: true }; App.render();
    try { App.state.mindTest = await App.api.mindTest(url); } catch (error) { App.state.mindTest = { ok: false, error: error.message }; }
    App.render();
  }, button),
  'mind-save': button => guard(() => mindSave(), button),
  'mind-switch': button => guard(() => { const next = !mindEnable(); App.state.mindWanted = next; App.render(); return mindSave(next); }, button),
  'mind-ollama': () => App.api.mindOllama().catch(() => {}),
});
document.addEventListener('input', event => {
  const field = { 'mind-url': 'url', 'mind-model': 'model', 'mind-keep': 'keepAlive' }[event.target.id];
  if (!field) return;
  App.state.mindForm = { ...(App.state.mindForm || {}), [field]: event.target.value };
  if (event.target.id === 'mind-url') App.state.mindTest = null;
});

function dawnriseCard(d, running) {
  // CoA Bots 3.5.1 or newer: the island is in the server's core, always there; nothing to switch here.
  if (d?.core) return `<section class="panel module-card">${moduleArt('manastorm')}<header><h2>${icon('map')}${esc(t('modules.dawnrise', 'Dawnrise Island'))}</h2><span class="pill ok">${esc(t('modules.dawnriseCoreTag', 'In the server'))}</span></header>
      <p class="muted">${esc(t('modules.dawnriseCoreText', 'A new island and the Azzar Faire with its mini-games, reached by portal tents in Stormwind and Orgrimmar.'))}</p>
      <p class="module-note">${icon('info')}${esc(t('modules.dawnriseCore', 'Part of the server since CoA Bots {version}: always there, nothing to switch or download. The portal tents can be hidden with AzzarFaire.Enable in mod-azzar-faire.conf.', { version: d.coreFrom }))}</p>
      <p class="module-credit"><span>${esc(t('modules.createdBy', 'Created by {author}', { author: 'Nightlund' }))}</span></p>
    </section>`;
  const on = !!(d?.available && d.enabled);
  const usable = !!(d?.available || d?.download);
  const mb = size => Math.max(1, Math.round((size || 0) / 1048576));
  const note = text => `<p class="module-note">${icon('info')}${esc(text)}</p>`;
  // On, files missing in this PC's game: a visible state and the button, until they are there.
  const missing = { running: t('modules.dawnriseFilesOpen', 'The two game files of the island are not in your game yet: close the game, then install them.'), unknown: t('modules.dawnriseFilesUnknown', 'The two game files of the island are not in a game yet: choose your game folder.'), disabled: t('modules.dawnriseFilesMissing', 'The two game files of the island are not in your game yet.') }[d?.client] || t('modules.dawnriseFilesMissing', 'The two game files of the island are not in your game yet.');
  const client = on && d.client !== 'yes' && d.clientFiles ? `<p class="module-note warn">${icon('warning')}${esc(missing)}</p><div class="button-row module-actions"><button class="button small" data-action="dawnrise-client">${icon('download')}${esc(t('modules.dawnriseClientInstall', 'Install the game files'))}</button></div>` : '';
  const others = on ? `<p class="small muted">${esc(dawnriseOtherPcs(d))}</p>` : '';
  const update = on && d.download ? `<div class="button-row module-actions"><button class="button small" data-action="dawnrise-update" ${running ? 'disabled' : ''}>${icon('download')}${esc(t('modules.dawnriseUpdate', 'Update the island to {version}', { version: d.download.version }))}</button></div>` : '';
  const state = d?.available ? '' : d?.download ? note(t('modules.dawnriseDownload', 'Downloaded when you switch it on: {mb} MB.', { mb: mb(d.download.size) }))
    : note(d?.size ? t('modules.dawnriseOfflineSize', 'The island is downloaded when you switch it on ({mb} MB): connect to the Internet first.', { mb: mb(d.size) }) : t('modules.dawnriseOffline', 'The island is downloaded when you switch it on: connect to the Internet first.'));
  return `<section class="panel module-card ${usable ? '' : 'soon'}">${moduleArt('manastorm')}<header><h2>${icon('map')}${esc(t('modules.dawnrise', 'Dawnrise Island'))}</h2>${moduleSwitch('modules-dawnrise', on, !usable)}</header>
      <p class="muted">${esc(t('modules.dawnriseText', 'A new island and the Azzar Faire with its mini-games, reached by portal tents in Stormwind and Orgrimmar. Off by default. Every player needs its two game files.'))}</p>
      ${state}
      ${usable && running ? note(t('modules.dawnriseStopAsk', 'Switching it stops the server and its realms for a few minutes (asked first), then starts them again: a backup is made first.')) : ''}
      ${update}${client}${others}
      ${note(t('modules.newModule', 'New module, not tried with the bots yet: feedback is welcome.'))}
      <p class="module-credit"><span>${esc(t('modules.createdBy', 'Created by {author}', { author: 'Nightlund' }))}</span></p>
    </section>`;
}

// What the PC can carry: a world ≈ 4.5 GB plus 7 MB a bot (measured), Windows and the game ≈ 4 GB more.
function ramAdvice(conf) {
  const total = conf.memory?.totalMb;
  if (!total) return '';
  const gb = mb => (mb / 1024).toFixed(mb < 10240 ? 1 : 0);
  const advised = Math.max(0, Math.min(3000, Math.floor((total - 4500 - 4000) / 7 / 50) * 50));
  const set = Number(conf.settings.find(setting => setting.key === 'AiPlayerbot.MaxRandomBots')?.value);
  const tooMany = Number.isFinite(set) && set > advised;
  const details = `${t('conf.ramPc', 'This PC: {total} GB of memory ({free} GB free now). The server needs 8 GB at least, 16 GB advised.', { total: gb(total), free: gb(conf.memory.freeMb) })} ${advised ? t('conf.ramAdvice', 'Advised: up to {n} bots for the CoA world alone (a world takes about 4.5 GB plus 7 MB a bot; each extra realm takes 4.5 GB more).', { n: advised }) : t('conf.ramLow', 'This PC has little memory for a server with bots: keep the bots low (100 or fewer) and close other programs.')}`;
  const line = advised ? t('conf.ramShort', 'This PC: {total} GB · up to {n} bots advised', { total: gb(total), n: advised }) : t('conf.ramShortLow', 'This PC: {total} GB · keep the bots low (100 or fewer)', { total: gb(total) });
  return `<p class="ram-line${tooMany ? ' warn' : ''}" title="${esc(details)}">${icon(tooMany ? 'warning' : 'info')}<span>${esc(line)}</span>${tooMany ? `<strong>${esc(t('conf.ramTooMany', 'The {n} bots set now are more than this PC advises: the world may lag or stop.', { n: set }))}</strong>` : ''}</p>`;
}

// A bot keeps its level for life: the Fresh world settings only show on a world whose random bots are made again.
function freshWorldRow(conf) {
  const realm = conf.realm?.key || '';
  const info = App.state.server || {};
  if (!conf.recipes.some(recipe => recipe.fresh) || (!realm && !(info.bots?.installed && info.canPurgeBots))) return '';
  return `<button class="link-button fresh-link" data-action="fresh-world" title="${esc(t('fresh.hint', 'Bots keep their level for life: on a world already full, the Fresh world settings change nothing you can see. This does it all: the settings, then every random bot made again at level 1.'))}">${icon('refresh')}${esc(t('fresh.link', 'Also remake the bots already there…'))}</button>`;
}

function freshWorldDialog(current, title, steps) {
  return new Promise(resolve => {
    const rates = [...new Set(['1', '1.5', '2', '3', '5', String(current || '1')])].sort((a, b) => Number(a) - Number(b));
    dialog.open(`${dialog.header(title || t('fresh.title', 'Start from a fresh world'))}<div class="dialog-content">
      <p>${esc(steps || t('fresh.steps', 'The launcher saves the Fresh world settings (bots start at level 1, no level brackets), stops the server, deletes the random bots and starts the server again: they are made again at level 1. A few minutes.'))}</p>
      <p class="bad"><strong>${esc(t('fresh.purgeWarning', 'All random bots will be deleted and recreated at level 1. Your own characters and their alts are kept. This cannot be undone (a backup is made first).'))}</strong></p>
      <label class="field"><span>${esc(t('fresh.xp', 'Bot experience speed'))}</span><select id="fresh-xp">${rates.map(rate => `<option value="${esc(rate)}" ${rate === String(current || '1') ? 'selected' : ''}>× ${esc(rate)}${rate === '3' ? ` (${esc(t('fresh.xpAdvised', 'advised'))})` : ''}</option>`).join('')}</select><small>${esc(t('fresh.xpHint', 'At × 1, 500 bots take weeks to leave the starting zones; × 3 or × 5 makes it a few days.'))}</small></label>
    </div><footer class="dialog-foot"><button class="button ghost" data-choice="no">${esc(t('common.cancel', 'Cancel'))}</button><button class="button ghost" data-choice="settings">${esc(t('fresh.settingsOnly', 'Settings only'))}</button><button class="button danger" data-choice="yes">${icon('refresh')}${esc(t('fresh.go', 'Remake the world'))}</button></footer>`);
    const element = $('#dialog');
    const done = value => { element.removeEventListener('click', onClick); element.removeEventListener('close', onClose); dialog.close(); resolve(value); };
    const onClick = event => { const choice = event.target.closest('[data-choice]')?.dataset.choice; if (choice) done(choice === 'no' ? null : { xp: $('#fresh-xp').value, settingsOnly: choice === 'settings' }); };
    const onClose = () => { if (!element.open) done(null); };
    element.addEventListener('click', onClick);
    element.addEventListener('close', onClose, { once: true });
  });
}

function settingsView() {
  const conf = App.state.conf;
  if (!conf) return skeleton(6);
  if (conf.error) return emptyState('warning', t('conf.error', 'The settings cannot be read'), conf.error);
  const count = Object.keys(App.state.pending).length;
  // The Lite version keeps the bot groups and the realm rates: the settings people actually change.
  const groups = conf.groups.filter(group => group.id === 'presets' || conf.settings.some(setting => setting.group === group.id));
  const info = App.state.server || {};
  const realmKey = conf.realm?.key || '';
  const realmOn = realmKey && realmList().some(realm => realm.key === realmKey && realm.state === 'running');
  // While its bots are being recreated (a few minutes), the button says so.
  // Greyed while anything starts, stops or is recreated: the state read last may still say « stopped ».
  const moves = !!(App.state.realmBusy || App.state.stoppingAll || App.state.startingAll);
  const purging = realmKey && App.state.realmBusy === realmKey && !App.state.realmBusyKind;
  const purge = realmKey ? `<button class="button ghost small" data-action="realm-purge" data-key="${realmKey}" ${realmOn || moves ? 'disabled' : ''}>${icon(purging ? 'refresh' : 'bot')}${esc(purging ? t('realms.purging', 'Recreating its bots…') : t('realms.purge', 'Recreate its bots'))}</button>` : info.bots?.installed && info.canPurgeBots ? `<button class="button ghost small" data-action="purge-bots" ${worldRunning(info) || moves ? `disabled title="${esc(t('server.purgeStop', 'Stop the server first.'))}"` : `title="${esc(t('conf.purgeHint', 'Recreate the random bots (after changing their number, classes or levels): your characters stay. The server must be stopped.'))}"`}>${icon('bot')}${esc(t('server.purge', 'Recreate the bots'))}</button>` : '';
  const logs = `<button class="button ghost small" data-action="open-logs" title="${esc(t('conf.logsHint', 'The server logs (Server.log, errors, bots): the console scrolls too fast, these files keep everything.'))}">${icon('book')}${esc(t('conf.openLogs', 'Open the logs'))}</button>`;
  const bar = `<div class="conf-bar${count ? ' dirty' : ''}" id="conf-bar"><span>${esc(count ? t('conf.pending', '{n} unsaved change(s)', { n: count }) : t('conf.savedShort', 'All saved.'))}</span><span class="spacer"></span>${count ? `<button class="button ghost small" data-action="conf-discard">${esc(t('conf.discard', 'Discard'))}</button><button class="button primary small" data-action="conf-save">${esc(t('common.save', 'Save'))}</button>${(realmKey ? realmOn : worldRunning(App.state.server)) ? `<button class="button primary small" data-action="conf-save-restart">${esc(t('conf.saveRestart', 'Save and restart'))}</button>` : ''}` : realmKey ? `<button class="button ghost small" data-action="realm-logs" data-key="${realmKey}">${icon('book')}${esc(t('conf.openLogs', 'Open the logs'))}</button>${purge}` : `${logs}${purge}<button class="button ghost small" data-action="conf-history" title="${esc(t('conf.saved', 'Saved. A copy of each file is kept before any change.'))}">${icon('refresh')}${esc(t('conf.history', 'History'))}</button>`}</div>${restartNotice(confRealm())}`;
  const advanced = !!App.state.settings?.advancedSettings;
  const allTabs = [...groups.map(group => ({ id: group.id, icon: group.icon, label: loc(group.label) })), ...['my-guild', 'bot-raids', 'bot-battlegrounds'].filter(id => PAGE_KEYS[id].shown(conf)).map(id => ({ id, icon: VIRTUAL_TABS[id].icon, label: VIRTUAL_TABS[id].label() }))];
  // Essentials (default): a few entries a player understands; Advanced shows every tab as before. A tab opened from
  // the Living world page stays open even when its entry is not in the column.
  const fresh = sinceList();
  // On a realm's page, its own values in one list, first (0.6.4): only when it has some.
  const front = [...(fresh.length ? [{ id: 'whats-new', icon: 'star', label: VIRTUAL_TABS['whats-new'].label() }] : []), ...(realmKey && ownShown(conf).length ? [{ id: 'realm-own', icon: 'key', label: VIRTUAL_TABS['realm-own'].label(), count: ownShown(conf).length }] : [])];
  const tabs = [...front, ...(advanced ? allTabs : essentialTabs(allTabs))];
  if (!tabs.some(tab => tab.id === App.state.confGroup) && !(App.state.confGroup && allTabs.some(tab => tab.id === App.state.confGroup))) App.state.confGroup = tabs[0]?.id;
  const changedIn = id => conf.settings.filter(setting => (PAGE_KEYS[id] ? PAGE_KEYS[id].keys.includes(setting.key) : setting.group === id) && App.state.pending[pendingKey(setting.file, setting.key)] !== undefined).length;
  const tabButton = tab => `<button class="conf-tab${App.state.confGroup === tab.id && !confSearching() ? ' active' : ''}" data-action="conf-group" data-id="${esc(tab.id)}">${icon(tab.icon)}<span>${esc(tab.label)}</span>${changedIn(tab.id) ? `<em>${changedIn(tab.id)}</em>` : tab.count ? `<em class="muted-count">${tab.count}</em>` : ''}${(tab.id === 'presets' && isNew('wizard')) || (tab.id === 'damage' && isNew('damage')) || (tab.id === 'progression' && isNew('progression')) ? newDot() : ''}</button>`;
  // The tabs in sections (Start, Bots, World, Tools); a tab of no section goes at the end of the list.
  // « Play with your guild », « Bot raids and dungeons » and « Bot battlegrounds » go right after the bot population.
  const confSections = (conf.sections || []).map(section => ({ ...section, groups: section.groups.flatMap(id => (id === 'population' ? [id, 'my-guild', 'bot-raids', 'bot-battlegrounds'] : [id])) }));
  const placed = new Set(confSections.flatMap(section => section.groups));
  const sections = advanced ? [...(front.length ? [{ label: '', tabs: front }] : []), ...confSections.map(section => ({ label: loc(section.label), tabs: section.groups.map(id => tabs.find(tab => tab.id === id)).filter(Boolean) })), { label: '', tabs: tabs.filter(tab => !placed.has(tab.id) && !front.includes(tab)) }].filter(section => section.tabs.length) : [{ label: '', tabs }];
  const switchAdvanced = `<label class="check conf-advanced"><input type="checkbox" data-setting="advancedSettings" data-page-setting="1" ${advanced ? 'checked' : ''}><span>${esc(t('conf.advanced', 'Advanced settings'))}</span></label>`;
  const nav = `<nav class="conf-nav" id="conf-nav">${sections.map(section => `${section.label ? `<div class="conf-section">${esc(section.label)}</div>` : ''}${section.tabs.map(tabButton).join('')}`).join('')}${switchAdvanced}</nav>`;
  // A card announced for later (soon) shows greyed out, next to the recipe it belongs to, and writes nothing.
  const quick = conf.recipes.filter(recipe => App.state.settings?.advancedSettings && ['coa-recommended', 'fresh-level-1', 'self-found-world', 'bots-around-my-level', 'rexxar-like'].includes(recipe.id))
    .filter(recipe => !recipe.soon || conf.recipes.some(item => item.id === 'self-found-world'));
  const recipes = quick.length ? `<div class="recipes">${quick.map(recipe => `<div class="recipe-cell"><button class="recipe${recipe.soon ? ' soon' : ''}" ${recipe.soon ? 'disabled aria-disabled="true"' : `data-action="conf-recipe" data-id="${esc(recipe.id)}"`}><strong>${esc(loc(recipe.title))}${recipe.soon ? `<span class="soon-tag">${esc(t('conf.soon', 'Coming soon'))}</span>` : ''}</strong><small>${esc(loc(recipe.summary))}</small></button></div>`).join('')}</div>` : '';
  const virtual = VIRTUAL_TABS[App.state.confGroup];
  const body = virtual ? `<section class="conf-group"><h3>${icon(virtual.icon)}${esc(virtual.label())}</h3>${virtual.view()}</section>` : groups.filter(group => group.id === App.state.confGroup).map(group => `<section class="conf-group"><h3>${icon(group.icon)}${esc(loc(group.label))}</h3>${group.id === 'presets' ? presetsView(recipes) : group.id === 'population' ? ramAdvice(conf) : group.id === 'damage' ? damageView() : group.id === 'progression' ? progressionView() : ''}${group.id === 'levels' && selfFoundOn() ? `<p class="status-line self-found-note">${icon('info')}${esc(t('conf.selfFoundLevels', 'Solo self-found is on: the bots only level up by playing (up to 59 without generated gear, geared as usual at 60). The level settings below do not apply, except the bots online around your level.'))}</p>` : ''}${conf.settings.filter(setting => setting.group === group.id && !DAMAGE_KEYS.includes(setting.key) && setting.key !== THREAT_KEY).map(settingRow).join('')}</section>`).join('');
  const key = realmKey || 'coa';
  const others = createdRealms().length > 1;
  const banner = !others ? '' : realmBanner(key, realmKey
    ? t('realms.confRealmShort', 'Values marked "As CoA" follow Conquest of Azeroth. Change one here and only this realm keeps it.')
    : t('realms.confCoaShort', 'These values go to every realm, except the ones a realm keeps for itself.'));
  App.state.confBody = body;
  const search = `<div class="conf-search">${icon('search')}<input id="conf-search" type="search" spellcheck="false" autocomplete="off" value="${esc(App.state.confSearch || '')}" placeholder="${esc(t('conf.searchHint', 'Search a setting: a word, a name, or a key of the .conf files'))}"></div>`;
  return `${banner}${bar}${search}<div class="conf-layout">${nav}<div class="conf-pane" id="conf-pane">${confSearching() ? searchView() : body}</div></div>`;
}

// The first tab: the setup wizard, the recipes, and the profiles (the player's own values, out to a file and back).
function presetsView(recipes) {
  return `<div class="preset-cards">
    <div class="preset-card wizard"><div><strong>${icon('star')}${esc(t('wizard.cardTitle', 'Setup wizard'))}</strong><p>${esc(t('wizard.cardText', 'A few simple questions (type of server, level, bots, PvP...) with a recommendation for each, then a summary before anything changes.'))}</p></div><button class="button primary" data-action="setup-wizard">${icon('play')}${esc(t('wizard.open', 'Open the wizard'))}${isNew('wizard') ? newDot() : ''}</button></div>
    <div class="preset-card"><div><strong>${icon('download')}${esc(t('profile.title', 'Your settings profile'))}</strong><p>${esc(t('profile.text', 'Every value you changed, in one file: keep it, share it, or put it on another server. Importing shows the differences first.'))}</p></div><div class="button-row"><button class="button ghost" data-action="profile-export">${icon('download')}${esc(t('profile.export', 'Export'))}</button><button class="button ghost" data-action="profile-import">${icon('folder')}${esc(t('profile.import', 'Import'))}</button></div></div>
  </div><h4 class="preset-head">${esc(t('conf.recipesTitle', 'Ready-made settings'))}</h4>${recipes}`;
}

// ---------------------------------------------------------------- bot damage by class and specialization
// AiPlayerbot.CoaBotDamageByClass ("Tinker:200, Ranger:150") and BySpec ("40:120"): one slider per class, its
// specializations folded under it. A specialization left on « as its class » is not written.
const DAMAGE_KEYS = ['AiPlayerbot.CoaBotDamageByClass', 'AiPlayerbot.CoaBotDamageBySpec'];
const damageSetting = key => App.state.conf.settings.find(setting => setting.key === key);
const foldClass = text => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function damageMap(key, classes) {
  const setting = damageSetting(key);
  const text = App.state.pending[pendingKey(setting?.file, key)]?.value ?? setting?.value ?? '';
  const out = {};
  for (const part of String(text).split(',')) {
    const [name, percent] = part.split(':');
    const pct = Number(percent);
    const word = String(name || '').trim();
    if (!word || !(pct >= 1 && pct <= 1000)) continue;
    const id = /^\d+$/.test(word) ? Number(word) : classes ? COA_CLASSES.find(item => foldClass(item.name) === foldClass(word))?.id : 0;
    if (id) out[id] = pct;
  }
  return out;
}
function damageView() {
  const byClass = damageMap(DAMAGE_KEYS[0], true);
  const bySpec = damageMap(DAMAGE_KEYS[1], false);
  const slider = (kind, id, value, inherited) => `<input type="range" min="${Math.min(10, value)}" max="${Math.max(500, value)}" step="${value % 5 ? 1 : 5}" value="${value}" data-damage="${kind}" data-id="${id}"${inherited ? '' : ' data-set="1"'} aria-label="${esc(t('damage.percent', 'Percent of their damage'))}"><output class="damage-pct${inherited ? ' muted' : ''}" data-damage-out="${kind}-${id}">${value} %</output>`;
  const roleName = { d: t('damage.dps', 'damage'), h: t('damage.heal', 'healer'), t: t('damage.tank', 'tank') };
  const rows = COA_CLASSES.map(item => {
    const own = byClass[item.id] || 100;
    const specs = item.specs.map(([id, name, role]) => `<div class="damage-row spec"><span>${esc(name)} <small class="muted">${esc(roleName[role])}</small></span>${slider('spec', id, bySpec[id] || own, !bySpec[id])}<button class="icon-button" data-action="damage-reset" data-kind="spec" data-id="${id}" title="${esc(t('damage.asClass', 'Like its class'))}">${icon('refresh')}</button></div>`).join('');
    const tuned = item.specs.filter(([id]) => bySpec[id]).length;
    return `<details class="damage-class"${tuned ? ' open' : ''}><summary class="damage-row"><span>${icon('chevron')}<strong>${esc(item.name)}</strong> <small class="muted">${esc(t('damage.specCount', '{n} specializations', { n: item.specs.length }))}</small>${tuned ? ` <em class="pill info">${esc(t('damage.specsTuned', '{n} specialization(s) set apart', { n: tuned }))}</em>` : ''}</span>${slider('class', item.id, own, false)}<button class="icon-button" data-action="damage-reset" data-kind="class" data-id="${item.id}" title="${esc(t('damage.reset', 'Back to 100 %'))}">${icon('refresh')}</button></summary>${specs}</details>`;
  }).join('');
  return `<div class="damage-intro">${icon('info')}<p>${esc(t('damage.intro', 'Raise or lower the damage of the bots of a class whose rotation is behind or ahead. Bots only, with their pets and summons: the damage of a human player is never changed. 100 % = unchanged; a specialization set apart wins over its class.'))}<small>${esc(t('damage.whenNow', 'Saved while the server runs: applied at once, without a restart.'))}</small></p></div>
    ${threatView()}${damageSetting(DAMAGE_KEYS[0]) ? `<div class="damage-list">${rows}</div>` : `<p class="status-line">${icon('info')}${esc(t('damage.needs29', 'The damage by class and specialization comes with CoA Bots 2.9: update the server to set it.'))}</p>`}`;
}

// AiPlayerbot.CoaTankThreatBonus: extra threat of the bot tanks in percent (0 = unchanged, 100 = ×2). The slider
// shows their whole threat, 100 to 300 %, and writes it minus 100.
const THREAT_KEY = 'AiPlayerbot.CoaTankThreatBonus';
function threatView() {
  const setting = damageSetting(THREAT_KEY);
  if (!setting) return '';
  const bonus = Number(App.state.pending[pendingKey(setting.file, THREAT_KEY)]?.value ?? setting.value) || 0;
  const pct = 100 + Math.max(0, Math.round(bonus));
  return `<div class="damage-list"><div class="damage-class threat"><div class="damage-row"><span class="threat-label">${icon('shield')}<span><strong>${esc(t('damage.threat', 'Threat of the bot tanks'))}</strong><small class="muted">${esc(t('damage.threatHelp', 'Helps them keep the monsters on them. 100 % = unchanged.'))}</small></span></span><input type="range" min="100" max="${Math.max(300, pct)}" step="${pct % 5 ? 1 : 5}" value="${pct}" data-threat="1" aria-label="${esc(t('damage.threat', 'Threat of the bot tanks'))}"><output class="damage-pct" data-threat-out="1">${pct} %</output><button class="icon-button" data-action="threat-reset" title="${esc(t('damage.reset', 'Back to 100 %'))}">${icon('refresh')}</button></div></div></div>`;
}
function threatInput(target) {
  const setting = damageSetting(THREAT_KEY);
  if (!setting) return;
  const out = $('[data-threat-out]');
  if (out) out.textContent = `${target.value} %`;
  const value = String(Number(target.value) - 100);
  const id = pendingKey(setting.file, THREAT_KEY);
  if (value === String(setting.value || '0').trim()) delete App.state.pending[id];
  else App.state.pending[id] = { file: setting.file, key: THREAT_KEY, value, kind: setting.kind };
  patchConfBar();
}
// The two keys written from the sliders, as pending changes like any other setting.
function damageWrite() {
  const byClass = {};
  const bySpec = {};
  $$('input[data-damage="class"]').forEach(input => { if (Number(input.value) !== 100) byClass[input.dataset.id] = Number(input.value); });
  $$('input[data-damage="spec"]').forEach(input => { if (input.dataset.set === '1') bySpec[input.dataset.id] = Number(input.value); });
  const classText = COA_CLASSES.filter(item => byClass[item.id]).map(item => `${item.name}:${byClass[item.id]}`).join(', ');
  const specText = Object.entries(bySpec).map(([id, pct]) => `${id}:${pct}`).join(', ');
  for (const [key, value] of [[DAMAGE_KEYS[0], classText], [DAMAGE_KEYS[1], specText]]) {
    const setting = damageSetting(key);
    if (!setting) continue;
    const id = pendingKey(setting.file, key);
    if (value === String(setting.value || '').trim()) delete App.state.pending[id];
    else App.state.pending[id] = { file: setting.file, key, value, kind: 'quoted' };
  }
  patchConfBar();
}
// A class slider moves the specializations that follow it; a specialization moved is set apart.
function damageSet(input, value, own) {
  input.value = value;
  if (own !== undefined) input.dataset.set = own ? '1' : '';
  const out = $(`[data-damage-out="${input.dataset.damage}-${input.dataset.id}"]`);
  if (out) { out.textContent = `${value} %`; out.classList.toggle('muted', input.dataset.damage === 'spec' && input.dataset.set !== '1'); }
  if (input.dataset.damage === 'class') input.closest('details')?.querySelectorAll('input[data-damage="spec"]').forEach(spec => { if (spec.dataset.set !== '1') damageSet(spec, value); });
}
function damageInput(target) {
  damageSet(target, target.value, target.dataset.damage === 'spec' ? true : undefined);
  damageWrite();
}
Object.assign(App.actions, {
  'threat-reset': () => {
    const input = $('input[data-threat]');
    if (!input) return;
    input.value = 100;
    threatInput(input);
  },
  // Back to 100 % for a class, back to « like its class » for a specialization.
  'damage-reset': (button, event) => {
    event?.preventDefault();
    const input = $(`input[data-damage="${button.dataset.kind}"][data-id="${button.dataset.id}"]`);
    if (!input) return;
    if (button.dataset.kind === 'class') damageSet(input, 100);
    else damageSet(input, input.closest('details')?.querySelector('input[data-damage="class"]')?.value || 100, false);
    damageWrite();
  },
});

// Progression: the Mythic+ keystones and Manastorm, the same switches as their modules (Conquest of Azeroth only).
function progressionView() {
  const m = App.state.modules;
  if (confRealm() || !m || m.error) return '';
  const row = (title, help, when, control) => `<div class="conf-row"><div class="conf-label"><strong>${esc(title)}</strong><p>${esc(help)}</p><small class="when">${icon('refresh')}${esc(when)}</small></div><div class="conf-control">${control}</div></div>`;
  const rows = [];
  if (m.mythicplus?.available) rows.push(row(t('progression.mythicPlus', 'Mythic+ dungeons (keystones)'), t('progression.mythicPlusHelp', 'Keystone runs in the Mythic dungeons. The Mythic dungeons themselves open with the content released above.'), loc(App.state.conf?.when?.reload), moduleSwitch('progression-mythicplus', !!m.mythicplus.enabled, false)));
  if (m.manastorm?.available) rows.push(row('Manastorm Endless', t('modules.manastormText', 'Endless runs of Manastorm rooms, with its native window in game. Every player needs the updated client files of Manastorm.'), m.worldRunning ? t('progression.stopFirst', 'Stop the server to change it: it is read when the server starts.') : loc(App.state.conf?.when?.restart), moduleSwitch('modules-manastorm', !!m.manastorm.enabled, m.worldRunning)));
  return rows.join('');
}

// own: another name, help or control for the row (the bot raids page: a difficulty made of two keys).
function settingRow(setting, own = {}) {
  const conf = App.state.conf;
  const warn = warnings(setting.key);
  const changed = own.changed ?? App.state.pending[pendingKey(setting.file, setting.key)] !== undefined;
  return `<div data-row="${esc(setting.file)}|${esc(setting.key)}" class="conf-row${changed ? ' changed' : ''}${setting.group === 'levels' && !setting.selfFoundOk && selfFoundOn() ? ' self-found-off' : ''}${settingOff(setting) ? ' conf-off' : ''}${setting.hideOff ? ' conf-hide' : ''}${setting.origin ? ` from-${setting.origin}` : ''}"${setting.offWhen ? ` data-off-file="${esc(setting.file)}" data-off-key="${esc(setting.key)}"` : ''}><div class="conf-label"><strong>${esc(own.label || loc(setting.label))}</strong>${sincePill(setting)}${originTag(setting)}<p>${esc(own.help || loc(setting.help))}</p><small class="when">${icon('refresh')}${esc(loc(conf.when?.[setting.when]))}</small><div class="conf-warn" data-warn="${esc(setting.key)}" ${warn.length ? '' : 'hidden'}>${icon('info')}<span class="conf-warn-text">${warnHtml(setting.key)}</span></div></div><div class="conf-control">${own.control || control(setting)}</div></div>`;
}

// ---------------------------------------------------------------- search in the settings
const confSearching = () => String(App.state.confSearch || '').trim().length >= 2;
// Lower case, without accents, so « experience » finds « expérience ».
const fold = text => String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function matches(words, ...texts) {
  const haystack = fold(texts.join(' '));
  return words.every(word => haystack.includes(word));
}

// The explained settings first (their name, help and key in every language), then the other keys of the files.
function searchView() {
  const conf = App.state.conf;
  const words = fold(App.state.confSearch).split(/\s+/).filter(Boolean);
  const label = setting => [setting.key, ...Object.values(setting.label || {}), ...Object.values(setting.help || {})];
  const explained = conf.settings.filter(setting => matches(words, ...label(setting)));
  const groupOf = id => conf.groups.find(group => group.id === id);
  const head = (text, count) => `<h3 class="search-head">${esc(text)}<em>${count}</em></h3>`;
  let html = head(t('conf.searchExplained', 'Settings of the launcher'), explained.length);
  html += explained.length ? explained.map(setting => `<div class="search-where">${icon(groupOf(setting.group)?.icon || 'settings')}${esc(loc(groupOf(setting.group)?.label))}</div>${settingRow(setting)}`).join('')
    : `<p class="muted">${esc(t('conf.searchNoneExplained', 'No explained setting matches: look at the keys of the files below.'))}</p>`;
  // A realm's page (0.6.4): the keys of its own files, with its values, changed here as its own.
  const index = App.state.confIndex;
  if (!index) { loadConfIndex(); return `${html}${head(t('conf.searchFiles', 'Every other key of the .conf files'), '…')}${skeleton(2)}`; }
  const curated = new Set(conf.settings.map(setting => `${setting.file}|${setting.key}`));
  const raw = index.filter(entry => !curated.has(`${entry.file}|${entry.key}`) && matches(words, entry.key, entry.description, entry.section, entry.file));
  html += head(t('conf.searchFiles', 'Every other key of the .conf files'), raw.length);
  html += raw.length ? raw.slice(0, 60).map(rawRow).join('') + (raw.length > 60 ? `<p class="muted">${esc(t('conf.searchMore', '{n} more: add a word to narrow the search.', { n: raw.length - 60 }))}</p>` : '')
    : `<p class="muted">${esc(t('conf.searchNone', 'Nothing found.'))}</p>`;
  return html;
}

// A key of a .conf file without an explanation of ours: its description from the .dist, its default, and the value.
function rawRow(entry) {
  const changed = App.state.pending[pendingKey(entry.file, entry.key)] !== undefined;
  const lockText = { secret: () => t('conf.lockedSecret', 'Database credentials: managed by the repack.'), launcher: () => t('conf.lockedLauncher', 'Written by the launcher for this realm.') }[entry.locked] || (() => t('conf.lockedRepack', 'Rewritten by the repack at every start.'));
  const locked = entry.locked ? `<small class="when">${icon('key')}${esc(lockText())}</small>` : '';
  const def = entry.default !== null && entry.default !== undefined && String(entry.default) !== String(entry.value) ? `<small class="when">${esc(t('conf.searchDefault', 'Default: {value}', { value: entry.default }))}</small>` : '';
  const setting = { ...entry, value: entry.value };
  const input = entry.locked ? `<code>${esc(entry.locked === 'secret' ? '••••' : entry.value)}</code>` : control(setting);
  return `<div class="conf-row raw${changed ? ' changed' : ''}"><div class="conf-label"><strong class="raw-key">${esc(entry.key)}</strong><span class="origin coa">${esc(entry.file)}</span>${entry.origin ? originTag(entry) : ''}${entry.description ? `<p>${esc(entry.description)}</p>` : ''}${def}${locked}</div><div class="conf-control">${input}</div></div>`;
}

let confIndexLoading = null;
function loadConfIndex() {
  if (confIndexLoading) return;
  confIndexLoading = App.api.serverSettingsIndex(confRealm()).then(list => { App.state.confIndex = list; }).catch(() => { App.state.confIndex = []; })
    .finally(() => { confIndexLoading = null; const pane = $('#conf-pane'); if (pane && confSearching()) pane.innerHTML = searchView(); });
}

// Where a value of a realm comes from: Conquest of Azeroth, the realm itself (back to CoA in one click), or its mode.
function originTag(setting) {
  if (!setting.origin) return '';
  // Dungeon Clear on Wildcard and Reborn (0.6.3): free to switch, said experimental there.
  if (setting.experimental) return `${originTag({ ...setting, experimental: false })}<span class="origin experimental">${icon('info')}${esc(t('realms.experimentalType', 'Experimental on this realm type'))}</span>`;
  // Named after the realm (Wildcard, Reborn…): « game mode » alone was read as the Modules tab.
  if (setting.origin === 'mode') {
    const realm = App.state.conf?.realm?.name || confRealm();
    return `<span class="origin mode" title="${esc(t('realms.fromRulesHint', 'This realm cannot change it: its rules set this value. It is not a choice of the Modules tab.'))}">${icon('key')}${esc(t('realms.fromRules', 'Locked by the rules of {realm}', { realm }))}</span>`;
  }
  if (setting.origin === 'own') return `<span class="origin own">${esc(t('realms.fromRealm', 'This realm only'))}<button class="link-button" data-action="conf-reset" data-file="${esc(setting.file)}" data-key="${esc(setting.key)}">${icon('refresh')}${esc(t('realms.backToCoa', 'As CoA ({value})', { value: setting.coaValue }))}</button></span>`;
  return `<span class="origin coa">${esc(t('realms.fromCoa', 'As CoA'))}</span>`;
}

// The list of tabs scrolls by itself: every redraw makes a new one, put back where it was. A tab opened from elsewhere
// (a link, the wizard) is brought into view.
const navAt = { top: 0, group: '' };
document.addEventListener('scroll', event => { if (event.target.id === 'conf-nav') navAt.top = event.target.scrollTop; }, true);
function placeNav() {
  const nav = $('#conf-nav');
  if (!nav) return;
  nav.scrollTop = navAt.top;
  if (navAt.group === App.state.confGroup) return;
  navAt.group = App.state.confGroup;
  const tab = nav.querySelector('.conf-tab.active')?.getBoundingClientRect(), box = nav.getBoundingClientRect();
  if (tab && (tab.top < box.top || tab.bottom > box.bottom)) nav.scrollTop += tab.top - box.top - box.height / 2;
}

function patchConfBar() {
  const holder = document.createElement('div');
  holder.innerHTML = settingsView();
  $('#conf-bar')?.replaceWith(holder.querySelector('#conf-bar'));
  $('#conf-nav')?.replaceWith(holder.querySelector('#conf-nav'));
  placeNav();
  for (const element of $$('[data-warn]')) {
    const list = warnings(element.dataset.warn);
    element.hidden = !list.length;
    element.querySelector('.conf-warn-text').innerHTML = warnHtml(element.dataset.warn);
  }
}

document.addEventListener('input', event => {
  const target = event.target;
  if (target.id === 'conf-search') {
    App.state.confSearch = target.value;
    const pane = $('#conf-pane');
    if (pane) pane.innerHTML = confSearching() ? searchView() : App.state.confBody || '';
    $$('.conf-tab').forEach(tab => tab.classList.toggle('active', !confSearching() && tab.dataset.id === App.state.confGroup));
    return;
  }
  if (target.id === 'upgrade-folder') App.state.upgradeFolder = target.value;
  if (target.id === 'with-bots') App.state.withBots = target.checked;
  if (target.dataset?.damage) { damageInput(target); return; }
  if (target.dataset?.threat) { threatInput(target); return; }
  if (!target.dataset?.confKey) return;
  const { confFile: file, confKey: key, confKind: kind } = target.dataset;
  const value = target.type === 'checkbox' ? (target.checked ? '1' : '0') : target.value;
  if (target.type === 'range') { const out = target.parentElement?.querySelector('output'); if (out) out.textContent = out.textContent.replace(/^-?\d+/, value); }
  const setting = App.state.conf.settings.find(item => item.file === file && item.key === key) || App.state.confIndex?.find(item => item.file === file && item.key === key) || { value: '' };
  const id = pendingKey(file, key);
  if (String(value).trim() === String(setting.value).trim()) delete App.state.pending[id];
  else App.state.pending[id] = { file, key, value, kind };
  target.closest('.conf-row')?.classList.toggle('changed', App.state.pending[id] !== undefined);
  patchBotRaids();
  for (const row of $$('[data-off-key]')) {
    const other = App.state.conf.settings.find(item => item.file === row.dataset.offFile && item.key === row.dataset.offKey);
    if (other) row.classList.toggle('conf-off', settingOff(other));
  }
  patchConfBar();
});

// ---------------------------------------------------------------- page
App.pages.server = {
  render() {
    const s = App.state;
    const info = s.server;
    if (!info) return `<div class="page server">${skeleton(6)}</div>`;
    if (info.error) return `<div class="page server">${emptyState('warning', t('server.error', 'The server panel is unavailable'), info.error)}</div>`;
    if (!info.path && s.srvTab !== 'install') s.srvTab = 'install';
    const tabs = `<nav class="subtabs">${SRV_TABS.filter(([id]) => id !== 'settings' || info.path).map(([id, iconName, key, fallback]) => `<button class="subtab${s.srvTab === id ? ' active' : ''}" data-action="srv-tab" data-id="${id}" ${!info.path && id !== 'install' ? 'disabled' : ''}>${icon(iconName)}<span>${esc(t(key, fallback))}</span>${id === 'settings' && Object.keys(s.pending).length ? `<em>${Object.keys(s.pending).length}</em>` : ''}${id === 'settings' && (isNew('settings') || isNew('wizard') || isNew('damage') || isNew('progression')) ? newDot() : ''}${(id === 'upgrade' && s.updates.core) || (id === 'install' && s.updates.bots) ? '<i class="dot"></i>' : ''}</button>`).join('')}</nav>`;
    const view = { services: servicesView, install: installView, backups: backupsView, upgrade: upgradeView, modules: modulesView, settings: settingsView }[s.srvTab];
    return `<div class="page server"><div class="page-head"><div><span class="eyebrow">${esc(t('server.eyebrow', 'On this PC'))}</span><h1>${esc(App.state.srvTab === 'settings' ? t('server.settingsTitle', 'Server settings') : t('server.title', 'Local server'))}</h1></div></div>${updateBanner()}<div class="srv-tabs-row">${tabs}${s.srvTab === 'settings' && info.path && App.state.conf && !App.state.conf.error ? realmPicker(App.state.conf.realm?.key || 'coa', 'conf-realm') : ''}</div><div class="srv-body">${view(info)}</div></div>`;
  },
  mount() { if (!App.state.server) loadServer(); placeNav(); },
};

// Says what is new and leads to the sub-tab that installs it.
function updateBanner() {
  const { core, bots } = App.state.updates;
  const rows = [];
  if (core) rows.push(`<div class="update-banner"><i class="dot"></i><span>${esc(t('updates.core', 'New server version available: {version}', { version: core }))}</span><button class="button primary small" data-action="srv-tab" data-id="upgrade">${esc(t('updates.see', 'See'))}</button></div>`);
  if (bots) rows.push(`<div class="update-banner"><i class="dot"></i><span>${esc(t('updates.bots', 'New bots version available: {version}', { version: bots }))}</span><button class="button primary small" data-action="srv-tab" data-id="install">${esc(t('updates.see', 'See'))}</button></div>`);
  return rows.join('');
}

// Live updates redraw only what changed, never a form being typed in.
function patchServer() {
  if (App.state.tab !== 'server' || $('#dialog').open) return;
  if (['services', 'install'].includes(App.state.srvTab) && !$('#ga-name:focus, #ga-password:focus')) App.refresh('server');
}

async function checkServer(force = false, quiet = false) {
  const result = await App.api.checkServer(force);
  if (result.disabled) return result;
  App.state.serverCheck = result;
  refreshUpdates();
  if (!quiet && !result.needsUpdate) toast(t('server.upToDate', 'Up to date'), 'success');
  App.refresh('server');
  return result;
}

async function updateServer(force = false) {
  const info = App.state.server;
  const check = await checkServer(force, true);
  if (!check.needsUpdate && info.installed) { toast(t('server.upToDate', 'Up to date'), 'success'); return; }
  const ok = await confirmDialog({
    title: info.installed ? t('server.updateTitle', 'Update the server to {version}?', { version: check.version }) : t('server.installTitle', 'Install the server {version}?', { version: check.version }),
    body: esc(t('server.updateBody', '{files} files ({size}) are downloaded, verified and installed. Your database and settings are kept.', { files: formatNumber(check.files), size: formatBytes(check.bytes) })),
    confirm: t('play.apply', 'Download and install'),
  });
  if (!ok) return;
  // A first install brings the bots too unless the player unticked them.
  const withBots = !info.installed && info.bots && App.state.withBots !== false;
  App.state.server = await App.api.updateServer(force);
  App.state.serverCheck = { ...check, needsUpdate: false };
  refreshUpdates();
  toast(t('server.updated', 'Server files are ready.'), 'success');
  App.refresh('server');
  App.state.verify = null;
  if (withBots && App.state.server.installed && !App.state.server.bots?.installed) {
    try { await installBotsNow(); }
    catch (error) { App.state.botsError = translateError(error.message); App.refresh('server'); throw error; }
  }
}

async function installBotsNow() {
  App.state.upgradeLog = [];
  App.state.botsError = '';
  App.state.server.bots.installing = true;
  App.refresh('server');
  try { App.state.server = await App.api.installBots(); }
  finally { if (App.state.server.bots) App.state.server.bots.installing = false; }
  App.state.botsCheck = null;
  refreshUpdates();
  if (App.state.server.addonInstalled) { toast(t('bots.addonInstalled', '{name} is installed in your game.', { name: App.state.server.addonInstalled }), 'success'); loadAddons(); }
  toast(t('bots.done', 'The bots are ready. Start the server to meet them.'), 'success');
  App.refresh('server');
  if (App.state.verify && typeof runVerify === 'function') runVerify(false);
}

// What an account may do (accounts.cjs), from the lowest rights. The choice outlives the redraws of the page.
const accountLevels = () => [
  [t('accounts.player', 'Player'), t('accounts.playerAbout', 'Plays. No command of the game masters, no dashboard.')],
  [t('accounts.moderator', 'Moderator (1)'), t('accounts.moderatorAbout', 'GM mode, and goes anywhere or to any player. No dashboard.')],
  [t('accounts.gm', 'Game master (2)'), t('accounts.gmAbout', 'Also gives items, money and levels, kicks and bans. Can log in to the dashboard.')],
  [t('accounts.admin', 'Administrator (3)'), t('accounts.adminAbout', 'Everything: the rights of the accounts, stopping and restarting the server. Can log in to the dashboard. For you only.')],
];
const levelOptions = level => accountLevels().map(([name], value) => `<option value="${value}" ${value === level ? 'selected' : ''}>${esc(name)}</option>`).join('');
// The answer is said in the form for 20 s: a message over the page would hide its buttons.
function accountSay(text = '', ok = false) {
  App.state.accountSaid = text ? { text, ok, until: Date.now() + 20000 } : null;
  const rights = document.querySelector('.ga-rights');
  if (rights) rights.outerHTML = accountRights();
}
function accountRights() {
  const level = App.state.accountLevel || 0;
  const said = App.state.accountSaid?.until > Date.now() ? App.state.accountSaid : null;
  return `<label class="ga-rights"><select id="ga-level" data-account-new aria-label="${esc(t('accounts.rights', 'Rights'))}">${levelOptions(level)}</select><small class="muted">${esc(accountLevels()[level][1])}</small>${said ? `<small class="ga-said ${said.ok ? 'ok' : 'bad'}" role="status">${esc(said.text)}</small>` : ''}</label>`;
}
function accountsDialog(list) {
  const rows = list.map(item => `<div class="account-row"><strong>${esc(item.name)}</strong><select data-account="${esc(item.name)}" data-now="${item.level}" aria-label="${esc(item.name)}">${levelOptions(item.level)}</select><button class="button primary small" data-action="account-apply" disabled>${esc(t('accounts.apply', 'Apply'))}</button></div>`).join('');
  dialog.open(`${dialog.header(t('accounts.title', 'Rights of the accounts'), t('accounts.hint', 'On every realm of this server. A player already in the game must log in again.'))}<div class="dialog-content"><div class="account-list">${rows || `<p class="muted">${esc(t('accounts.none', 'No account yet: create one first.'))}</p>`}</div><ul class="muted small">${accountLevels().map(([name, about]) => `<li><strong>${esc(name)}</strong> : ${esc(about)}</li>`).join('')}</ul></div>`);
}
document.addEventListener('change', event => {
  const select = event.target;
  if (select.matches?.('[data-account-new]')) {
    App.state.accountLevel = Number(select.value);
    select.nextElementSibling.textContent = accountLevels()[App.state.accountLevel][1];
  // Rights are only given by the button: the keyboard goes through every level of the list.
  } else if (select.matches?.('[data-account]')) select.nextElementSibling.disabled = select.value === select.dataset.now;
});

document.addEventListener('submit', event => {
  const form = event.target;
  if (form.id !== 'game-account' && form.id !== 'home-account') return;
  event.preventDefault();
  const button = form.querySelector('[type=submit]');
  const [nameInput, passwordInput] = form.querySelectorAll('input');
  guard(async () => {
    const name = nameInput.value.trim();
    const password = passwordInput.value;
    accountSay();
    try { await App.api.createGameAccount(name, password, App.state.accountLevel || 0); }
    catch (error) { accountSay(translateError(error.message)); return; }
    const rights = accountLevels()[App.state.accountLevel || 0][0];
    App.state.accountLevel = 0;
    // The fields may have been drawn again meanwhile, or the next account may already be being typed.
    const [nameNow, passwordNow] = document.querySelectorAll(`#${form.id} input`);
    if (nameNow?.value.trim() === name) { passwordNow.value = ''; if (form.id === 'home-account') nameNow.value = ''; }
    accountSay(t('accounts.changed', '{name}: {rights}.', { name: name.toUpperCase(), rights }), true);
  }, button);
});

Object.assign(App.actions, {
  'account-apply': button => guard(async () => {
    const select = button.previousElementSibling;
    const name = select.dataset.account;
    select.disabled = true;
    try {
      const list = await App.api.setAccountLevel(name, select.value);
      select.dataset.now = select.value = list.find(item => item.name === name).level;
      toast(t('accounts.changed', '{name}: {rights}.', { name, rights: accountLevels()[select.value][0] }), 'success');
    } finally { select.disabled = false; }
  }, button).then(() => { const select = button.previousElementSibling; button.disabled = select.value === select.dataset.now; }),
  'accounts-open': button => guard(async () => accountsDialog(await App.api.gameAccounts()), button),
  // An existing account gets the password typed in the form (the console's account set password).
  'account-password': button => guard(async () => {
    const name = $('#ga-name').value.trim();
    const output = await App.api.setAccountPassword(name, $('#ga-password').value);
    $('#ga-password').value = '';
    toast(output || t('server.passwordChanged', 'New password for {name}.', { name: name.toUpperCase() }), 'success');
  }, button),

  'conf-group': button => { App.state.confGroup = button.dataset.id; if (button.dataset.id === 'damage') markSeen('damage'); if (button.dataset.id === 'progression') markSeen('progression'); if (button.dataset.id === 'progression') App.api.modulesStatus().then(m => { App.state.modules = m; App.refresh('server'); }, () => {}); App.state.confSearch = ''; App.refresh('server'); $('#view')?.scrollTo({ top: 0 }); },
  'srv-tab': button => guard(async () => {
    if (button.dataset.id === 'settings') markSeen('settings');
    const s = App.state;
    if (s.srvTab === 'settings' && button.dataset.id !== 'settings' && Object.keys(s.pending).length && !(await confirmDialog({ title: t('conf.unsaved', 'Unsaved changes'), body: esc(t('conf.unsavedBody', 'Discard the changes that are not saved?')), confirm: t('conf.discard', 'Discard'), danger: true }))) return;
    if (button.dataset.id !== 'settings') s.pending = {};
    s.srvTab = button.dataset.id;
    if (s.tab !== 'server') App.go('server'); else App.refresh('server');
    loadServerTab(true);
  }),
  'service-start': button => guard(async () => { App.state.server = await App.api.startService(button.dataset.id); App.refresh('server'); probeRealm(); }, button),
  'service-stop': button => guard(async () => { App.state.server = await App.api.stopService(button.dataset.id); App.refresh('server'); }, button),
  'service-start-all': button => guard(async () => {
    // Starting the server takes a while (with realms: MySQL, their worlds, then the login): the home page says so meanwhile.
    App.state.startingAll = true;
    App.state.startFailed = '';
    App.render();
    // A failed start stays said on the home page (a toast goes after a few seconds) until the next start.
    try { App.state.server = await App.api.startService('all'); }
    catch (error) { App.state.startFailed = String(error?.message || error); throw error; }
    finally { App.state.startingAll = false; App.render(); if (typeof loadRealms === 'function') loadRealms(); }
    App.refresh('server');
    toast(t('server.allGood', 'Everything is running'), 'success');
    probeRealm();
  }, button),
  'service-stop-all': button => guard(async () => {
    App.state.stoppingAll = true;
    App.render();
    try { App.state.server = await App.api.stopService('all'); }
    finally { App.state.stoppingAll = false; App.render(); if (typeof loadRealms === 'function') loadRealms(); }
  }, button),
  'ports-scan': button => guard(async () => {
    try { App.state.portScan = await App.api.portScan(); }
    catch (error) { App.state.portScan = { ports: [], error: String(error?.message || error) }; }
    App.refresh('server');
  }, button),
  'console-own': button => guard(async () => {
    if (!await confirmDialog({
      title: t('server.console.ownTitle', 'Give the console its own account?'),
      body: esc(t('server.console.ownBody', 'The launcher creates the administrator account {name}, usable from this PC only, with a random password, and writes them in Settings\\repack.json. Your own accounts and LOCAL are not changed.', { name: 'SQUIDCONSOLE' })),
      confirm: t('server.console.ownConfirm', 'Create it'),
    })) return;
    App.state.consoleAccount = await App.api.consoleOwn();
    toast(t('server.console.done', 'The world console has its own account now.'), 'success');
    App.refresh('server');
  }, button),
  'port-kill': button => guard(async () => {
    const port = Number(button.dataset.port);
    const row = (App.state.portScan?.ports || []).find(item => item.port === port);
    const name = row?.file || t('server.ports.pid', 'process {pid}', { pid: button.dataset.pid });
    if (!await confirmDialog({
      title: t('server.ports.endTitle', 'End the program on port {port}?', { port }),
      body: esc(t('server.ports.endBody', '{name} is closed at once: what it has not saved is lost.', { name })),
      confirm: t('server.ports.end', 'End it'),
      danger: true,
    })) return;
    await App.api.portKill(port, Number(button.dataset.pid));
    toast(t('server.ports.ended', 'Port {port} is free again.', { port }), 'success');
    App.state.portScan = await App.api.portScan().catch(error => ({ ports: [], error: String(error?.message || error) }));
    App.state.server = await App.api.serverInfo().catch(() => App.state.server);
    App.refresh('server');
  }, button),
  'service-log': button => guard(async () => {
    const text = await App.api.serviceLog(button.dataset.id);
    dialog.open(`${dialog.header(t('server.logOf', 'Log: {name}', { name: button.dataset.id }))}<div class="dialog-content"><pre class="log">${esc(text || t('server.noLog', 'Nothing logged yet.'))}</pre></div>`, 'wide');
    const pre = $('#dialog .log');
    if (pre) pre.scrollTop = pre.scrollHeight;
  }, button),
  'modules-squidbots': button => guard(async () => {
    App.state.modules = await App.api.modulesSquidbots(button.dataset.on !== '1');
    App.state.server = await App.api.serverInfo().catch(() => App.state.server);
    App.render();
  }, button),
  'modules-multirace': button => guard(async () => {
    const on = button.dataset.on !== '1';
    let body;
    // The repack's own switch says first what it would do (nothing written): the characters that change race.
    const plan = await App.api.modulesMultiracePlan(on).catch(() => null);
    const moved = plan?.characters || [];
    const back = plan?.restored || [];
    const list = items => `<ul class="notes small">${items.slice(0, 12).map(item => `<li>${esc(item)}</li>`).join('')}${items.length > 12 ? `<li>… +${items.length - 12}</li>` : ''}</ul>`;
    if (on) {
      body = esc(t('modules.onBody', 'The added races are switched on and the random bots recreated with every race at the next start (a few minutes). Every player needs the patched game client, or their game crashes when it meets an added race.'));
      if (back.length) body += ` <strong>${esc(t('modules.onPlayers', '{n} character(s) of players get their race and look back.', { n: back.length }))}</strong>${list(back.map(item => item.name))}`;
    } else if (plan) {
      body = esc(t('modules.offBodyScript', 'The added races are switched off and the random bots recreated without them at the next start.'));
      if (moved.length) body += ` <strong>${esc(t('modules.offMoved', '{n} character(s) of players change race (a base race of their side) and choose their look at their next login. Their race comes back when Multirace is switched on again.', { n: moved.length }))}</strong>${list(moved.map(item => `${item.name}: ${raceName(item.from)} → ${raceName(item.to)}`))}`;
    } else {
      const count = await App.api.modulesCustomCharacters();
      body = esc(t('modules.offBody', 'The added races are switched off and the random bots recreated without them at the next start. Characters of players are never changed.'))
        + (count ? ` <strong>${esc(t('modules.offPlayers', '{n} character(s) of players use an added race: they cannot log in while Multirace is off.', { n: count }))}</strong>` : '');
    }
    if (!await confirmDialog({ title: on ? t('modules.onTitle', 'Switch Multirace on?') : t('modules.offTitle', 'Switch Multirace off?'), body, confirm: on ? t('modules.on', 'Switch on') : t('modules.off', 'Switch off'), danger: !on })) return;
    toast(t('modules.working', 'Switching… the random bots are being recreated.'));
    App.state.modules = await App.api.modulesMultirace({ on, bots: true });
    toast(on ? t('modules.onDone', 'Multirace is on. Start the server: the bots are recreated with every race.') : t('modules.offDone', 'Multirace is off. Start the server: the bots are recreated without the added races.'), 'success');
    App.render();
  }, button),
  'source-link': button => guard(() => App.api.openSource(button.dataset.id)),
  'ach-clean': button => guard(async () => {
    if (!await confirmDialog({ title: t('ach.confirmTitle', 'Clean the achievements of the bots?'), body: esc(t('ach.confirmBody', 'The server must be stopped. The achievement tables of every realm are saved in Backups, then the achievement progress of the random bots is deleted. Your characters keep theirs. A few minutes on a big server.')), confirm: t('ach.button', 'Clean') })) return;
    const release = holdDialog(t('ach.running', 'Cleaning the achievements of the bots'), t('ach.runningBody', 'Saving, then deleting by batches. Keep the launcher open.'));
    let done;
    try { done = await App.api.achievementsClean(); } finally { release(); }
    toast(t('ach.done', '{n} rows of bots deleted. A backup of the tables is in Backups.', { n: done.reduce((sum, item) => sum + item.deleted, 0).toLocaleString() }), 'success');
    App.state.achSize = await App.api.achievementsSize().catch(() => null);
    App.refresh('server');
  }, button),
  'modules-enchanter': button => guard(async () => {
    App.state.modules = await App.api.modulesEnchanter(button.dataset.on !== '1');
    toast(t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success');
    App.render();
  }, button),
  'modules-dungeon': button => guard(async () => {
    App.state.modules = await App.api.modulesDungeon(button.dataset.on !== '1');
    toast(t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success');
    App.render();
  }, button),
  'modules-ahbot': button => guard(async () => {
    App.state.modules = await App.api.modulesAhbot(button.dataset.on !== '1');
    toast(t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success');
    App.render();
  }, button),
  // Only the bot's auctions go; players who had bid on them get their money back (done by the server).
  'ahbot-settings': button => guard(() => ahbotDialog(button.dataset.key || ''), button),
  'modules-ahbot-empty': button => guard(async () => {
    if (!await confirmDialog({ title: t('modules.ahbotEmptyTitle', 'Empty the auction house?'), body: esc(t('modules.ahbotEmptyBody', 'Every auction of the bot is removed and the players who bid on them get their money back. Auctions of real players are not touched.')), confirm: t('modules.ahbotEmpty', 'Empty the auction house'), danger: true })) return;
    await App.api.modulesAhbotEmpty();
    toast(t('modules.ahbotEmptied', 'The auctions of the bot were removed.'), 'success');
  }, button),
  'modules-manastorm': button => guard(async () => {
    const on = button.dataset.on !== '1';
    // Switching it on always says first that every player needs the client files.
    if (on && !await manastormClientDialog(true)) return;
    App.state.modules = await App.api.modulesManastorm(on);
    toast(t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success');
    App.render();
  }, button),
  'manastorm-files': () => manastormClientDialog(false),
  'progression-mythicplus': button => guard(async () => {
    const result = await App.api.modulesMythicPlus(button.dataset.on !== '1');
    App.state.modules = result;
    toast(result.reloaded ? t('conf.reloaded', 'Applied at once: the server read its settings again.') : t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success');
    App.render();
  }, button),
  'modules-dawnrise': button => guard(async () => {
    const on = button.dataset.on !== '1';
    if (!await confirmDialog({ title: on ? t('modules.dawnriseOnTitle', 'Add Dawnrise Island to the world?') : t('modules.dawnriseOffTitle', 'Remove Dawnrise Island?'), body: esc(on ? t('modules.dawnriseOnBody', 'A backup of the databases is made, then the island is added to the world. It opens at the next start of the server.') : t('modules.dawnriseOffBody', 'A backup of the databases is made, every character left on the island goes back to its hearthstone, then the island is removed. Nothing else in the world changes.')), confirm: on ? t('modules.dawnriseOn', 'Add the island') : t('modules.dawnriseOff', 'Remove the island') })) return;
    await dawnriseSwitch(on);
  }, button),
  'dawnrise-update': button => guard(async () => {
    const next = App.state.modules?.dawnrise?.download;
    if (!next || !await confirmDialog({ title: t('modules.dawnriseUpdateTitle', 'Update Dawnrise Island to {version}?', { version: next.version }), body: esc(t('modules.dawnriseUpdateBody', 'A backup of the databases is made, the island of the current version is removed, then the new one is added. If it fails, the current one is put back.')), confirm: t('modules.dawnriseUpdate', 'Update the island to {version}', { version: next.version }) })) return;
    const release = holdDialog(t('modules.dawnrise', 'Dawnrise Island'), t('modules.dawnriseWorking', 'Backup, then the databases: a few minutes. Keep the launcher open.'));
    try { App.state.modules = await App.api.modulesDawnrise(true); } finally { release(); }
    toast(t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success');
    App.render();
  }, button),
  'dawnrise-client': button => guard(async () => {
    App.state.modules = await App.api.modulesDawnriseClient();
    if (App.state.modules?.dawnrise?.client === 'yes') toast(t('modules.dawnriseClientDone', 'Done: the two files of Dawnrise are in your game.'), 'success');
    App.render();
  }, button),
  'modules-rotation': button => guard(async () => {
    App.state.modules = await App.api.modulesRotation(button.dataset.on !== '1');
    toast(t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success');
    App.render();
  }, button),
  'modules-client': button => guard(async () => {
    const on = button.dataset.on === '1';
    if (!on && !await confirmDialog({ title: t('modules.clientOffTitle', 'Switch the race patch off in your game?'), body: esc(t('modules.clientOffBody', 'Its files are renamed to .disabled (nothing is deleted). Do it to play on a server without the added races; switch it back on at any time.')) + `<br><small class="muted">${esc((App.state.modules?.multirace?.client?.active || []).join(', '))}</small>`, confirm: t('modules.clientOff', 'Switch it off in my game') })) return;
    App.state.modules = await App.api.modulesClientPatch(on);
    App.render();
  }, button),
  'open-logs': button => guard(() => App.api.openLogs(), button),
  'purge-bots': button => guard(async () => {
    if (!await confirmDialog({ title: t('server.purgeTitle', 'Recreate the random bots?'), body: esc(t('server.purgeBody', 'Every random bot is deleted and created again at the next start. Your own characters are not touched.')), confirm: t('server.purge', 'Recreate the bots'), danger: true })) return;
    const release = holdDialog(t('server.purgingTitle', 'Recreating the bots'), t('server.purgingBody', 'The server starts, deletes the random bots and stops by itself: a few minutes. Keep the launcher open.'));
    try { await App.api.purgeBots(); } finally { release(); }
    toast(t('server.purged', 'Random bots deleted. They come back at the next start.'), 'success');
  }, button),
  'server-choose': button => guard(async () => { const info = await App.api.chooseServer(); if (info) { Object.assign(App.state, { server: info, serverCheck: null, botsCheck: null, conf: null, backups: null, upgrade: null, verify: null, network: null, botsError: '', pending: {} }); App.refresh('server'); if (info.installed) checkServer(false, true).catch(() => {}); App.reloadAll(); } }, button),
  'server-folder': () => guard(() => App.api.openServerFolder()),
  'server-update': button => guard(() => updateServer(false), button),
  'server-check': button => guard(() => checkServer(false), button),
  'server-repair': button => guard(async () => { const result = await checkServer(true, true); if (result.needsUpdate) await updateServer(true); else toast(t('play.nothingToRepair', 'Every file checked: nothing to repair.'), 'success'); }, button),
  'server-pause': () => App.api.pauseServer(),
  'bots-check': button => guard(async () => { App.state.botsCheck = await App.api.checkBots(false); refreshUpdates(); if (!App.state.botsCheck.needsUpdate) toast(t('server.upToDate', 'Up to date'), 'success'); App.refresh('server'); }, button),
  'bots-install': button => guard(async () => {
    const b = App.state.server.bots;
    // The bot installer needs the worldserver stopped: offer to stop the server, and start it again after.
    const running = worldRunning(App.state.server);
    if (!await confirmDialog({
      title: b.installed ? t('bots.reinstallTitle', 'Update the bots?') : t('bots.installTitle', 'Install {name}?', { name: b.name }),
      body: esc(running ? t('bots.installRunning', 'The server is running: it is stopped first, the bots are updated, then the server starts again. Players online are disconnected for a few minutes. Your bot settings are kept.') : t('bots.installBody2', 'The installer of the bots shipped with the repack prepares the bot database. The worldserver must be stopped. Your bot settings are kept.')),
      confirm: running ? t('bots.stopAndGo', 'Stop the server and update') : t('bots.go', 'Go'),
    })) return;
    if (running) {
      toast(t('server.stoppingAll', 'Stopping the server…'));
      App.state.server = await App.api.stopService('all');
      App.refresh('server');
    }
    await installBotsNow();
    if (running) {
      toast(t('bots.restarting', 'Bots updated: starting the server again…'));
      App.state.server = await App.api.startService('all');
      App.refresh('server');
      toast(t('server.allGood', 'Everything is running'), 'success');
    }
    App.go('home');
  }, button),
  'backup-create': button => guard(async () => { const meta = await App.api.createBackup({ includeWorld: $('#backup-world')?.checked === true }); App.state.task = null; toast(t('backup.done', 'Backup saved ({size}).', { size: formatBytes(meta.size) }), 'success'); await loadBackups(); }, button),
  'backup-restore': button => guard(async () => {
    const running = await App.api.worldsUp();
    const body = running ? t('backup.restoreStops', 'Accounts, characters and bots go back to this date. The server and its realms are stopped first, and stay stopped. The current state is saved just before.')
      : t('backup.restoreBody2', 'Accounts, characters and bots go back to this date. The current state is saved just before.');
    if (!await confirmDialog({ title: t('backup.restoreTitle', 'Restore this backup?'), body: esc(body), confirm: running ? t('backup.stopRestore', 'Stop and restore') : t('common.restore', 'Restore'), danger: true })) return;
    const result = await App.api.restoreBackup(button.dataset.name, running);
    App.state.task = null;
    toast(t('backup.restored', 'Backup restored. The state before is in {name}.', { name: result.safety }), 'success');
    await loadBackups();
  }, button),
  'backup-remove': button => guard(async () => {
    if (!await confirmDialog({ title: t('backup.removeTitle', 'Delete this backup?'), body: esc(button.dataset.name), confirm: t('common.remove', 'Remove'), danger: true })) return;
    await App.api.removeBackup(button.dataset.name);
    await loadBackups();
  }, button),
  'play-remove': button => guard(async () => {
    const { backup, name, size } = button.dataset;
    if (!await confirmDialog({ title: t('playSaved.removeTitle', 'Delete this saved play?'), body: `${esc(t('playSaved.removeBody', 'What was played after the undone update ({size}) is deleted for good: it cannot be brought back.', { size }))}<br><small class="muted">${esc(backup)}\\${esc(name)}</small>`, confirm: t('common.remove', 'Remove'), danger: true })) return;
    const result = await App.api.updateRemovePlay(backup, name);
    toast(t('playSaved.removed', 'Deleted: {size} freed.', { size: formatBytes(result?.bytes || 0) }), 'success');
    await loadBackups();
  }, button),
  'backup-folder': () => guard(() => App.api.openBackupsFolder()),
  'upgrade-pick': button => guard(async () => { const found = await App.api.chooseUpgradeFolder('new'); if (found) { App.state.upgradeFolder = found.path; App.refresh('server'); } }, button),
  'upgrade-run': button => guard(async () => {
    const s = App.state;
    const folder = ($('#upgrade-folder')?.value || '').trim();
    if (!folder) { toast(t('upgrade.chooseFolder', 'Choose a folder for the new version.')); return; }
    const options = { folder, migrate: $('#upgrade-migrate')?.checked !== false, bots: $('#upgrade-bots') ? $('#upgrade-bots').checked : false };
    if (!await confirmDialog({ title: t('upgrade.confirmTitle', 'Move to {version}?', { version: s.upgrade.release.version }), body: esc(t('upgrade.confirmBody', 'The server stops, the new version ({size}) is installed in {folder}, then your players are copied into it. Your current folder stays as it is.', { size: formatBytes(s.upgrade.release.bytes), folder })), confirm: t('upgrade.start', 'Start') })) return;
    s.upgradeLog = [];
    s.upgradeRunning = true;
    App.refresh('server');
    const result = await App.api.runUpgrade(options);
    Object.assign(s, { server: result.info, serverCheck: null, botsCheck: null, upgrade: null, upgradeFolder: '', conf: null, realmQuick: {}, backups: null, verify: null, network: null });
    for (const warning of result.warnings) appendLog(`! ${warning}`);
    toast(t('upgrade.done', 'Done. Start the server to play on the new version.'), 'success');
    refreshUpdates();
    await loadUpgrade();
  }, button),
  'upgrade-cancel': () => guard(() => App.api.cancelUpgrade()),
  'upgrade-revert': button => guard(async () => {
    if (!await confirmDialog({ title: t('upgrade.revertTitle', 'Go back to the previous version?'), body: esc(t('upgrade.revertBody', 'The launcher uses the previous folder again, with its database as it was before the move. What players did since then stays in the new folder.')), confirm: t('upgrade.revert', 'Go back to it') })) return;
    Object.assign(App.state, { server: await App.api.revertUpgrade(), serverCheck: null, upgrade: null, conf: null, realmQuick: {}, backups: null, verify: null, network: null });
    toast(t('upgrade.reverted', 'Back on the previous version.'), 'success');
    if (App.state.tab === 'verify') { Object.assign(App.state, { reinstall: null, reinstallDone: false }); await App.reloadAll(); return; }
    refreshUpdates();
    await loadUpgrade();
  }, button),
  'import-pick': button => guard(async () => { const found = await App.api.chooseUpgradeFolder('old'); if (found) { App.state.oldRepack = found; App.state.oldCheck = null; App.refresh('server'); } }, button),
  'import-check': button => guard(async () => { App.state.upgradeLog = []; const result = await App.api.migrateFrom({ from: App.state.oldRepack.path, check: true }); App.state.oldCheck = result.summary; App.refresh('server'); }, button),
  'import-run': button => guard(async () => {
    const replacing = App.state.oldCheck?.new?.characters > 0;
    if (!await confirmDialog({ title: t('import.confirmTitle', 'Copy the players of the old server?'), body: esc(replacing ? t('import.replace', 'This server already has {n} characters: they are REPLACED by the old ones (a backup is made first).', { n: App.state.oldCheck.new.characters }) : t('import.body', 'Accounts, characters and bots are copied into this server. A backup of this server is made first.')), confirm: t('import.run', 'Copy into this server'), danger: replacing })) return;
    App.state.upgradeLog = [];
    const result = await App.api.migrateFrom({ from: App.state.oldRepack.path, force: replacing });
    toast(t('import.done', 'Done: {accounts} accounts, {characters} characters.', { accounts: result.summary.result?.accounts ?? '?', characters: result.summary.result?.characters ?? '?' }), 'success');
    App.state.oldCheck = null;
    App.refresh('server');
  }, button),
  'conf-reset': button => guard(async () => {
    await App.api.saveServerSettings([{ file: button.dataset.file, key: button.dataset.key, reset: true }], confRealm());
    delete App.state.pending[pendingKey(button.dataset.file, button.dataset.key)];
    toast(button.dataset.removed ? t('realms.removedDone', 'Removed: the default applies again.') : t('realms.resetDone', 'Back to the value of Conquest of Azeroth.'), 'success');
    await loadConf();
  }, button),
  'conf-save': button => guard(() => saveConf(false), button),
  'conf-save-restart': button => guard(() => saveConf(true), button),
  // The fix a warning proposes: prepared like any change, nothing is written before Save.
  'conf-fix': button => {
    const setting = App.state.conf?.settings.find(item => item.key === button.dataset.fixKey);
    if (!setting) return;
    const value = button.dataset.fixValue;
    const id = pendingKey(setting.file, setting.key);
    if (String(value).trim() === String(setting.value).trim()) delete App.state.pending[id];
    else App.state.pending[id] = { file: setting.file, key: setting.key, value, kind: setting.kind };
    App.refresh('server');
  },
  'conf-discard': () => { App.state.pending = {}; App.state.packPrepared = null; App.state.packUndoPrepared = null; App.refresh('server'); },
  // A Living world pack: its values are prepared like a recipe; nothing is written before Save.
  'pack-prepare': button => {
    const conf = App.state.conf;
    const pack = conf.packs?.find(item => item.id === button.dataset.id);
    if (!pack) return;
    const previous = [];
    for (const [key, value] of Object.entries(pack.changes)) {
      const setting = conf.settings.find(item => item.key === key);
      if (setting && String(setting.value).trim() !== value) previous.push({ file: setting.file, key, value: String(setting.value).trim() });
    }
    App.state.packPrepared = { id: pack.id, target: packTarget(), previous, changes: pack.changes };
    App.state.packUndoPrepared = null;
    prepareRecipe(pack);
  },
  // Back to the values the pack replaced, prepared the same way.
  'pack-undo': () => {
    const undo = App.state.conf.packUndo?.[packTarget()];
    if (!undo) return;
    App.state.packUndoPrepared = { target: packTarget(), previous: undo.previous };
    App.state.packPrepared = null;
    prepareRecipe({ title: { en: t('pack.undoTitle', 'The values before the pack') }, changes: Object.fromEntries(undo.previous.map(item => [item.key, item.value])) });
  },
  'conf-history': button => guard(async () => {
    const list = await App.api.serverSettingsBackups();
    const when = id => { const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(id); return m ? formatDate(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`, true) : id; };
    dialog.open(`${dialog.header(t('conf.history', 'History'), t('conf.historySub', 'A copy of each file is kept before every change'))}<div class="dialog-content">${list.length ? `<div class="history-list">${list.map(item => `<div class="history-row"><div><strong>${esc(when(item.id))}</strong><small>${esc(item.files.map(file => file.split('/').pop()).join(', '))}</small></div><button class="button ghost small" data-action="conf-restore" data-id="${esc(item.id)}">${esc(t('conf.putBack', 'Put back'))}</button></div>`).join('')}</div>` : emptyState('book', t('conf.noHistory', 'No change yet'), '')}</div>`, 'wide');
  }, button),
  'conf-restore': button => guard(async () => { await App.api.restoreServerSettings(button.dataset.id); dialog.close(); App.state.pending = {}; toast(t('conf.restored', 'Settings put back. They apply at the next start.'), 'success'); await loadConf(); }, button),
  'fresh-world': button => guard(async () => {
    const conf = App.state.conf;
    const realm = confRealm();
    const recipe = conf.recipes.find(item => item.id === (button.dataset.id || 'fresh-level-1'));
    const xpSetting = conf.settings.find(item => item.key === 'AiPlayerbot.RandomBotXPRate');
    const steps = recipe.id === 'fresh-level-1' ? '' : `${loc(recipe.summary)} ${t('fresh.stepsShort', 'The launcher saves these settings, stops the server, makes a backup, deletes the random bots and starts the server again. A few minutes.')}`;
    const choice = await freshWorldDialog(recipe.changes['AiPlayerbot.RandomBotXPRate'] || xpSetting?.value, loc(recipe.title), steps);
    if (!choice) return;
    // The settings alone: prepared like any recipe, saved with Save (the bots already there keep their level).
    if (choice.settingsOnly) { prepareRecipe({ ...recipe, changes: { ...recipe.changes, ...(xpSetting ? { 'AiPlayerbot.RandomBotXPRate': choice.xp } : {}) } }); return; }
    // The settings first (with whatever else was being changed), then stop, remake the bots, start again.
    const changes = { ...recipe.changes, ...(xpSetting ? { 'AiPlayerbot.RandomBotXPRate': choice.xp } : {}) };
    for (const [key, value] of Object.entries(changes)) {
      const setting = conf.settings.find(item => item.key === key);
      if (setting) App.state.pending[pendingKey(setting.file, key)] = { file: setting.file, key, value, kind: setting.kind };
    }
    const release = holdDialog(t('fresh.running', 'Remaking the world'), t('fresh.runningBody2', 'Settings saved, server stopped, backup made, random bots deleted, server started again: a few minutes. Keep the launcher open.'));
    try {
      await App.api.saveServerSettings(Object.values(App.state.pending), realm);
      App.state.realmQuick = {};
      App.state.pending = {};
      // The bots deleted cannot come back: the databases are saved first (the realms' own ones too).
      if (realm) { await App.api.realmsStop(realm).catch(() => {}); await App.api.createBackup({ label: 'fresh-world' }); await App.api.realmsPurge(realm); await App.api.realmsStart(realm); }
      else { App.state.server = await App.api.stopService('all'); await App.api.createBackup({ label: 'fresh-world' }); await App.api.purgeBots(); App.state.server = await App.api.startService('all'); }
    } finally { release(); await loadConf(); }
    toast(t('fresh.done', 'Fresh world: the bots are being made again at level 1.'), 'success');
  }, button),
  'profile-export': button => guard(async () => {
    if (Object.keys(App.state.pending).length) { toast(t('profile.saveFirst', 'Save or discard your changes first: the profile holds the saved values.'), 'error'); return; }
    const result = await App.api.exportProfile();
    if (result) toast(t('profile.exported', 'Profile saved: {n} value(s) in {file}.', { n: result.count, file: result.file }), 'success');
  }, button),
  'profile-import': button => guard(() => importProfileDialog(), button),
  'conf-recipe': button => {
    const recipe = App.state.conf.recipes.find(item => item.id === button.dataset.id);
    // Fresh world asks at once whether the bots already there are remade too (otherwise nothing shows in game).
    if (recipe.fresh && freshWorldRow(App.state.conf)) { App.actions['fresh-world'](button); return; }
    prepareRecipe(recipe);
  },
});
async function importProfileDialog() {
  const profile = await App.api.importProfile();
  if (!profile) return;
  if (!App.state.confIndex) App.state.confIndex = await App.api.serverSettingsIndex(confRealm());
  const index = App.state.confIndex;
  const conf = App.state.conf;
  const unquote = text => String(text).replace(/^"(.*)"$/, '$1');
  const changes = [];
  const missing = [];
  for (const item of profile.settings) {
    const entry = index.find(row => row.file === item.file && row.key === item.key);
    if (!entry || entry.locked) { missing.push(item.key); continue; }
    const value = entry.kind === 'quoted' ? unquote(item.value) : item.value;
    if (String(entry.value).trim() !== String(value).trim()) changes.push({ ...entry, value, from: entry.value });
  }
  const label = entry => { const curated = conf.settings.find(setting => setting.file === entry.file && setting.key === entry.key); return curated ? loc(curated.label) : entry.key; };
  const rows = changes.slice(0, 200).map(entry => `<li><strong>${esc(label(entry))}</strong> <span class="muted">${esc(entry.file)}</span><br><code>${esc(entry.from)}</code> → <code>${esc(entry.value)}</code></li>`).join('');
  const body = `<p>${esc(t('profile.importIntro', '{name}: {n} value(s) differ from this server. They are prepared, not saved: check them, then Save.', { name: profile.name, n: changes.length }))}</p>${changes.length ? `<ul class="profile-diff">${rows}</ul>` : ''}${missing.length ? `<p class="muted small">${esc(t('profile.importMissing', '{n} setting(s) of the profile do not exist on this server and are left out.', { n: missing.length }))}</p>` : ''}${profile.network ? `<p class="muted small">${esc(t('profile.networkKept', 'Who can join is not part of the import: it stays as it is on this server. Change it on the home page if you want.'))}</p>` : ''}`;
  if (!changes.length) { toast(t('profile.importSame', 'This profile has the same values as this server: nothing to change.'), 'success'); return; }
  if (!await confirmDialog({ title: t('profile.importTitle', 'Import this profile?'), body, confirm: t('profile.importGo', 'Prepare these values') })) return;
  for (const entry of changes) App.state.pending[pendingKey(entry.file, entry.key)] = { file: entry.file, key: entry.key, value: entry.value, kind: entry.kind };
  // Never the network of the profile: an « open » one opened this server to other PCs without a word (audit B3, 23/12).
  App.refresh('server');
  toast(t('profile.imported', '{n} value(s) prepared: check them, then Save.', { n: changes.length }));
}

function prepareRecipe(recipe) {
  {
    let changed = 0;
    for (const [key, value] of Object.entries(recipe.changes)) {
      const setting = App.state.conf.settings.find(item => item.key === key);
      if (!setting) continue;
      if (String(setting.value).trim() === value) delete App.state.pending[pendingKey(setting.file, key)];
      else { App.state.pending[pendingKey(setting.file, key)] = { file: setting.file, key, value, kind: setting.kind }; changed++; }
    }
    App.refresh('server');
    // Nothing to change: said so, instead of asking to save values already in place.
    if (!changed) toast(t('conf.alreadySet', '"{name}": these values are already in place, nothing to save.', { name: loc(recipe.title) }), 'success');
    else toast(t('conf.prepared', '"{name}" prepared: check the values, then save.', { name: loc(recipe.title) }));
  }
}

// The auction house in plain words: seven choices, written as the few keys of mod_ahbot.conf they stand for.
async function ahbotDialog(realm) {
  const data = await App.api.ahbotSettings(realm);
  const v = data.values;
  const option = (value, label, current) => `<option value="${value}" ${current === value ? 'selected' : ''}>${esc(label)}</option>`;
  const custom = current => current === 'custom' ? option('custom', t('ah.custom', 'As written in the file'), current) : '';
  const row = (label, help, control) => `<div class="ah-row"><div><strong>${esc(label)}</strong>${help ? `<small>${esc(help)}</small>` : ''}</div>${control}</div>`;
  const priceNote = price => price > 68 ? t('ah.priceWarn', 'Above 68 %, a player can buy from the seller bot and sell back to the buyer at a profit.') : '';
  dialog.open(`${dialog.header(t('ah.title', 'Auction house settings'), realm ? realmTitle(realm) : '')}<div class="dialog-content ah-settings">
    ${realm ? `<p class="muted small">${esc(t('ah.realmHint', 'Only what you change here is kept for this realm; the rest follows Conquest of Azeroth.'))}</p>` : ''}
    ${row(t('ah.buyer', 'The buyer buys your auctions'), '', `<label class="switch-check"><input type="checkbox" id="ah-buyer" ${v.buyer ? 'checked' : ''}></label>`)}
    ${row(t('ah.pace', 'Buying pace'), t('ah.paceHint', 'How often the buyer looks at the auctions, and how many it may buy each time.'), `<select id="ah-pace">${option('slow', t('ah.slow', 'Slow'), v.pace)}${option('normal', t('ah.normal', 'Normal'), v.pace)}${option('fast', t('ah.fast', 'Fast'), v.pace)}${custom(v.pace)}</select>`)}
    ${row(t('ah.price', 'Price paid'), t('ah.priceHint', 'How much of its estimate the buyer pays. At 65 % or less nobody can buy from the seller bot and sell back to the buyer at a profit; above that it becomes possible.'), `<div class="ah-range"><input type="range" id="ah-price" min="50" max="100" step="1" value="${v.price}"><output id="ah-price-out">${v.price} %</output></div>`)}
    <p class="ah-warn" id="ah-price-warn" ${priceNote(v.price) ? '' : 'hidden'}>${icon('warning')}<span>${esc(priceNote(69))}</span></p>
    ${row(t('ah.coaPrices', 'Prices of the CoA auction house'), t('ah.coaPricesHint', 'Prices taken from the live CoA auction house for about 3 800 items; otherwise the module\'s own estimate (much lower for green gear).'), `<label class="switch-check"><input type="checkbox" id="ah-coa" ${v.coaPrices ? 'checked' : ''}></label>`)}
    ${row(t('ah.perSeller', 'Purchases per seller and per day'), t('ah.perSellerHint', '0 = no limit. Keeps one player from selling everything to the buyer.'), `<input type="number" id="ah-seller" min="0" max="50" step="1" value="${v.perSeller}">`)}
    ${data.instantKnown ? row(t('ah.instant', 'Sale paid at once'), t('ah.instantHint', 'When the buyer bids on your auction, the auction ends at once and the gold reaches your mailbox now, instead of 12 to 48 hours later.'), `<label class="switch-check"><input type="checkbox" id="ah-instant" ${v.instant !== false ? 'checked' : ''}></label>`) : ''}
    ${row(t('ah.size', 'Size of the auction house'), t('ah.sizeHint', 'How many auctions the seller bot keeps up on each side.'), `<select id="ah-size">${option('small', t('ah.small', 'Small'), v.size)}${option('normal', t('ah.normal', 'Normal'), v.size)}${option('large', t('ah.large', 'Large'), v.size)}${custom(v.size)}</select>`)}
  </div><footer class="dialog-foot"><button class="button ghost" data-action="dialog-close">${esc(t('common.cancel', 'Cancel'))}</button><button class="button primary" data-action="ahbot-save" data-key="${esc(realm)}">${esc(t('common.save', 'Save'))}</button></footer>`, 'form');
  $('#ah-price').addEventListener('input', event => { const value = Number(event.target.value); $('#ah-price-out').textContent = `${value} %`; $('#ah-price-warn').hidden = value <= 68; });
}
App.actions['ahbot-save'] = button => guard(async () => {
  const values = { buyer: $('#ah-buyer').checked, pace: $('#ah-pace').value, price: Number($('#ah-price').value), coaPrices: $('#ah-coa').checked, perSeller: Number($('#ah-seller').value), instant: $('#ah-instant') ? $('#ah-instant').checked : true, size: $('#ah-size').value };
  const result = await App.api.ahbotSave(values, button.dataset.key || '');
  dialog.close();
  toast(result.reloaded ? t('ah.applied', 'Settings applied: the auction house uses them now.') : result.running ? t('ah.savedRestart', 'Settings saved: they apply at the next start (the world did not answer the reload).') : t('ah.saved', 'Settings saved: they apply at the next start of the server.'), 'success');
}, button);

// ---------------------------------------------------------------- Living world packs
const packTarget = () => confRealm() || 'coa';

// A card per pack at the top of the Living world tabs: Prepare, and Go back once a pack was saved.
// One pack: Prepare (and Go back once saved); a pack announced for later is greyed, with nothing to prepare.
function packCard(pack, undo) {
  const soon = pack.soon ? `<span class="soon-tag">${esc(t('conf.soon', 'Coming soon'))}</span>` : '';
  const count = pack.soon ? '' : ` ${esc(t('pack.count', '{n} setting(s), prepared for you to check, then Save.', { n: Object.keys(pack.changes).length }))}`;
  const prepare = `<button class="button primary" ${pack.soon ? 'disabled aria-disabled="true"' : `data-action="pack-prepare" data-id="${esc(pack.id)}"`}>${icon('play')}${esc(t('pack.prepare', 'Prepare'))}</button>`;
  const back = undo?.id === pack.id ? `<button class="button ghost" data-action="pack-undo">${icon('refresh')}${esc(t('pack.undo', 'Go back'))}</button>` : '';
  return `<div class="preset-card pack-card${pack.soon ? ' soon' : ''}"><div><strong>${icon('star')}${esc(loc(pack.title))}${soon}</strong><p>${esc(loc(pack.summary))}${count}</p></div><div class="button-row">${prepare}${back}</div></div>`;
}

// The three ready-made worlds of 3.0: Classic, Living server (the realm as it is), New living server (a new realm,
// announced for later). Offered once at the first launch and kept in Ready-made settings. Nothing applies by itself.
function livingWorlds() {
  const packs = App.state.conf?.packs || [];
  const classic = packs.find(pack => pack.id === 'classic');
  if (!classic) return [];
  const living = packs.find(pack => pack.id === 'living') || { id: 'living', soon: true, title: { en: t('pack.livingTitle', 'Living server') }, summary: { en: '' } };
  const realm = App.state.realms?.realms?.find(item => item.key === 'living');
  const made = !!realm && realm.state !== 'absent';
  const fresh = { id: 'new-living-realm', action: 'living-realm', soon: !made && !realm?.ready, title: { en: t('pack.newRealmTitle', 'New living server') }, summary: { en: made ? t('pack.newRealmMade', 'Made: it is in the Realms tab.') : t('pack.newRealmText2', 'A new realm beside yours, its world opening like an official server: bots from level 1, solo self-found, an auction house that fills up as the realm grows, "server first" announcements. Your realms are not touched.') } };
  return [classic, living, fresh];
}

// The new living server: its name, what is made, then the realm is created like the other realms (its two databases,
// its line in the realm list, its values written once). Nothing else of the server changes.
function livingRealmDialog() {
  return new Promise(resolve => {
    dialog.open(`${dialog.header(t('pack.newRealmTitle', 'New living server'))}<div class="dialog-content">
      <p>${esc(t('pack.newRealmSteps', 'The launcher makes a new realm beside yours: its own characters (none yet) and its own bots, created at level 1 and growing with the age of the server. It takes the Solo self-found settings, the Living server values and an auction house that fills up as the realm grows. One more world runs: about 2 GB of memory with 150 bots. Your realms, characters and settings are not touched.'))}</p>
      <label class="field"><span>${esc(t('pack.newRealmName', 'Its name in the realm list'))}</span><input id="living-name" type="text" maxlength="32" value="${esc(t('pack.newRealmDefault', 'Malfurion'))}"></label>
    </div><footer class="dialog-foot"><button class="button ghost" data-choice="no">${esc(t('common.cancel', 'Cancel'))}</button><button class="button primary" data-choice="yes">${icon('play')}${esc(t('pack.newRealmCreate', 'Make the realm'))}</button></footer>`);
    const element = $('#dialog');
    const done = value => { element.removeEventListener('click', onClick); element.removeEventListener('close', onClose); dialog.close(); resolve(value); };
    const onClick = event => { const choice = event.target.closest('[data-choice]')?.dataset.choice; if (choice) done(choice === 'yes' ? $('#living-name').value.trim() || t('pack.newRealmDefault', 'Malfurion') : null); };
    const onClose = () => { if (!element.open) done(null); };
    element.addEventListener('click', onClick);
    element.addEventListener('close', onClose, { once: true });
  });
}

Object.assign(App.actions, {
  'living-realm': button => guard(async () => {
    const realm = App.state.realms?.realms?.find(item => item.key === 'living');
    if (realm && realm.state !== 'absent') { App.go('realms'); return; }
    const name = await livingRealmDialog();
    if (!name) return;
    const off = App.api.onRealmsProgress(line => { App.state.realmLine = line; App.refresh(App.state.tab); });
    let result = null;
    try { await realmAction('living', async () => { result = await App.api.realmsCreate('living', { name }); }); }
    finally { off(); App.state.realmLine = ''; }
    toast(t('pack.newRealmDone', '"{name}" is made: start it in the Realms tab, then pick it in the realm list of the game.', { name }), 'success');
    if (result?.cardsLater) toast(t('realms.cardsLater', 'Its look in the realm list of the game (background, text) appears at the next start of the server.'));
    App.go('realms');
  }, button),
});

function livingRecipes() {
  const worlds = livingWorlds();
  if (!worlds.length) return '';
  return `<h4 class="preset-head">${esc(t('pack.worldsTitle', 'Living world'))}</h4><div class="recipes">${worlds.map(pack => `<div class="recipe-cell"><button class="recipe${pack.soon ? ' soon' : ''}" ${pack.soon ? 'disabled aria-disabled="true"' : pack.action ? `data-action="${esc(pack.action)}"` : `data-action="pack-prepare" data-id="${esc(pack.id)}"`}><strong>${esc(loc(pack.title))}${pack.soon ? `<span class="soon-tag">${esc(t('conf.soon', 'Coming soon'))}</span>` : ''}</strong><small>${esc(loc(pack.summary))}</small></button></div>`).join('')}</div>`;
}

// Once (first launch, or the first 3.0 launch): the three worlds, the player picks one or closes. Picking prepares its
// values among the unsaved changes; nothing is written before Save.
function livingChoiceDialog() {
  const worlds = livingWorlds();
  if (!worlds.length || !isNew('livingChoice') || $('#dialog')?.open) return;
  markSeen('livingChoice');
  dialog.open(`${dialog.header(t('pack.choiceTitle', 'What kind of world?'), t('pack.choiceSub', 'You can change your mind later, in Server settings > Ready-made settings.'))}<div class="dialog-content"><div class="recipes">${worlds.map(pack => `<div class="recipe-cell"><button class="recipe${pack.soon ? ' soon' : ''}" ${pack.soon ? 'disabled aria-disabled="true"' : `data-choice="${esc(pack.id)}"`}><strong>${esc(loc(pack.title))}${pack.soon ? `<span class="soon-tag">${esc(t('conf.soon', 'Coming soon'))}</span>` : ''}</strong><small>${esc(loc(pack.summary))}</small></button></div>`).join('')}</div></div><footer class="dialog-foot"><button class="button ghost" data-choice="later">${esc(t('pack.choiceLater', 'Decide later'))}</button></footer>`);
  const element = $('#dialog');
  const onClick = event => {
    const choice = event.target.closest('[data-choice]')?.dataset.choice;
    if (!choice) return;
    element.removeEventListener('click', onClick);
    dialog.close();
    const pack = (App.state.conf?.packs || []).find(item => item.id === choice);
    if (choice === 'new-living-realm') { App.actions['living-realm']({}); return; }
    if (pack) { App.state.srvTab = 'settings'; App.state.confGroup = 'presets'; App.actions['pack-prepare']({ dataset: { id: pack.id } }); }
  };
  element.addEventListener('click', onClick);
}

// Once, at the first launch where the realm can be made: the Squid World realm (1000 bots, self-loot). "Later" keeps
// it in the Realms tab. Nothing is made without "Create it".
function livingOfferDialog() {
  const r = App.state.realms;
  const realm = r?.realms?.find(item => item.key === 'living');
  if (!r?.supported || !realm?.ready || realm.state !== 'absent' || !isNew('livingOffer') || $('#dialog')?.open) return;
  if (App.pressing()) { setTimeout(livingOfferDialog, 150); return; }
  markSeen('livingOffer');
  dialog.open(`${dialog.header(t('offer.title', 'New: the Squid World realm'))}<div class="dialog-content"><p>${esc(t('offer.text', 'Squid World is our own take on levelling and a living world, next to your classic CoA realm: a fresh realm, 1000 bots from level 1, self-loot, a growing auction house, server firsts. Your CoA realm and characters are not touched.'))}</p></div><footer class="dialog-foot"><button class="button ghost" data-choice="later">${esc(t('offer.later', 'Later'))}</button><button class="button primary" data-choice="create">${icon('play')}${esc(t('offer.create', 'Create it'))}</button></footer>`);
  const element = $('#dialog');
  const onClick = event => {
    const choice = event.target.closest('[data-choice]')?.dataset.choice;
    if (!choice) return;
    element.removeEventListener('click', onClick);
    dialog.close();
    if (choice === 'create') App.actions['living-realm']({});
  };
  element.addEventListener('click', onClick);
}

// ---------------------------------------------------------------- Essentials
// The entries of the left column without "Advanced settings": the wizard and profile, the bots, their gear, the living
// world, the realm and its rates, the dashboard. Two of them are pages of the launcher (VIRTUAL_TABS), not .conf groups.
const ESSENTIALS = ['presets', 'population', 'my-guild', 'bot-raids', 'bot-battlegrounds', 'lw-home', 'realm', 'rates', 'dashboard'];
function essentialTabs(all) {
  const conf = App.state.conf;
  const living = conf.sections?.find(section => section.id === 'living')?.groups || [];
  const virtual = { 'bot-gear': VIRTUAL_TABS['bot-gear'], 'lw-home': living.length ? VIRTUAL_TABS['lw-home'] : null };
  return ESSENTIALS.map(id => virtual[id] ? { id, icon: virtual[id].icon, label: virtual[id].label() } : all.find(tab => tab.id === id)).filter(Boolean);
}
const settingOf = key => App.state.conf?.settings.find(setting => setting.key === key);
const pendingOr = setting => String(confValue(setting) ?? '').trim();
// A value a button of the launcher prepares: like one typed in its row, written at Save.
function prepareValue(setting, value) {
  const id = pendingKey(setting.file, setting.key);
  if (String(setting.value ?? '').trim() === String(value)) delete App.state.pending[id];
  else App.state.pending[id] = { file: setting.file, key: setting.key, value: String(value), kind: setting.kind };
}
const VIRTUAL_TABS = {
  // The bots' gear: Classic (generated for their level) or Self-loot (only what they loot or craft). One setting, no
  // recreation: on an existing server the bots keep their level and what they wear; only the future changes.
  'bot-gear': {
    icon: 'shield', label: () => t('gear.title', 'Bot gear'),
    view() {
      const setting = settingOf('AiPlayerbot.CoaSelfFound');
      if (!setting) return `<p class="muted">${esc(t('gear.missing', 'This server has no Self-loot setting (it comes with CoA Bots 2.9).'))}</p>`;
      const selfloot = pendingOr(setting) === '1';
      const card = (value, on, title, text) => `<div class="recipe-cell"><button class="recipe${on ? ' selected' : ''}" data-action="gear-pick" data-value="${value}"><strong>${on ? icon('check') : ''}${esc(title)}</strong><small>${esc(text)}</small></button></div>`;
      return `<div class="recipes">${card('0', !selfloot, t('gear.classic', 'Classic'), t('gear.classicText', 'Bots get gear made for their level (our item level rules).'))}${card('1', selfloot, t('gear.selfloot', 'Self-loot'), t('gear.selflootText', 'Bots only wear what they loot or craft; nothing is generated.'))}</div>
        ${selfloot ? gearAt60() : ''}
        <p class="status-line">${icon('info')}${esc(t('gear.note', 'Your bots keep their level and what they wear today: only what comes next changes. Then Save.'))}</p>`;
    },
  },
  // The living world in one page: the bot chat switch first, then one line per theme with the way to its settings.
  'lw-home': {
    icon: 'globe', label: () => t('lw.title', 'Living world'),
    view() {
      const conf = App.state.conf;
      const groups = conf.sections?.find(section => section.id === 'living')?.groups || [];
      const chat = settingOf(CHAT_KEY);
      const chatOn = chat && CHAT_READY && pendingOr(chat) === '1';
      const banner = `<div class="preset-card chat-card"><div><strong>${icon('chat')}${esc(t('lw.chat', 'Bot chat'))}</strong><p>${esc(t('lw.chatText', 'Bots talk in the chat channels, greet and answer. Off: they stay silent, everything else goes on.'))}${CHAT_READY ? '' : ` <em>${esc(t('lw.chatSoon', 'Coming with the next bots build.'))}</em>`}</p></div>${moduleSwitch('chat-switch', chatOn, !CHAT_READY || !chat)}</div>`;
      const lines = groups.map(id => conf.groups.find(group => group.id === id)).filter(Boolean).map(group => {
        const count = conf.settings.filter(setting => setting.group === group.id).length;
        return `<button class="line-action lw-line" data-action="conf-group" data-id="${esc(group.id)}">${icon(group.icon)}<span>${esc(loc(group.label))}</span><small class="muted">${esc(t('lw.count', '{n} setting(s)', { n: count }))}</small>${icon('arrow')}</button>`;
      }).join('');
      return `${banner}<p class="muted">${esc(t('lw.base', 'The living world is the base of SquidBots 3.0: on by default, applied as a layer on your server (levels and gear untouched). Every setting stays yours to change.'))}</p><div class="lw-lines">${lines}</div>`;
    },
  },
};
// Self-loot: auto-gear at 60 or not (3.2). CoaSelfFoundMaxLevel 59: bots are geared as usual at 60; 80: self-loot at
// every level. Any value under 60 counts as on; turning it off writes 80, on writes 59.
const MAXLEVEL_KEY = 'AiPlayerbot.CoaSelfFoundMaxLevel';
const at60On = setting => { const level = Number(pendingOr(setting)); return !Number.isFinite(level) || pendingOr(setting) === '' || level < 60; };
function gearAt60() {
  const setting = settingOf(MAXLEVEL_KEY);
  if (!setting) return '';
  return `<div class="preset-card gear-at60"><div><strong>${icon('shield')}${esc(t('gear.at60', 'Auto-gear at level 60'))}</strong><p>${esc(t('gear.at60Text', 'On: at 60 the bots are geared as usual for the endgame. Off: self-loot at every level, even at 60.'))}</p></div>${moduleSwitch('gear-at60', at60On(setting), false)}</div>`;
}
// What's new (3.2): the settings added or whose default changed since the player's previous launcher, from the table
// shipped with the launcher (scripts/settings-since.cjs). Only those this server shows; display only, nothing written.
function sinceList() {
  const conf = App.state.conf;
  if (!conf?.settings) return [];
  return (App.state.settingsSince || []).map(entry => ({ ...entry, setting: conf.settings.find(setting => setting.file === entry.file && setting.key === entry.key) })).filter(entry => entry.setting);
}
function sinceText(entry) {
  if (entry.kind === 'new') return t('since.new', 'New');
  if (entry.setting?.kind === 'bool' && ['0', '1'].includes(entry.to)) return entry.to === '1' ? t('since.nowOn', 'Now on by default') : t('since.nowOff', 'Now off by default');
  return t('since.default', 'Default: {from} → {to}', { from: entry.from, to: entry.to });
}
function sincePill(setting) {
  const entry = (App.state.settingsSince || []).find(item => item.file === setting.file && item.key === setting.key);
  return entry ? `<span class="pill info since-pill" title="${esc(t('since.hint', 'Since your previous launcher ({version})', { version: App.state.settings?.previousVersion || '' }))}">${esc(sinceText({ ...entry, setting }))}</span>` : '';
}
// A realm's own values (0.6.4, user 21/12: « le plus simple possible et le plus lisible possible »): set on its page or
// changed by hand in its files, each with CoA's value and one button to follow CoA again.
// Only the values that differ from CoA's: one equal to it changes nothing the player can see (it shows again if CoA's
// value changes later). A switch reads On / Off.
const ownShown = conf => (conf.own || []).filter(item => item.value !== item.coaValue);
const ownText = (setting, value) => (setting?.kind === 'bool' && ['0', '1'].includes(String(value)) ? (String(value) === '1' ? t('mind.on', 'On') : t('mind.off', 'Off')) : String(value));
VIRTUAL_TABS['realm-own'] = {
  icon: 'key', label: () => t('realms.ownTab', 'This realm only'),
  view() {
    const conf = App.state.conf;
    const rows = ownShown(conf).map(item => {
      const setting = conf.settings.find(one => one.file === item.file && one.key === item.key);
      const name = setting ? loc(setting.label) : item.key;
      const back = item.coaValue === null
        ? `<button class="button ghost small" data-action="conf-reset" data-file="${esc(item.file)}" data-key="${esc(item.key)}" data-removed="1">${icon('close')}${esc(t('realms.ownRemove', 'Remove'))}</button>`
        : `<button class="button ghost small" data-action="conf-reset" data-file="${esc(item.file)}" data-key="${esc(item.key)}">${icon('refresh')}${esc(t('realms.backToCoa', 'As CoA ({value})', { value: ownText(setting, item.coaValue) }))}</button>`;
      return `<div class="conf-row own-row"><div class="conf-label"><strong>${esc(name)}</strong><small class="own-key">${esc(setting ? `${item.key} · ${item.file}` : item.file)}</small></div><div class="conf-control own-value"><code>${esc(ownText(setting, item.value))}</code>${back}</div></div>`;
    }).join('');
    return `<p class="muted">${esc(t('realms.ownLead', 'What this realm keeps for itself, set here or in its files. Everything else follows Conquest of Azeroth.'))}</p>${rows}`;
  },
};

// Play with your guild (0.6.4, user 23/12: « la gestion des bots "guild" sur les setting »): the settings of a guild
// played with bots, in one page. They keep their own groups in the full list; nothing here is a new value.
const GUILD_BLOCKS = [
  [() => t('guild.online', 'Your guild online'), ['AiPlayerbot.CoaRecruit.KeepRealGuildBots', 'AiPlayerbot.CoaWorld.Guilds.PlayerGuildOnline', 'AiPlayerbot.CoaWorld.Guilds.PlayerGuildOnlinePercent', 'AiPlayerbot.CoaWorld.Guilds.PlayerGuildSwapPerMinute']],
  [() => t('guild.dungeons', 'Dungeons with your guild'), ['DungeonClear.DungeonQueueFill.WorldBots', 'DungeonClear.DungeonQueueFill.PreferGuild', 'DungeonClear.DungeonQueueFill.WorldBotCooldown', 'AiPlayerbot.CoaWorld.LfgBotLevelWindow', 'AiPlayerbot.CoaLfgRoleMinGear']],
  [() => t('guild.alone', 'What guilds do on their own'), ['AiPlayerbot.CoaWorld.SimGuildGroups', 'AiPlayerbot.CoaWorld.SimExcludeGuilds', 'AiPlayerbot.CoaWorld.SimExcludeBots']],
  [() => t('guild.factions', 'Alliance and Horde together'), ['AllowTwoSide.Interaction.Guild', 'AllowTwoSide.Interaction.Group']],
];
const GUILD_KEYS = GUILD_BLOCKS.flatMap(([, keys]) => keys);
const guildKeys = conf => GUILD_KEYS.filter(key => key.startsWith('AiPlayerbot.CoaWorld.') && [...conf.settings, ...(conf.upcoming || [])].some(setting => setting.key === key));
// The pages of the launcher made of settings of several groups: their keys, and whether the installed CoA Bots has them.
const PAGE_KEYS = { 'my-guild': { keys: GUILD_KEYS, shown: conf => guildKeys(conf).length > 0 } };
// A setting of a newer CoA Bots: greyed, with the version that brings it.
const upcomingRow = setting => `<div class="conf-row conf-off conf-upcoming"><div class="conf-label"><strong>${esc(loc(setting.label))}</strong><p>${esc(loc(setting.help))}</p><small class="when">${icon('info')}${esc(t('conf.comesWith', 'Comes with CoA Bots {version}', { version: setting.since }))}</small></div></div>`;
VIRTUAL_TABS['my-guild'] = {
  icon: 'users', label: () => t('guild.title', 'Play with your guild'),
  view() {
    const conf = App.state.conf;
    const blocks = GUILD_BLOCKS.map(([title, keys]) => {
      const rows = keys.map(key => {
        const setting = settingOf(key);
        const later = !setting && (conf.upcoming || []).find(item => item.key === key);
        return setting ? settingRow(setting) : later ? upcomingRow(later) : '';
      }).join('');
      return rows ? `<h4 class="preset-head">${esc(title())}</h4>${rows}` : '';
    }).join('');
    return `<p class="muted">${esc(t('guild.lead', 'Your guild, with bots in it: who is online with you, who comes to your dungeons, what they do without you.'))}</p>${blocks}`;
  },
};

VIRTUAL_TABS['whats-new'] = {
  icon: 'star', label: () => t('since.title', "What's new"),
  view() {
    const groups = App.state.conf.groups;
    const list = sinceList();
    const byGroup = new Map();
    for (const entry of list) byGroup.set(entry.setting.group, [...(byGroup.get(entry.setting.group) || []), entry]);
    const blocks = [...byGroup].map(([id, entries]) => {
      const group = groups.find(item => item.id === id);
      return `<h4 class="preset-head">${icon(group?.icon || 'settings')}${esc(loc(group?.label) || id)}</h4>${entries.map(entry => `<button class="line-action since-line" data-action="since-goto" data-group="${esc(id)}" data-row="${esc(entry.file)}|${esc(entry.key)}"><span>${esc(loc(entry.setting.label))}</span><span class="pill info">${esc(sinceText(entry))}</span>${icon('arrow')}</button>`).join('')}`;
    }).join('');
    return `<p class="muted">${esc(t('since.lead', 'Settings added or whose default changed since your previous launcher ({version}). Your own values are never changed: a new setting starts at its default.', { version: App.state.settings?.previousVersion || '' }))}</p>${blocks}`;
  },
};
// The bot chat switch: CoaLive.Chat.Enable (CoA SquidBot 4555e923): the bots write no line any more (channels, guild,
// night bank, whisper answers, Trade); everything else goes on. Default on (user's decision, 11/11).
const CHAT_KEY = 'AiPlayerbot.CoaLive.Chat.Enable';
const CHAT_READY = true;
Object.assign(App.actions, {
  'since-goto': button => {
    App.state.confGroup = button.dataset.group;
    App.state.confSearch = '';
    App.refresh('server');
    const row = [...document.querySelectorAll('[data-row]')].find(item => item.dataset.row === button.dataset.row && item.classList.contains('conf-row'));
    if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('since-flash'); setTimeout(() => row.classList.remove('since-flash'), 1600); }
  },
  'gear-at60': button => {
    const setting = settingOf(MAXLEVEL_KEY);
    if (!setting) return;
    const value = button.dataset.on === '1' ? '80' : '59';
    prepareValue(setting, value);
    App.refresh('server');
  },
  'gear-pick': button => {
    const setting = settingOf('AiPlayerbot.CoaSelfFound');
    if (!setting) return;
    const value = button.dataset.value;
    prepareValue(setting, value);
    App.refresh('server');
  },
  'chat-switch': button => {
    const setting = settingOf(CHAT_KEY);
    if (!setting || !CHAT_READY) return;
    const value = button.dataset.on === '1' ? '0' : '1';
    prepareValue(setting, value);
    App.refresh('server');
  },
});

// After a save: a pack saved keeps the values it replaced (to go back); going back saved forgets them.
async function packAfterSave(changes, realm) {
  const target = realm || 'coa';
  const saved = (key, value) => changes.some(change => change.key === key && String(change.value).trim() === value);
  const prepared = App.state.packPrepared;
  if (prepared?.target === target) {
    const replaced = prepared.previous.filter(item => saved(item.key, prepared.changes[item.key]));
    if (replaced.length) await App.api.rememberPack(prepared.id, replaced, realm).catch(() => {});
  }
  const undo = App.state.packUndoPrepared;
  if (undo?.target === target && undo.previous.every(item => saved(item.key, item.value) || String(App.state.conf.settings.find(setting => setting.key === item.key)?.value ?? '').trim() === item.value)) {
    await App.api.forgetPack(realm).catch(() => {});
  }
  App.state.packPrepared = null;
  App.state.packUndoPrepared = null;
}

// Settings saved on a running world that reads them at its start only: one « Restart now » stays until that world stopped
// or restarted (user's list, 24/12), instead of a message that goes away. '' = the main realm.
const restartKey = target => target || 'coa';
const targetRuns = target => (target ? realmList().some(item => item.key === target && ['running', 'starting'].includes(item.state)) : worldRunning(App.state.server));
function waitsRestart(target, count) {
  const waits = App.state.restartWaits ||= {};
  waits[restartKey(target)] = (waits[restartKey(target)] || 0) + count;
}
function restartNotice(target) {
  const waits = App.state.restartWaits || {}, key = restartKey(target);
  // A restart takes minutes: it is said here until the end, or the page looks as if the click did nothing.
  if (App.state.restarting?.key === key) {
    const stops = App.state.restarting.step === 'stop', name = target && realmTitle(target);
    const text = target ? (stops ? t('home.realmStopping', '{name} is stopping…', { name }) : t('home.realmStarting', '{name} is starting…', { name }))
      : stops ? t('server.stoppingAll', 'Stopping the server…') : t('server.startingAll', 'Starting the server…');
    return `<div class="restart-notice" role="status">${icon('refresh')}<span>${esc(text)}</span></div>`;
  }
  if (waits[key] && !targetRuns(target)) delete waits[key];
  if (!waits[key]) return '';
  return `<div class="restart-notice" role="status">${icon('refresh')}<span>${esc(t('conf.waitsRestart', '{n} saved change(s) wait for a restart of this realm.', { n: waits[key] }))}</span><button class="button primary small" data-action="restart-now" data-key="${esc(target)}">${esc(t('conf.restartNow', 'Restart now'))}</button></div>`;
}
async function restartRealmNow(target) {
  // The big button of the home page and the realm cards show the same two steps as for Stop and Start.
  const step = name => {
    App.state.restarting = name ? { key: restartKey(target), step: name } : null;
    if (target) { App.state.realmBusy = name ? target : ''; App.state.realmBusyKind = name; }
    else { App.state.stoppingAll = name === 'stop'; App.state.startingAll = name === 'start'; }
    App.render();
  };
  if (!target) App.state.startFailed = '';
  step('stop');
  try { await restartSteps(target, step); }
  catch (error) { if (!target && App.state.startingAll) App.state.startFailed = String(error?.message || error); throw error; }
  finally { step(''); if (typeof loadRealms === 'function') loadRealms(); }
}
async function restartSteps(target, step) {
  if (target) { App.state.realms = await App.api.realmsStop(target); step('start'); App.state.realms = await App.api.realmsStart(target); } else {
    // Stopping the server stops every realm; its start brings back only those marked to start with it: the others that
    // ran are started again too.
    const ran = realmList().filter(realm => realm.key !== 'coa' && ['running', 'starting'].includes(realm.state)).map(realm => realm.key);
    App.state.server = await App.api.stopService('all');
    step('start');
    App.state.server = await App.api.startService('all');
    if (ran.length) {
      const now = (await App.api.realmsStatus().catch(() => null))?.realms || [];
      for (const key of ran) if (!now.some(realm => realm.key === key && ['running', 'starting'].includes(realm.state))) await App.api.realmsStart(key).catch(error => toast(translateError(error.message), 'error'));
    }
  }
  delete App.state.restartWaits?.[restartKey(target)];
}
Object.assign(App.actions, {
  'restart-now': button => guard(async () => {
    const target = button.dataset.key || '';
    if (!await confirmDialog({ title: t('conf.restartTitle', 'Restart this realm now?'), body: esc(target ? t('conf.restartRealmBody', 'Players on this realm are disconnected for the time of the restart.') : t('conf.restartAllBody', 'The server and its extra realms stop, then start again: every player is disconnected meanwhile.')), confirm: t('conf.restartNow', 'Restart now') })) return;
    await restartRealmNow(target);
    toast(target ? t('realms.restarted', 'The realm restarted with the new settings.') : t('conf.restarted', 'The server restarted with the new settings.'), 'success');
    App.refresh('realms'); App.refresh('server');
  }, button),
});

async function saveConf(restart) {
  const realm = confRealm();
  const changes = Object.values(App.state.pending);
  const result = await App.api.saveServerSettings(changes, realm);
  await packAfterSave(changes, realm);
  App.state.pending = {};
  toast(result.written.length ? t('conf.savedFiles', 'Saved in {files}.', { files: result.written.join(', ') }) : t('conf.nothing', 'Nothing changed.'), 'success');
  // Settings the world reads again with .reload config (bot damage, tank threat...): applied at once when it runs;
  // a stopped server only saves them.
  const reloadable = changes.some(change => App.state.conf.settings.find(setting => setting.file === change.file && setting.key === change.key)?.when === 'reload');
  const running = realm ? realmList().some(item => item.key === realm && item.state === 'running') : worldRunning(App.state.server);
  const atStart = changes.filter(change => App.state.conf.settings.find(setting => setting.file === change.file && setting.key === change.key)?.when === 'restart').length;
  if (!restart && running && atStart && result.written.length) waitsRestart(realm, atStart);
  // The page shows the saved values at once: the console or the restart below may take a while.
  await loadConf();
  if (!restart && reloadable && running && result.written.length) {
    await App.api.consoleRun('reload config', realm)
      .then(() => toast(t('conf.reloaded', 'Applied at once: the server read its settings again.'), 'success'))
      .catch(() => toast(t('conf.reloadFailed', 'The server did not answer: these settings apply at its next start.'), 'info'));
  }
  if (restart) {
    await restartRealmNow(realm);
    toast(realm ? t('realms.restarted', 'The realm restarted with the new settings.') : t('conf.restarted', 'The server restarted with the new settings.'), 'success');
  }
  if (restart) await loadConf();
}

// Manastorm's client files: install them in the chosen game (zip of the signed feed), download the zip, or cancel.
// When switching the module on, "install" and "download" both go on with the switch.
function manastormClientDialog(switching) {
  const entry = App.state.feed?.manastormClient;
  const canInstall = !!(entry?.sha256 && entry.bytes && App.state.addon?.client);
  return new Promise(resolve => {
    const buttons = [
      `<button class="button ghost" data-choice="cancel">${esc(t('common.cancel', 'Cancel'))}</button>`,
      entry?.url ? `<button class="button ghost" data-choice="zip">${icon('download')}${esc(t('modules.manastormZip', 'Download zip'))}</button>` : '',
      canInstall ? `<button class="button primary" data-choice="install">${icon('check')}${esc(t('modules.manastormInstall', 'Install client patch'))}</button>` : '',
      switching && !entry?.url ? `<button class="button primary" data-choice="go">${esc(t('modules.on', 'Switch on'))}</button>` : '',
    ].join('');
    const where = canInstall ? t('modules.manastormWhere', 'Your game: {path}', { path: App.state.addon.client }) : t('modules.manastormGm', 'Without it, a GM can still start a run with .manastorm start 1, without the native window.');
    dialog.open(`${dialog.header(t('modules.manastormTitle', 'Manastorm needs updated client files'))}<div class="dialog-content"><p>${esc(t('modules.manastormBody2', 'Manastorm needs the up-to-date game client of the official Ascension PTR launcher: its patch-B.MPQ holds the Manastorm window. Update your game with that launcher, then restart it. Every player of your server needs it.'))}</p><p class="muted small">${esc(where)}</p></div><footer class="dialog-foot">${buttons}</footer>`, 'small');
    const element = $('#dialog');
    const done = value => { element.removeEventListener('click', onClick); element.removeEventListener('close', onClose); dialog.close(); resolve(value); };
    const onClick = async event => {
      const choice = event.target.closest('[data-choice]')?.dataset.choice;
      if (!choice) return;
      if (choice === 'cancel') return done(false);
      if (choice === 'zip') { App.api.openFeedLink('manastormClient').catch(() => {}); return done(switching); }
      if (choice === 'go') return done(true);
      const files = await guard(() => App.api.modulesManastormClient(), event.target.closest('button'));
      if (!files) return;
      toast(t('modules.manastormInstalled', '{n} Manastorm file(s) installed in your game: restart the game.', { n: files.length }), 'success');
      done(switching);
    };
    const onClose = () => { if (!element.open) done(false); };
    element.addEventListener('click', onClick);
    element.addEventListener('close', onClose, { once: true });
  });
}

// The Enchanter NPC: its tiers (60 always in) and its prices, saved as soon as changed.
document.addEventListener('change', event => {
  const box = event.target.closest?.('[data-enchanter-tier]');
  const cost = event.target.closest?.('[data-enchanter-cost]');
  if (!box && !cost) return;
  const saved = () => { toast(t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success'); App.render(); };
  if (box) {
    const list = [...document.querySelectorAll('[data-enchanter-tier]')].filter(item => item.checked).map(item => item.dataset.enchanterTier);
    guard(async () => { App.state.modules = await App.api.modulesEnchanterTiers(list); saved(); });
  } else guard(async () => { App.state.modules = await App.api.modulesEnchanterCost(cost.dataset.enchanterCost, Number(cost.value)); saved(); });
});

// Difficulties not open yet (none: the user validated Heroic and Mythic on 24/10).
const DUNGEON_LOCKED = [];
document.addEventListener('change', event => {
  const box = event.target.closest?.('[data-dungeon-mode]');
  if (!box) return;
  const list = [...document.querySelectorAll('[data-dungeon-mode]')].filter(item => item.checked && !DUNGEON_LOCKED.includes(item.dataset.dungeonMode)).map(item => item.dataset.dungeonMode);
  if (!list.length) { box.checked = true; toast(t('modules.dungeonKeepOne', 'Keep at least one difficulty.'), 'error'); return; }
  guard(async () => { App.state.modules = await App.api.modulesDungeonDifficulties(list); toast(t('modules.restartNeeded', 'Saved: it applies at the next start of the server.'), 'success'); App.render(); });
});
