'use strict';
// Server edition: the Home page (state of the server, start / stop, core and bots at a glance) and the
// Verification page (every check on the core, the bots, the services, the database and the files).

const isServerEdition = () => App.state.config?.edition === 'server';

function newsCards(list) {
  const areaInfo = { client: ['play', t('classic.newsGame', 'Game')], server: ['layers', t('classic.newsServer', 'Server')], bots: ['bot', t('classic.newsBots', 'Bots')] };
  return list.map(item => `<article class="news-card ${esc(item.area)}" data-action="news-open" data-area="${esc(item.area)}" tabindex="0" role="button"><div class="news-art">${icon(areaInfo[item.area]?.[0] || 'info')}</div><div class="news-text"><small>${item.publishedAt ? esc(new Date(item.publishedAt).toLocaleDateString(I18N.lang)) : ''} · ${esc(areaInfo[item.area]?.[1] || item.area)}</small><strong>${esc(item.version)}</strong><p>${esc(item.notes.join(' · ') || t('classic.noNotes', 'No notes for this release.'))}</p></div></article>`).join('');
}

// ---------------------------------------------------------------- the checks, in words
const CHECK_TEXT = {
  'core.installed': {
    ok: ['Core installed', 'Release {version}.'],
    bad: ['This folder is not a complete repack', 'Missing: {missing}. Install the server or choose its folder.'],
  },
  'core.update': {
    ok: ['Core up to date', 'Release {installed}.'],
    warn: ['New core available', '{latest} (installed: {installed}). Move to it from New version, or update in place.'],
    info: ['Core release not checked', '{error}{latest}'],
  },
  'core.files': {
    ok: ['Core files intact', 'Every file matches the signed release.'],
    warn: ['Core files changed or missing', '{files} file(s) differ from the release. Repair puts them back (your database and settings are kept).'],
    info: ['Core files not checked', '{error}'],
  },
  'bots.installed': {
    ok: ['CoA Bots installed', 'Version {version}, built for {builtFor}.'],
    info: ['CoA Bots not installed', 'The server runs without bots. Install them from Settings > Installation.'],
  },
  'bots.update': {
    ok: ['Bots up to date', 'Release {installed}.'],
    warn: ['New bots available', '{latest} (installed: {installed}).'],
    info: ['Bots release not checked', '{error}'],
  },
  'bots.match': {
    ok: ['Bots made for this core', 'The bot worldserver was built from this very core ({release}).'],
    bad: ['Bots made for another core', 'The bots were built for {release}, not for the core installed here. Update the bots, or the core, so both match.'],
    info: ['Bots and core not compared', 'This bots package does not say which core it was built for.'],
  },
  'bots.files': {
    ok: ['Bot files intact', 'Every file matches the signed release.'],
    warn: ['Bot files changed or missing', '{files} file(s) differ. Updating the bots puts them back (your bot settings are kept).'],
    info: ['Bot files not checked', '{error}'],
  },
  'service.running': { ok: ['{name} running', 'Port {port}{variant}.'] },
  'service.stopped': { info: ['{name} stopped', 'Port {port}.'] },
  'service.foreign': { bad: ['{name}: port {port} taken by another program', '{other}. Another repack (or program) uses this port: stop it, then start this server.'] },
  'db.own': {
    ok: ['MySQL is this server\'s own', 'The database answering on this port is the one of this folder.'],
    bad: ['MySQL of another folder', '{error}'],
  },
  'db.updates': {
    ok: ['Database updates applied', '{applied} update(s) applied at the last start, none failed.'],
    bad: ['Database updates failed', '{failed}'],
  },
  crashes: {
    ok: ['No crash this week', 'No crash report in the last 7 days.'],
    warn: ['Crashes this week', '{count} crash(es) in the last 7 days. "Put away" moves their reports to Crashes\\archive.'],
  },
  'backup.age': {
    ok: ['Recent backup', 'Last backup {days} day(s) ago.'],
    warn: ['No recent backup', 'Make a backup before any update: one click, a few seconds.'],
  },
  disk: {
    ok: ['Enough disk space', '{free} free.'],
    warn: ['Little disk space left', 'Only {free} free: updates and backups need room.'],
  },
  // ---- known problems of the repacks
  'path.ok': { ok: ['Good place for the server', '{path}'] },
  'path.protected': { warn: ['Server in a protected folder', '{path}: Windows may stop the server writing its logs and database there. Move it to C:\\Games or similar.'] },
  'path.ascii': { warn: ['Accents or special letters in the path', '{path}: MySQL may refuse a data folder with such letters. A plain path is safer.'] },
  'data.maps': {
    ok: ['Maps and game data present', 'Data\\maps, vmaps, mmaps and dbc are there.'],
    bad: ['Game data missing', 'Empty or missing: {missing}. The world cannot start without them: repair the core.'],
    warn: ['Navigation maps of the bots on the way', 'Data\mmaps is being built from your client (home page). The server already runs; until then, bots may walk in straight lines.'],
  },
  'runtime.python': { ok: ['Python of the repack present', 'Runtime\\python runs the repack scripts.'], bad: ['Python of the repack missing', 'Runtime\\python\\python.exe is missing: repair the core.'] },
  'conf.updates': {
    ok: ['The server updates its databases', 'Updates.EnableDatabases = 7 and the SQL of this core are found at each start.'],
    bad: ['Database updates are off', 'Updates.EnableDatabases = {value}: the SQL of this core is never applied (errors, crashes). The fix sets 7 in the template.'],
  },
  'conf.dist': {
    ok: ['Every module has its settings', 'No module runs on missing settings.'],
    bad: ['Module settings missing', '{count} module(s) with only a .conf.dist: {files}. Without coa.conf the client is disconnected. The fix copies each .dist (nothing is overwritten).'],
  },
  'conf.glued': {
    ok: ['Every setting on its own line', 'No setting is stuck to the line above it.'],
    bad: ['Settings stuck to a comment', '{count} file(s) with a setting stuck to the comment above it, so the server ignores it ("Missing property"): {files}. Stop the server, then the fix puts each one back on its own line, keeps your values and a copy of each file.'],
  },
  'bots.dbupdates': {
    ok: ['Bots database left to the installer', 'Playerbots.Updates.EnableDatabases = 0, as it must be.'],
    bad: ['The server would update the bots database', 'Playerbots.Updates.EnableDatabases = {value}: the server with bots does not start. The fix sets 0.'],
  },
  'bots.conf': {
    ok: ['Bots connected to this database', 'playerbots.conf has the port and password of this server.'],
    bad: ['Bot settings not filled in', 'playerbots.conf still has <MYSQL_PORT> or <APP_PASSWORD>: run the bots installer again.'],
  },
  'bots.whisper': { warn: ['Bots whisper every quest step', 'AiPlayerbot.BotsWhisperPublic = 1 (old default of 1.2/1.3). The fix sets 0.'] },
  'bots.leftover': { bad: ['A 1.5 file left in the 1.6 bots', 'Database\\world\\updates of 1.5 makes the 1.6 installer stop ("Replace … oldValue"). The fix removes that folder; then install the bots again.'] },
  'bots.ram': {
    ok: ['Enough memory for the bots', '{bots} bots need about {neededText} of {totalText}.'],
    warn: ['Too many bots for this PC', '{bots} bots need about {neededText} and this PC has {totalText}: lower MinRandomBots and MaxRandomBots in the server settings.'],
  },
  'bots.accounts': {
    ok: ['Bot accounts as expected', '{accounts} RNDBOT accounts.'],
    warn: ['Bot accounts out of step', '{accounts} RNDBOT accounts for {expected} expected: old bots are left. Recreate the bots (your characters stay).'],
  },
  'bots.outland': {
    ok: ['No level-60 bot in Outland', ''],
    warn: ['Level-60 bots in Outland', '{count} bot(s) under level 61 in Outland. Nothing to do: they go back to a zone of their level at their next teleport.'],
    info: ['A few low-level bots in Outland', '{count} bot(s) under level 61 in Outland. Nothing to do: they go back to a zone of their level at their next teleport.'],
  },
  'bots.tables': {
    ok: ['Bot database complete', '{count} playerbots tables.'],
    bad: ['Bot database empty', 'acore_playerbots has none of its playerbots tables: the world with bots stops at "Could not prepare statements of the Playerbots database". Install the bots again (server stopped); your characters are not touched.'],
  },
  'mysql.folders': {
    ok: ['Database folder clean', 'Only the server databases in mysql\\data.'],
    bad: ['Foreign folder in the database', '{folders} in mysql\\data can stop MySQL. Move it out of the server folder.'],
  },
  'mysql.tablespace': { bad: ['Database files of two installs mixed', '"Multiple files found for the same tablespace ID": a full repack was unpacked over an old one. Install in an empty folder and bring the players over.'] },
  'world.bots': { ok: ['The world runs with the bots', ''], info: ['The world runs without the bots', 'Started from Core\\ instead of CoA-Bots\\Core\\: no bots, .playerbots unknown. Stop and start from the launcher.'] },
  'process.old': { bad: ['{name} from before the update still runs', 'Players reach the old program (black screen, realm list loop). Restart it.'] },
  'firewall.block': {
    bad: ['Windows Firewall blocks the server', 'Block rule(s) on {programs}: Windows made them when its "allow access" window was cancelled, and they win over the opened ports, so other PCs cannot join. The fix removes them and allows our programs on their ports only (Windows asks for the administrator).'],
    warn: ['Windows Firewall blocks the server', 'Block rule(s) on {programs}: harmless while only this PC plays, but other PCs could not join. The fix removes them and allows our programs on their ports only (Windows asks for the administrator).'],
  },
  'client.kept': { warn: ['Game files modified, server data not refreshed', 'You chose to keep your modified game files: the server data do not match them, and things can go wrong in game. Update the data to match again (about 30 minutes, server stopped).'] },
  ra: { ok: ['Remote console answers', 'Port {port}.'], warn: ['Remote console silent', 'Port {port} is not answering while the world runs: accounts cannot be made from the launcher.'] },
  'realm.flag': {
    ok: ['Realm shown online', ''],
    bad: ['Realm shown offline', 'realmlist.flag = {flag}. The fix sets 0.'],
  },
  'bots.which': { warn: ['Two playerbots.conf, only one is read', 'With the bots the server reads CoA-Bots\\Core\\configs\\modules\\playerbots.conf. The one in Core\\configs\\modules is ignored: change the bot settings from the Server settings page.'] },
  'bots.missingkeys': {
    ok: ['Bot settings complete', 'playerbots.conf has every key of this version.'],
    warn: ['Bot settings of an older version', '{count} key(s) of this version are missing ({keys}…): they run at their defaults. The fix adds them with their default values (a copy is kept).'],
  },
  'coa.remote': { info: ['Only this PC can play', 'CoA.AllowRemoteClients = 0: players on other PCs are refused even with the right address.'] },
  'bots.mmapsUpdate': { info: ['Newer navigation maps are published ({version})', 'Download them (about 1.9 GB, a few minutes) to replace the maps of this server. Only the maps that match your game are taken; the others are built here.'] },
  'bots.mmapsMissing': { warn: ['{count} map(s) without navigation for the bots', 'Maps new in your game ({maps}): bots walk there in straight lines. Add their navigation: ours are downloaded when they match your game, the others are built here in the background. The other maps are not touched.'] },
  'bots.mmaps': { info: ['Navigation maps of the bots: {done} of {total} maps', 'Built once from your game and kept. Bots walking through walls, stuck or going in straight lines? Rebuild them (about an hour, in the background; the server can keep running).'] },
  'data.refresh': {
    info: ['Map data of the server', 'Taken from your game at install time. Your game got a patch with a new zone? Update them so the server knows it (about 30 minutes; the server is stopped first).'],
    warn: ['Your game was updated: update the map data', 'The server still has the map data of your game before its patch: a new zone is missing. Update them (about 30 minutes; the server is stopped first).'],
  },
  'logs.size': {
    ok: ['Logs of a normal size', ''],
    warn: ['Very large logs', '{files}. Stop the server, then delete or move them. Logger.playerbots = {level} in the settings.'],
  },
  'conf.missing': {
    info: ['{count} setting(s) not in the files, no effect', '{keys}…: the server uses its defaults, the same as in the modules. Only the logs mention it.'],
    warn: ['{count} missing setting(s) fill the log', '{keys}…: one of them is asked for up to {repeats} times, so Server.log keeps growing. Module settings files are not where the server reads them: "Fix" (when shown) copies the ones this repack has; the others come with the next update. Nothing changes in game: the defaults already apply.'],
  },
  'mysql.foreign': { warn: ['MySQL of another folder running', '{file}: it may hold the port or the database files. Stop that server before starting, updating or moving players.'] },
  'realm.address': { info: ['Realm address: {address}', 'Players on another PC need the LAN or public address (and the firewall open on 3724 and 8085).'] },
};

const ACTIONS = {
  install: ['srv-tab', 'install', 'Install'],
  check: ['verify-run-in', 'install:server-check', 'Check'],
  upgrade: ['srv-tab', 'upgrade', 'New version'],
  repair: ['verify-run-in', 'install:server-repair', 'Repair'],
  'bots-install': ['verify-run-in', 'install:bots-install', 'Update'],
  start: ['service-start-all', '', 'Start'],
  restart: ['srv-tab', 'services', 'Services'],
  backup: ['backup-create', '', 'Back up now'],
  'crashes-archive': ['crashes-archive', '', 'Put away'],
  'logs-clean': ['logs-clean', '', 'Clean the logs'],
  'mmaps-rebuild': ['mmaps-rebuild', '', 'Rebuild'],
  'mmaps-update': ['mmaps-update', '', 'Download'],
  'mmaps-missing': ['mmaps-missing', '', 'Add them'],
  'assemble-refresh': ['assemble-refresh', '', 'Update the data'],
};

function checkText(check) {
  const entry = CHECK_TEXT[check.id]?.[check.state] || [check.id, ''];
  const data = { ...check.data };
  if (data.variant) data.variant = ` · ${data.variant}`;
  if (typeof data.free === 'number') data.free = formatBytes(data.free);
  if (typeof data.needed === 'number') { data.neededText = formatBytes(data.needed); data.totalText = formatBytes(data.total); }
  for (const key of ['error', 'latest']) if (data[key] === undefined) data[key] = '';
  return [t(`check.${check.id}.${check.state}.title`, entry[0], data), t(`check.${check.id}.${check.state}.text`, entry[1], data)];
}

const GROUPS = [['core', 'layers', 'Core'], ['bots', 'bot', 'Bots'], ['services', 'play', 'Services'], ['settings', 'settings', 'Settings'], ['database', 'database', 'Database'], ['setup', 'folder', 'Install'], ['health', 'shield', 'Health']];

// The maps of the server in three steps, in the order each needs the one before (user, 23/11): the game, the data
// of the server taken from it, the navigation of the bots computed from those data. One button does what is left.
const MAP_STEP_TEXT = {
  game: {
    ok: 'The data of the server were taken from it as it is now.',
    changed: 'Updated since the data of the server were taken from it: step 2 is to be done again.',
    kept: 'Modified files that you chose to keep: the data of the server do not match them.',
  },
  data: {
    ok: 'Up to date.',
    todo: 'To take again from your game (about 30 minutes; the server is stopped first, your characters and bots stay).',
    running: 'Being taken from your game… (progress on the home page)',
  },
  nav: {
    ok: '{done} of {total} maps.',
    missing: '{count} new maps without navigation ({maps}): bots walk there in straight lines.',
    missing1: 'A new map without navigation ({maps}): bots walk there in straight lines.',
    update: 'A newer navigation is published ({version}): only the maps that changed are downloaded.',
    running: '{pct}% done, in the background (progress on the home page). The server can keep running.',
    error: 'Stopped: {error}',
    todo: '{done} of {total} maps: the others are still to build.',
    after: 'Computed again for the new maps once step 2 is done.',
  },
};
const MAP_STEP_LIGHT = { ok: 'ok', kept: 'warn', changed: 'warn', todo: 'warn', missing: 'warn', missing1: 'warn', update: 'info', after: 'idle', running: 'run', error: 'bad' };
function mapStepsView(check) {
  const d = check.data;
  const step = (n, id, name, value, extra = '') => `<li class="map-step ${MAP_STEP_LIGHT[value] || 'idle'}"><span class="map-step-num">${n}</span><div><b>${esc(name)}</b><small>${esc(t(`maps.${id}.${value}`, MAP_STEP_TEXT[id][value], { done: d.done, total: d.total, count: d.count, maps: d.missing, version: d.update, pct: d.pct, error: d.error ? mmapsReason(d.error) : '' }))}</small>${extra}</div></li>`;
  const bar = d.nav === 'running' ? `<div class="progress"><span data-pct="${d.pct}"></span></div>` : '';
  // The game is newer than the data of the server: what a player sees of it in game (a real case, 20/12).
  const talents = d.game === 'changed' ? `<small class="map-step-how">${esc(t('maps.talents', 'Talents refused in game ("Spec 60 is not valid for your custom class")? This update fixes it.'))}</small>` : '';
  const how = `<small class="map-step-how">${esc(t('maps.navHow', 'Downloaded when ours match your game, built on this PC otherwise.'))}</small>`;
  const label = d.todo.includes('data') ? t('maps.updateAll', 'Update (steps 2 and 3)') : t('maps.updateNav', 'Update the navigation (step 3)');
  const button = check.action ? `<button class="button primary small" data-action="maps-update-all">${icon('refresh')}${esc(label)}</button>` : '';
  const links = [
    d.game === 'changed' && !d.busy ? `<button class="button ghost small subtle" data-action="assemble-keep-client">${esc(t('assemble.keepClient', 'Keep my modified files'))}</button>` : '',
    d.game === 'kept' && !d.busy ? `<button class="button ghost small" data-action="assemble-refresh">${esc(t('assemble.refresh', 'Update the data'))}</button>` : '',
    !d.busy && d.data === 'ok' && d.nav !== 'todo' ? `<button class="button ghost small subtle" data-action="mmaps-rebuild" title="${esc(t('maps.rebuildHint', 'Bots walking through walls, stuck or going in straight lines: every map is built again (about an hour, in the background).'))}">${esc(t('maps.rebuild', 'Rebuild all the navigation'))}</button>` : '',
  ].join('');
  return `<div class="check maps-steps ${check.state}"><span class="check-light"></span><div><strong>${esc(t('maps.title', 'Maps of the game and navigation of the bots'))}</strong><small>${esc(t('maps.lead', 'The server takes the data of its maps (terrain, buildings) from your game; the navigation of the bots is then computed from those data. Each step needs the one before it.'))}</small>
    <ol class="map-steps">${step(1, 'game', t('maps.game', 'Your game'), d.game)}${step(2, 'data', t('maps.data', 'Data of the server (tables, terrain, buildings)'), d.data, talents)}${step(3, 'nav', t('maps.nav', 'Navigation of the bots'), d.nav === 'missing' && d.count === 1 ? 'missing1' : d.nav, bar + how)}</ol>
    ${button || links ? `<div class="button-row">${button}${links}</div>` : ''}</div></div>`;
}

function verifyView() {
  const v = App.state.verify;
  const running = App.state.verifying;
  const head = `<div class="verify-head"><div class="verify-score ${v ? (v.summary.bad ? 'bad' : v.summary.warn ? 'warn' : 'ok') : ''}">${v ? (v.summary.bad ? icon('warning') : v.summary.warn ? icon('info') : icon('check')) : icon('shield')}<div><strong>${esc(!v ? t('verify.never', 'Not checked yet') : v.summary.bad ? t('verify.bad', '{n} problem(s) to fix', { n: v.summary.bad }) : v.summary.warn ? t('verify.warn', '{n} point(s) to look at', { n: v.summary.warn }) : t('verify.ok', 'All good'))}</strong><small>${esc(v ? t('verify.when', 'Checked at {time}{deep}', { time: new Date(v.at).toLocaleTimeString(I18N.lang), deep: v.deep ? t('verify.withFiles', ', files included') : '' }) : t('verify.hint', 'A quick check reads the versions, the services and the logs.'))}</small></div></div>
    <div class="button-row"><button class="button ghost" data-action="verify-copy" title="${esc(t('verify.copyHint', 'For the support Discord: the versions of the core and the bots'))}">${icon('book')}${esc(t('verify.copy', 'Copy the versions'))}</button><button class="button ghost" data-action="verify-run" ${running ? 'disabled' : ''}>${icon('refresh')}${esc(t('verify.quick', 'Check again'))}</button><button class="button primary" data-action="verify-deep" ${running ? 'disabled' : ''}>${icon('shield')}${esc(t('verify.deep', 'Check every file'))}</button></div></div>`;
  if (!v) return `<div class="page verify">${head}${running ? `<div class="task-line">${icon('refresh')}<span>${esc(t('verify.running', 'Checking…'))}</span></div>` : ''}</div>`;
  // Two columns, each group going under the shorter one: no hole under a short group.
  const cols = [{ html: '', size: 0 }, { html: '', size: 0 }];
  GROUPS.forEach(([id, iconName, label]) => {
    const list = v.checks.filter(check => check.group === id);
    if (!list.length) return;
    const col = cols[0].size <= cols[1].size ? cols[0] : cols[1];
    col.size += 2 + list.reduce((sum, check) => sum + (check.id === 'maps.steps' ? 6 : check.state === 'ok' ? 1 : 2), 0);
    col.html += `<section class="panel verify-group"><header><h2>${icon(iconName)}${esc(t(`verify.group.${id}`, label))}</h2></header>${list.map(check => {
      if (check.id === 'maps.steps') return mapStepsView(check);
      const [title, text] = checkText(check);
      const fix = check.action?.startsWith('fix:') ? check.action.slice(4) : '';
      const action = !fix && check.action && check.state !== 'ok' ? ACTIONS[check.action] : null;
      const button = fix ? `<button class="button primary small" data-action="verify-fix" data-id="${esc(fix)}">${icon('check')}${esc(t('verify.fix', 'Fix'))}</button>`
        : action ? `<button class="button ${check.state === 'ok' || check.state === 'info' ? 'ghost' : 'primary'} small" data-action="${action[0]}" ${action[1] ? `data-id="${action[1]}"` : ''}>${esc(check.id === 'bots.installed' ? t('verify.action.bots-new', 'Install the bots') : t(`verify.action.${check.action}`, action[2]))}</button>` : '';
      return `<div class="check ${check.state}"><span class="check-light"></span><div><strong>${esc(title)}</strong>${text ? `<small>${esc(text)}</small>` : ''}</div>${button}</div>`;
    }).join('')}</section>`;
  });
  const groups = cols.map(col => `<div class="verify-col">${col.html}</div>`).join('');
  return `<div class="page verify">${head}${running ? `<div class="task-line">${icon('refresh')}<span>${esc(t('verify.running', 'Checking…'))}</span></div>` : ''}<div class="verify-cols">${groups}</div>${troubleshootView()}</div>`;
}

// Troubleshooting (folded): reinstall CoA + Bots next to the current server, then delete the old one.
const REINSTALL_STEPS = { backup: 'Backup of the databases', stop: 'Stopping the server', install: 'Downloading a fresh server', prepare: 'Preparing it from your game, bots, navigation maps', migrate: 'Copying accounts, characters, bots and realms', settings: 'Carrying your settings over', test: 'Test start', done: 'Done', failed: 'Stopped' };
function troubleshootView() {
  const s = App.state;
  const r = s.reinstall;
  const running = s.upgradeRunning && s.reinstallRunning;
  const step = REINSTALL_STEPS[s.upgradeStep] ? t(`reinstall.step.${s.upgradeStep}`, REINSTALL_STEPS[s.upgradeStep]) : '';
  const log = s.reinstallRunning || s.reinstallDone ? `<pre class="log" id="upgrade-log">${esc(s.upgradeLog.join(String.fromCharCode(10)))}</pre>` : '';
  const old = r?.previous ? `<div class="line-action">${icon('folder')}<span>${esc(t('reinstall.previous', 'Previous server kept in {path} ({size})', { path: r.previous.path, size: formatBytes(r.previous.bytes) }))}</span><button class="button ghost small" data-action="upgrade-revert" ${running ? 'disabled' : ''}>${esc(t('reinstall.back', 'Go back to it'))}</button><button class="button ghost small" data-action="reinstall-remove-old" ${running ? 'disabled' : ''}>${icon('trash')}${esc(t('reinstall.removeOld', 'Delete it'))}</button></div>` : '';
  return `<details class="panel troubleshoot" ${s.troubleshootOpen !== false ? 'open' : ''}><summary data-action="troubleshoot-toggle">${icon('shield')}${esc(t('verify.troubleshoot', 'Troubleshooting'))}</summary>
    <p class="muted">${esc(t('reinstall.what', 'When nothing else fixes the server: everything is installed again from scratch in a new folder next to this one. Your accounts, characters, bots, realms and settings are copied in. The current server stays untouched until the new one has started.'))}</p>
    <div class="button-row"><button class="button ghost" data-action="reinstall-run" ${running || s.upgradeRunning || r?.available === false ? 'disabled' : ''}>${icon('refresh')}${esc(t('reinstall.run', 'Reinstall CoA + Bots completely'))}</button>${running ? `<span class="pill warn">${esc(step)}</span>` : ''}</div>
    ${old}${log}</details>`;
}

async function runVerify(deep = false) {
  if (App.state.verifying) return;
  App.state.verifying = true;
  if (['verify', 'home'].includes(App.state.tab)) App.render();
  try { App.state.verify = await App.api.verify(deep); }
  catch (error) { toast(translateError(error.message), 'error'); }
  finally { App.state.verifying = false; if (['verify', 'home'].includes(App.state.tab)) App.render(); }
}

// ---------------------------------------------------------------- dashboard
function dashView() {
  const s = App.state;
  const dash = s.dashboard;
  const world = (s.server?.services || []).find(service => /world/i.test(service.name || service.id || ''));
  if (!dash) return `<div class="page classic">${skeleton(3)}</div>`;
  if (!dash.available) return `<div class="page classic">${emptyState('chart', t('dash.missing', 'No dashboard in this server'), t('dash.missingText', 'It comes with CoA Bots: install or update the bots.'))}</div>`;
  const state = dash.running ? t('dash.running', 'Running on localhost:{port}', { port: dash.port }) : t('dash.stopped', 'Stopped');
  return `<div class="page classic"><section class="hero classic-hero dash-hero">
    <div class="classic-main">
      <h1>${esc(t('tab.dash', 'Dashboard'))}</h1>
      <p class="status-line">${esc(t('dash.what', 'The live map of your bots, their levels, classes, groups, chat and server load. It runs on this PC only.'))}</p>
      <div class="mini-services"><span class="mini-service"><span class="light ${dash.running ? 'on' : 'off'}"></span>${esc(state)}</span>${dash.version ? `<span class="mini-service">${esc(t('dash.version', 'Version {version}', { version: dash.version }))}</span>` : ''}</div>
      <div class="button-row">
        ${dash.running
          ? `<button class="button primary" data-action="dashboard-open">${icon('chart')}${esc(t('dash.open', 'Open the dashboard'))}</button><button class="button ghost" data-action="dashboard-stop">${icon('pause')}${esc(t('dash.stop', 'Stop it'))}</button>`
          : `<button class="button primary" data-action="dashboard-launch">${icon('play')}${esc(t('dash.launch', 'Launch the dashboard'))}</button>`}
      </div>
      ${world && world.state !== 'running' ? `<p class="muted small">${icon('info')}${esc(t('dash.serverOff', 'Your server is stopped: the dashboard opens, but shows bots only while the server runs.'))}</p>` : ''}
    </div>
  </section></div>`;
}

App.pages.dash = {
  render: dashView,
  // render() calls mount() again: the status is read once per visit of the tab, not at every render.
  async mount() {
    if (App.state.dashLoading || App.state.dashFresh) return;
    App.state.dashLoading = true;
    try { App.state.dashboard = await App.api.dashboardStatus(); } catch { App.state.dashboard = { available: false }; }
    App.state.dashLoading = false;
    App.state.dashFresh = true;
    if (App.state.tab === 'dash') App.render();
  },
};

App.pages.verify = {
  render: verifyView,
  mount() {
    if (!App.state.verify && !App.state.verifying && App.state.server?.path && !App.state.server.assembly?.needed) runVerify(false);
    if (!App.state.reinstall && !App.state.reinstallLoading && App.state.server?.path) {
      App.state.reinstallLoading = true;
      App.api.reinstallPrepare().then(info => { App.state.reinstall = info; if (App.state.tab === 'verify') App.redraw(); }).catch(() => {}).finally(() => { App.state.reinstallLoading = false; });
    }
  },
};

// ---------------------------------------------------------------- home
// What the home page shows of the server: one light per service and per realm switched on (CoA and the others),
// the count of what runs, and the world starting or stopping now (a realm started from its card included).
//   services: the repack's services; realmsOn: the realms of the server info; realms: the Realms status (fresher, read
//   every 10 s), null before it is read; busy/busyKind: the realm card at work; stoppingAll/startingAll: the big button.
function homeState({ services = [], realmsOn = [], realms = null, busy = '', busyKind = '', stoppingAll = false, startingAll = false }) {
  const known = !!realms?.available && Array.isArray(realms.realms);
  const extra = (known ? realms.realms.filter(realm => !['absent', 'disabled'].includes(realm.state)) : realmsOn).map(realm => {
    let state = realm.state === 'queued' ? 'stopped' : realm.state;
    if (busy === realm.key) state = busyKind === 'stop' ? 'stopping' : state === 'running' ? 'running' : 'starting';
    if (stoppingAll && ['running', 'starting'].includes(state)) state = 'stopping';
    return { key: realm.key, name: realm.name || realmShort(realm.key), state, firstStart: !!realm.firstStart, realm: true };
  });
  const items = services.map(service => {
    const world = /world/i.test(service.id);
    let state = service.state;
    if (world && busy === 'coa') state = busyKind === 'stop' ? 'stopping' : state === 'running' ? 'running' : 'starting';
    return { key: world ? 'coa' : service.id, name: world && known ? realmShort('coa') : service.name, state, world, realm: world && known };
  }).concat(extra);
  const running = items.filter(item => item.state === 'running').length;
  // The world or realm starting or stopping now: the big button waits, the status line says which and why.
  const moving = stoppingAll ? { state: 'stopping', all: true } : startingAll ? { state: 'starting', all: true }
    : items.find(item => (item.realm || item.world) && ['starting', 'stopping'].includes(item.state)) || items.find(item => ['starting', 'stopping'].includes(item.state)) || null;
  const realmsUp = extra.filter(item => item.state === 'running');
  const baseOn = ['mysql', 'auth'].every(id => services.find(service => service.id === id)?.state === 'running');
  const worldOn = items.some(item => item.world && item.state === 'running');
  return { items, running, total: items.length, moving, realmsUp, realmsOnly: realmsUp.length > 0 && baseOn && !worldOn, worldOn };
}

// The last failed start, in the player's words: what happened and what to do.
function startFailedText(message) {
  if (!message) return '';
  if (/stopped while loading/i.test(message)) return t('home.startDied', 'The world stopped while loading. Look at Core\\Logs\\Server.log, then start the server again.');
  const slow = /still loading after (\d+) minutes/i.exec(message);
  if (slow) return t('home.startSlow', 'The world is still loading after {n} minutes. It was not stopped: this page shows it as soon as it is up.', { n: slow[1] });
  return t('home.startFailed', 'The server did not start: {error}', { error: translateError(message) });
}

function homeView() {
  const s = App.state;
  const info = s.server;
  if (!info) return `<div class="page">${skeleton(5)}</div>`;
  // The server folder changed (imported, chosen): the update and addon states were read for the old one.
  if (info.installed && s.updateFor !== info.path) {
    s.updateFor = info.path;
    setTimeout(() => {
      App.api.updateRefresh().then(state => { if (state) { s.update.state = state; if (s.tab === 'home' && !$('#dialog').open) App.redraw(); } }).catch(() => {});
      refreshAddon(true);
    }, 0);
  }
  // No server yet, or a folder kept in the settings that holds none (deleted, or a reinstall from scratch).
  if (!info.path || !info.installed) {
    const repack = s.feed?.repack;
    const p = s.importProgress;
    const pct = p?.total ? Math.floor((100 * p.done) / p.total) : null;
    const progress = p ? `<div class="hero-progress"><div class="progress${pct === null ? ' indeterminate' : ''}"><span data-pct="${pct ?? 30}"></span></div><span>${pct === null ? '' : `${pct}%`}</span></div><p class="muted small">${esc(p.phase === 'download' ? t('install.downloading', 'Downloading the server… {done} / {total}', { done: formatBytes(p.done), total: formatBytes(p.total) }) : p.phase === 'hash' ? t('import.hashing', 'Checking the zip…') : t('import.unpacking', 'Unpacking the repack… ({done}/{total} files)', { done: formatNumber(p.done), total: formatNumber(p.total) }))}</p>${p.phase === 'download' ? `<button class="button ghost small" data-action="install-cancel">${esc(t('update.cancel', 'Cancel'))}</button>` : ''}` : '';
    // The signed feed gives the server's sha256 and size: the launcher downloads and installs it itself.
    const direct = repack?.sha256 && repack?.bytes;
    const gameOk = !!s.client?.path;
    const packageVersion = (/\d+\.\d+(?:\.\d+)?/.exec(repack?.name || '') || [])[0] || repack?.release || '';
    const first = direct
      ? `<button class="split-button update" data-action="install-server" ${p || !gameOk ? 'disabled' : ''}><span class="split-main">${icon('download')}<span><strong>${esc(t('install.title', 'Install the server'))}</strong><small>${esc(t('install.package', 'SquidBots {version} · {size}', { version: packageVersion, size: formatBytes(repack.bytes) }))}</small><small class="muted">${esc(t('install.hint', 'Downloaded and installed by the launcher, in an empty folder you choose.'))}</small></span></span></button>${progress}`
      : `<button class="split-button ready" data-tab="server"><span class="split-main">${icon('download')}<span><strong>${esc(t('home.install', 'Install'))}</strong></span></span></button>`;
    return `<div class="page classic"><section class="hero classic-hero"><div class="classic-main"><h1>${esc(t('home.title', 'My server'))}</h1><p class="status-line">${esc(direct ? t('assemble.noServer', 'No server yet: the launcher downloads our server (about 150 MB, without any game data), then takes the game data from your own client.') : t('home.noServer', 'No server yet: install the CoA repack with its bots in a few clicks, or show the folder of the one you have.'))}</p>
      ${direct ? `<ol class="setup-steps">
        <li class="${gameOk ? 'done' : 'current'}"><span class="step-num">${gameOk ? icon('check') : '1'}</span><div class="step-body"><strong>${esc(t('setup.game', 'Your game'))}</strong><small>${esc(gameOk ? s.client.path : t('setup.gameHint', 'The server takes its game data from your own CoA client.'))}</small></div><button class="button ${gameOk ? 'ghost small' : 'primary'}" data-action="client-locate">${icon('folder')}${esc(gameOk ? t('setup.change', 'Change') : t('setup.pickGame', 'Choose the game folder'))}</button></li>
        <li class="${gameOk ? 'current' : 'locked'}"><span class="step-num">2</span><div class="step-body">${first}${gameOk ? '' : `<small class="muted">${esc(t('setup.gameFirst', 'Choose your game folder first.'))}</small>`}</div></li>
      </ol>` : `<div class="button-row">${first}</div>`}
      <details class="other-ways"><summary>${esc(t('setup.otherWays', 'Other ways to install…'))}</summary><div class="button-row"><button class="button ghost" data-action="server-choose">${icon('folder')}${esc(t('home.haveServer', 'I already have a server folder'))}</button></div></details></div></section><div class="fresh-extras">${feedNewsRow()}</div></div>`;
  }
  // A server without game data: prepared from the player's own client before anything else.
  const asm = info.assembly;
  if (asm?.applies && asm.needed) return `<div class="page classic"><section class="hero classic-hero"><div class="classic-main"><h1>${esc(t('home.title', 'My server'))}</h1>${assemblyCard(asm)}</div></section></div>`;
  const services = info.services || [];
  // CoA world stopped, one or more realms running on MySQL and the login: the server runs, with them.
  const home = homeState({ services, realmsOn: info.realmsOn || [], realms: App.state.realms, busy: App.state.realmBusy || '', busyKind: App.state.realmBusyKind || '', stoppingAll: !!App.state.stoppingAll, startingAll: !!App.state.startingAll });
  const { running, moving, realmsOnly, worldOn } = home;
  const realmsOn = home.realmsUp;
  const all = (services.length && services.every(service => service.state === 'running')) || realmsOnly;
  const foreign = services.find(service => service.state === 'foreign');
  // The world runs but its console does not answer (bots being created at a first start): stopping would only
  // time out, so the button waits.
  const busy = all && !realmsOnly && s.live?.running && s.live.consoleBusy;
  // Silent for more than 20 minutes: not bot creation any more, the world is stuck (a shutdown that never ends).
  const stuck = busy && s.live.busyFor > 20 * 60 * 1000;
  // Loading for longer than any start, the launcher not starting it (seen from the repack's state): stuck too.
  const loadStuck = !App.state.startingAll && !App.state.stoppingAll && services.some(service => /world/i.test(service.id) && service.state === 'starting' && service.stuck);
  const failed = !worldOn && !moving && !realmsOnly ? startFailedText(s.startFailed) : '';
  // A realm (CoA included) starting or stopping from its card: named, so nobody presses Start a second time.
  const movingName = moving?.realm ? moving.name : '';
  const button = loadStuck ? ['warning', t('home.forceStop', 'Force the world to stop'), 'world-force-stop', 'ready']
    : moving ? ['refresh', movingName ? (moving.state === 'starting' ? t('home.realmStarting', '{name} is starting…', { name: movingName }) : t('home.realmStopping', '{name} is stopping…', { name: movingName })) : moving.state === 'starting' ? t('server.startingAll', 'Starting the server…') : t('server.stoppingAll', 'Stopping the server…'), '', 'busy']
    : stuck ? ['warning', t('home.forceStop', 'Force the world to stop'), 'world-force-stop', 'ready']
    : busy ? ['refresh', t('home.botsCreating', 'Bots on the way…'), '', 'busy']
    // The big button follows the world: MySQL alone (a crash of the world, a database task) still offers to start.
    : worldOn || realmsOnly ? ['pause', t('home.stop', 'Stop the server'), 'service-stop-all', 'ready'] : ['play', t('home.start', 'Start the server'), 'service-start-all', 'update'];
  // The world's start goes on past its script: it applies the SQL updates of an install or an update.
  const updating = !App.state.stoppingAll && (info.services || []).some(service => service.updating);
  const status = App.state.stoppingAll ? t('server.stoppingAll', 'Stopping the server…') : updating ? t('server.dbUpdating', 'First start: the database is being updated, this can take several minutes. Keep the launcher open.') : App.state.startingAll ? t('server.startingAll', 'Starting the server…') : loadStuck ? t('home.loadStuckText', 'The world has been loading for longer than any start without opening: it is stuck. Force it to stop, then start the server again.') : stuck ? t('home.stuckText', 'The world has not answered for {n} minutes: it is stuck. Force it to stop, then start the server again.', { n: Math.round(s.live.busyFor / 60000) })
    : movingName && moving.state === 'starting' ? (moving.firstStart ? t('home.realmFirstStart', '{name} is starting: first start, a few minutes (auction house, new bots). No need to press Start again.', { name: movingName }) : t('home.realmStartingText', '{name} is starting: about a minute.', { name: movingName }))
    : movingName ? t('home.realmStoppingText', '{name} is stopping: it saves its characters and bots first.', { name: movingName })
    : failed ? failed
    : busy ? t('home.botsCreatingText', 'The server is creating its bots (about 10 minutes at a first start). Do not close it: it can be stopped as soon as it answers again.')
    : foreign ? t('home.foreign', '{name}: port {port} is taken by another program.', { name: foreign.name, port: foreign.port })
    // The address the players use: this PC, or the one given in "Who can join" when the server is open.
    : all ? t(realmsOnly ? 'home.runningRealms' : 'home.runningAt', realmsOnly ? 'Your server is running ({realms}). Players connect to {address}.' : 'Your server is running. Players connect to {address}.', { realms: realmsOn.map(realm => realm.name).join(', '), address: `${s.network?.mode === 'open' ? s.network.address : '127.0.0.1'}${info.ports?.auth && info.ports.auth !== 3724 ? `:${info.ports.auth}` : ''}` }) : running ? t('server.partial', '{n} of {total} services running', { n: running, total: home.total }) : t('server.allStopped', 'The server is stopped');
  const v = s.verify;
  const verifyText = s.verifying ? t('verify.running', 'Checking…') : !v ? t('verify.never', 'Not checked yet') : v.summary.bad ? t('verify.bad', '{n} problem(s) to fix', { n: v.summary.bad }) : v.summary.warn ? t('verify.warn', '{n} point(s) to look at', { n: v.summary.warn }) : t('verify.ok', 'All good');
  const verifyState = !v ? '' : v.summary.bad ? 'bad' : v.summary.warn ? 'warn' : 'ok';
  const dash = s.dashboard;
  // A light for each service and each realm switched on, with its state in words on hover.
  const stateWord = { running: t('realms.running', 'Running'), starting: t('realms.starting', 'Starting…'), stopping: t('realms.stopping', 'Stopping…') };
  const lights = home.items.map(item => `<span class="mini-service" title="${esc(stateWord[item.state] || t('realms.stopped', 'Stopped'))}"><span class="light ${item.state === 'running' ? 'on' : item.state === 'starting' || item.state === 'stopping' ? 'busy' : 'off'}"></span>${esc(item.name)}</span>`).join('');
  // Something runs without the world (MySQL alone...): it can be stopped from here.
  const menu = [...(running && !worldOn && !realmsOnly ? [['service-stop-all', '', t('home.menuStopRest', 'Stop what is running ({n} of {total})', { n: running, total: home.total })]] : []), ['srv-tab', 'services', t('home.menuServices', 'Services one by one')], ['srv-tab', 'backups', t('srv.tab.backups', 'Backups')], ['server-folder', '', t('home.menuFolder', 'Open the server folder')],
    ['instance-new', '', t('home.menuNew', 'Create a new server (clean instance)…')], ['instance-add', '', t('home.menuAdd', 'Add a repack folder I unpacked…')], ['instance-pick', '', t('home.menuSwitch', 'My servers…')]];
  return `<div class="page classic">${asm?.applies ? clientBanner(asm) + mmapsBanner(asm.mmaps) : ''}${info.mmapsRestart ? `<div class="update-banner"><i class="dot"></i><span>${esc(t('assemble.mmapsRestart', 'The navigation maps of the bots are ready. Restart the server so it uses all of them.'))}</span><button class="button primary small" data-action="server-restart">${icon('refresh')}${esc(t('assemble.restart', 'Restart the server'))}</button></div>` : ''}
    <section class="hero classic-hero server-hero">${Season.note()}${homeLinks()}
      <div class="classic-main">
        <h1>SquidBots JS-CoA</h1>
        <p class="status-line ${foreign ? 'bad' : ''}">${esc(status)}</p>${movingName ? '<div class="progress indeterminate home-moving"><span></span></div>' : ''}
        <div class="mini-services">${lights}</div>
        <div class="play-row"><div class="split-button ${button[3]}">
          <button class="split-main" data-action="${button[2]}" ${button[2] ? '' : 'disabled'} title="${esc(info.bots?.installed ? t('home.withBots', 'Database, login, world and bots') : t('home.withoutBots', 'Database, login and world'))}">${icon(button[0])}<span><strong>${esc(button[1])}</strong><small>${esc(info.bots?.installed ? t('home.withBots', 'Database, login, world and bots') : t('home.withoutBots', 'Database, login and world'))}</small></span></button>
          <button class="split-more" data-action="play-menu" aria-label="${esc(t('classic.more', 'More'))}">${icon('chevron')}</button>
          <div class="split-menu" id="play-menu" hidden>${menu.map(([action, id, label]) => `<button data-action="${action}" ${id ? `data-id="${id}"` : ''}>${esc(label)}</button>`).join('')}</div>
        </div>
        ${playButton()}
      </div>${App.state.addon?.clientTooNew ? `<p class="client-old">${icon('warning')}<span>${esc(t('home.clientTooNew', 'Your Ascension client is newer than this server handles ({file}): {note}', { file: App.state.addon.clientTooNew.file, note: App.state.addon.clientTooNew.note?.[App.state.settings.language] || App.state.addon.clientTooNew.note?.en || '' }))}</span></p>` : ''}${App.state.addon?.clientOutdated ? `<p class="client-old">${icon('warning')}<span>${esc(t('home.clientOld', 'Your Ascension client is not up to date ({file} is missing or old): open the official Ascension launcher once to update it (Manastorm needs it).', { file: App.state.addon.clientOutdated }))}</span></p>` : ''}
        <label class="check home-restart"><input type="checkbox" data-setting="restartWorldOnCrash" data-page-setting="1" ${s.settings.restartWorldOnCrash ? 'checked' : ''}><span>${esc(t('settings.restartOnCrash', 'Start the world again after a crash (3 times an hour at most)'))}</span></label>
        <span class="chip classic-folder" title="${esc(info.path)}">${icon('folder')}<span>${esc(info.path)}</span></span>
      </div>
      <aside class="classic-side">${updateCard()}${componentCards()}
        <button class="side-card" ${s.update?.state?.state === 'available' ? 'data-action="update-open"' : 'data-tab="verify"'}>${icon('layers')}<span><strong>${esc(t('home.core', 'Core'))}</strong><small>${esc(shortRelease(info.details?.release || info.version) || '—')}</small></span>${s.config.hasUpdates ? `<span class="card-tool" role="button" data-action="update-check" title="${esc(t('settings.checkRepack', 'Check for a repack and bots update'))}">${icon('refresh')}</span>` : ''}${s.updates.core || s.update?.state?.state === 'available' ? '<i class="dot"></i>' : icon('next')}</button>
        <button class="side-card" data-tab="verify">${icon('bot')}<span><strong>CoA Bots</strong><small>${esc(info.bots?.installed ? `${info.bots.version}${info.bots.builtFor ? ` · ${shortRelease(info.bots.builtFor)}` : ''}` : t('bots.notInstalled', 'Not installed'))}</small></span><span class="card-tool" role="button" data-action="srv-tab" data-id="settings" title="${esc(t('srv.tab.settings', 'Server settings'))}">${icon('settings')}</span>${s.updates.bots ? '<i class="dot"></i>' : icon('next')}</button>
        <button class="side-card verify-card ${verifyState}" data-tab="verify">${icon('shield')}<span><strong>${esc(t('tab.verify', 'Verification'))}</strong><small>${esc(verifyText)}</small></span>${icon('next')}</button>
        ${addonCard()}
        ${dash?.available ? `<button class="side-card" data-action="${dash.running ? 'dashboard-open' : 'dashboard-start'}">${icon('chart')}<span><strong>${esc(t('home.dashboard', 'Bots dashboard'))}</strong><small>${esc(dash.running ? t('home.dashboardOpen', 'Running on localhost:{port}: open it', { port: dash.port }) : t('home.dashboardStart', 'Map, bots, stats, chat: start it'))}</small></span>${icon('next')}</button>` : ''}
        ${typeof mindTile === 'function' ? mindTile() : ''}
        <button class="side-card" data-action="network-open">${icon('globe')}<span><strong>${esc(t('net.card', 'Who can join'))}</strong><small>${esc(s.network?.mode === 'open' ? t('net.cardOpen', 'Other PCs: {address}', { address: s.network.address }) : t('net.cardLocal', 'This PC only'))}</small></span>${icon('next')}</button>
        ${botLangControl('home')}
      </aside>
    </section>
    ${feedNewsRow(false)}
    ${!App.state.feed?.news?.length && (s.news || []).filter(item => item.area !== 'client').length ? `<section class="news-row"><h2>${esc(t('classic.news', 'Latest news'))}</h2><div class="news-grid">${newsCards((s.news || []).filter(item => item.area !== 'client'))}</div></section>` : ''}
  </div>`;
}

// The feed announces a repack whose release differs from the one installed here.
// Play: the game client of this PC. Dimmed while no game folder is known; a click then asks for it.
function playButton() {
  const client = App.state.addon?.client;
  return `<button class="play-game${client ? '' : ' unset'}" data-action="game-play" title="${esc(client ? t('home.playIn', 'Start the game: {path}', { path: client }) : t('home.playPick', 'Choose your game folder (the one with Ascension.exe), then play'))}">${icon('play')}<span>${esc(t('home.play', 'Play'))}</span></button>`;
}
App.actions['game-play'] = button => guard(async () => {
  const info = App.state.server;
  const world = info?.services?.find(service => /world/i.test(service.id));
  const startServer = !!info?.installed && !!world && world.state !== 'running' && !(info.realmsOn || []).length;
  if (startServer) toast(t('home.playStarting', 'The server starts first; the game opens as soon as the world is ready (a few minutes).'));
  const result = await App.api.gamePlay({ startServer });
  if (!result?.started) return;
  toast(t('home.playStarted', 'The game is starting.'), 'success');
  if (typeof refreshAddon === 'function') refreshAddon(true);
}, button);

// Top links of the home: the bots help, and the Discord of the edition (its discordUrl, always shown; the feed's
// invite only when the edition has none).
function homeLinks() {
  const help = `<button class="link-button" data-action="source-link" data-id="botsHelp">${icon('book')}${esc(t('home.botsHelp', 'Bots help'))}</button>`;
  const discord = App.state.config?.discord ? `<button class="link-button" data-action="discord">${icon('discord')}${esc(t('home.joinDiscord', 'Join Discord'))}</button>`
    : App.state.feed?.discord?.invite ? `<button class="link-button" data-action="feed-open" data-kind="discord">${icon('discord')}${esc(t('home.joinDiscord', 'Join Discord'))}</button>` : '';
  return `<span class="news-links">${discord}${help}</span>`;
}

function feedNewsRow(links = true) {
  const notes = App.state.notes || [];
  const news = notes.length ? notes : App.state.feed?.news || [];
  if (!news.length) return '';
  const title = esc(notes.length ? t('home.lastPatch', 'Last patch note') : t('home.announcements', 'News'));
  const discord = links ? homeLinks() : '';
  return `<section class="news-row">${discord}<div class="news-live"><div class="news-grid one">${news.slice(0, 1).map((item, index) => `<article class="news-card ${notes.length ? 'bots' : 'news'}" data-action="${notes.length ? 'note-open' : 'feed-news'}" data-index="${index}" tabindex="0" role="button"><div class="news-art"><h2>${title}</h2>${icon(notes.length ? 'bot' : 'book')}</div><div class="news-text"><small>${esc(item.date)}</small><strong>${esc(item.title)}</strong><p>${esc(item.summary || item.text)}</p></div></article>`).join('')}</div>${liveView()}</div></section>`;
}

// ---------------------------------------------------------------- live state of the server (home)
function liveView() {
  const l = App.state.live;
  if (!App.state.server?.installed) return '';
  // The server info arrived after the first reading: read now rather than in 10 s.
  if (l === undefined) setTimeout(refreshLive, 0);
  const tile = (iconName, label, value, hint = '') => `<div class="live-tile">${icon(iconName)}<span><small>${esc(label)}</small><strong>${esc(value)}</strong>${hint ? `<em>${esc(hint)}</em>` : ''}</span></div>`;
  if (!l?.running) {
    const s = App.state;
    const moving = homeState({ services: s.server?.services || [], realmsOn: s.server?.realmsOn || [], realms: s.realms, busy: s.realmBusy || '', busyKind: s.realmBusyKind || '' }).moving;
    const text = moving?.realm && moving.state === 'starting' ? t('live.realmStarting', '{name} is starting: its figures appear here as soon as it runs.', { name: moving.name }) : t('live.stopped', 'The figures appear here while the server runs: players, bots, tick and memory.');
    return `<section class="live"><h3>${esc(t('live.title', 'Server live'))}</h3><p class="muted">${esc(text)}</p></section>`;
  }
  const dash = value => (value === null || value === undefined ? '—' : value);
  const tick = l.tickMean ?? l.tick;
  // Bots still logging in (fewer than the number set): the server is slower meanwhile, and that is expected.
  const arriving = l.bots?.target && l.bots.count < Math.floor(l.bots.target * 0.95);
  if (!arriving) App.state.waitClosed = false;
  return `<section class="live"><h3>${esc(t('live.title', 'Server live'))}${l.realmOnly && !l.realms ? `<span class="live-realms">${realmEmblem(l.realmOnly, 16)}${esc(l.realmName || realmTitle(l.realmOnly))}</span>` : ''}${l.realms ? `<span class="live-realms">${icon('globe')}${esc(t('live.allRealms', 'All {n} realms: {players} players · {bots} bots in game', { n: l.realms.count, players: l.realms.players, bots: l.realms.bots }))}</span>` : ''}${arriving ? `<span class="live-arriving" title="${esc(t('live.arrivingHint', 'While they log in, the server is slower (high tick): this is normal. Wait a few minutes until all of them are there.'))}">${icon('bot')}${esc(t('live.arrivingTitle', 'The bots are arriving in your realm: {count} / {target}', { count: l.bots.count, target: l.bots.target }))}${progressBar({ total: l.bots.target, completed: l.bots.count }).html}</span>` : ''}</h3><div class="live-body"><div class="live-grid">
    ${tile('user', t('live.players', 'Players'), dash(l.players))}
    ${tile('bot', t('live.bots', 'Bots in game'), l.bots ? String(l.bots.count) : '—', l.bots && Number.isFinite(l.bots.inCombat) ? t('live.inCombat', '{n} in combat', { n: l.bots.inCombat }) : '')}
    ${tile('refresh', t('live.tick', 'Tick'), tick === null || tick === undefined ? '—' : `${tick} ms`, arriving && tick > 150 ? t('live.tickLoading', 'bots arriving') : tick > 150 ? t('live.tickSlow', 'slow') : tick !== null && tick !== undefined ? t('live.tickOk', 'smooth') : '')}
    ${tile('database', t('live.memory', 'Memory'), l.memory ? formatBytes(l.memory) : '—')}
    ${tile('play', t('live.uptime', 'Up for'), uptimeSeconds(l.uptime) ? formatCompactDuration(uptimeSeconds(l.uptime)) : '—')}
    ${tile('bug', t('live.crashes', 'Crashes (7 days)'), l.crashes ? String(l.crashes.count) : '—', l.crashes?.last ? t('live.lastCrash', 'last: {date}', { date: formatDate(l.crashes.last, true) }) : l.crashes ? t('live.noCrash', 'none') : '')}
  </div>${homeAccount()}</div>${arriving && !App.state.waitClosed ? `<p class="live-wait live-toast">${icon('info')}<span>${esc(t('live.waitLogin', 'Wait a little before logging in: the server is bringing its bots into the world. The game is slower until they are all there.'))}</span><button class="icon-button" data-action="live-wait-close" title="${esc(t('common.close', 'Close'))}">${icon('close')}</button></p>` : ''}</section>`;
}

// "Server uptime: 1 Day(s) 2 Hour(s) 5 Minute(s) 3 Second(s)" from the world console, in seconds.
function uptimeSeconds(text) {
  const units = { day: 86400, hour: 3600, minute: 60, second: 1 };
  let total = 0;
  for (const [, n, unit] of String(text || '').matchAll(/(\d+)\s*(day|hour|minute|second)/gi)) total += Number(n) * units[unit.toLowerCase()];
  return total;
}

// Read every 10 s while the home page is shown, and at once when it opens.
let liveBusy = false;
// The first login, on the home page: the account to create, then where to log in (the full form stays in Management).
function homeAccount() {
  return `<div class="live-account"><strong>${icon('user')}${esc(t('server.account', 'Game account'))}</strong>
    <p class="muted small">${esc(t('home.accountHint', 'Create your game accounts here.'))}</p>
    <form id="home-account" class="home-account-form"><input id="ha-name" maxlength="17" placeholder="${esc(t('server.accountName', 'Account name'))}" autocomplete="off"><input id="ha-password" type="password" maxlength="16" placeholder="${esc(t('server.password', 'Password'))}" autocomplete="new-password">${accountRights()}<button class="button ghost small" type="button" data-action="accounts-open">${esc(t('accounts.open', 'Rights of the accounts'))}</button><button class="button primary small" type="submit">${esc(t('server.create', 'Create'))}</button></form></div>`;
}

App.actions['live-wait-close'] = () => { App.state.waitClosed = true; document.querySelector('.live-toast')?.remove(); };

async function refreshLive() {
  if (liveBusy || App.state.tab !== 'home' || !App.state.server?.installed || document.hidden) return;
  liveBusy = true;
  try { App.state.live = await App.api.liveStats(); } catch { App.state.live = null; }
  // The dashboard tile too (Pilote 29/11): a dashboard that died went on showing « Running » until the Dashboard tab.
  try { App.state.dashboard = await App.api.dashboardStatus(); } catch {}
  liveBusy = false;
  if (App.state.tab !== 'home' || $('#dialog').open || document.querySelector('.split-menu:not([hidden])')) return;
  // An account being typed is kept: only the figures are redrawn.
  const form = $('#home-account');
  // (A checkbox always has a value: only the text fields count.)
  const typing = form && (form.contains(document.activeElement) || [...form.querySelectorAll('input:not([type=checkbox])')].some(input => input.value));
  const live = $('section.live');
  if (typing && live && App.state.live?.running) {
    // The figures, the title with the bots arriving and the wait notice are redrawn; the account card stays.
    const fresh = document.createElement('div');
    fresh.innerHTML = liveView();
    for (const part of ['h3', '.live-grid']) { const next = fresh.querySelector(`section.live ${part}`); const now = live.querySelector(part); if (next && now) now.replaceWith(next); }
    const toast = fresh.querySelector('.live-toast');
    live.querySelector('.live-toast')?.remove();
    if (toast) live.append(toast);
    if (typeof applyBars === 'function') applyBars(live);
  } else App.redraw();
}
setInterval(refreshLive, 10000);
setTimeout(refreshLive, 1500);

// ---------------------------------------------------------------- console
App.state.consoleLog = [];
const CONSOLE_QUICK = ['server info', 'account onlinelist', 'playerbots rndbot stats'];
// The console page: the server commands, or SQL on the repack databases (for what the support asks).
function consoleTabs() {
  const mode = App.state.consoleMode || 'commands';
  return `<nav class="subtabs console-modes">${[['commands', 'terminal', t('console.modeCommands', 'Server commands')], ['sql', 'database', t('console.modeSql', 'SQL')]].map(([id, iconName, label]) => `<button class="subtab${mode === id ? ' active' : ''}" data-action="console-mode" data-id="${id}">${icon(iconName)}<span>${esc(label)}</span></button>`).join('')}</nav>`;
}
App.state.sql = { query: '', allow: false, results: null, error: '', busy: false };
const SQL_QUICK = [
  ['console.sqlManastorm', 'Check Manastorm', 'SELECT guid, id, map FROM acore_world.gameobject WHERE guid IN (6901535, 6901536);\nSELECT * FROM acore_world.manastorm_hub_return;'],
  ['console.sqlRealms', 'Realms', 'SELECT id, name, address, port, flag FROM acore_auth.realmlist;'],
  ['console.sqlAccounts', 'Accounts', 'SELECT id, username, last_login FROM acore_auth.account WHERE username NOT LIKE \'RNDBOT%\' ORDER BY id;'],
];
function sqlView() {
  const q = App.state.sql;
  const table = result => `<div class="sql-result"><code class="console-cmd">${esc(result.statement.slice(0, 160))}</code>${result.columns.length ? `<div class="sql-table-wrap"><table class="sql-table"><thead><tr>${result.columns.map(col => `<th>${esc(col)}</th>`).join('')}</tr></thead><tbody>${result.rows.map(row => `<tr>${row.map(cell => `<td class="${cell === null ? 'null' : ''}">${esc(cell === null ? 'NULL' : cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><small class="muted">${esc(t('console.sqlRows', '{n} row(s)', { n: result.total }))}${result.total > result.rows.length ? ` · ${esc(t('console.sqlFirst', 'first {n} shown', { n: result.rows.length }))}` : ''}</small>` : `<small class="muted">${esc(result.changed === null || result.changed === undefined ? t('console.sqlDone', 'Done (no rows returned).') : t('console.sqlChanged', 'Done: {n} row(s) changed.', { n: result.changed }))}</small>`}</div>`;
  const results = q.error ? `<pre class="bad">${esc(q.error)}</pre>` : q.results ? `${q.results.backup ? `<p class="muted small">${icon('database')}${esc(t('console.sqlBackup', 'A backup was made first: {name} (Settings > Backups).', { name: q.results.backup }))}</p>` : ''}${q.results.results.map(table).join('')}<div class="button-row"><button class="button ghost small" data-action="sql-copy">${icon('copy')}${esc(t('console.sqlCopy', 'Copy the result'))}</button></div>` : `<p class="muted">${esc(t('console.sqlEmpty', 'Type a query, for example one the support sent you, then Run.'))}</p>`;
  return `<section class="panel console-panel sql-panel"><header><h2>${icon('database')}${esc(t('console.sqlTitle', 'SQL'))}</h2><div class="button-row">${SQL_QUICK.map(([key, label], index) => `<button class="button ghost small" data-action="sql-quick" data-index="${index}">${esc(t(key, label))}</button>`).join('')}</div></header>
    <p class="muted small">${esc(t('console.sqlHint', 'Queries on the databases of this server (acore_auth, acore_characters, acore_world, acore_playerbots). Reading only (SELECT, SHOW, DESCRIBE) unless you allow changes below. MySQL is started if needed.'))}</p>
    <textarea id="sql-input" class="sql-input" spellcheck="false" rows="5" placeholder="SELECT * FROM acore_auth.realmlist;">${esc(q.query)}</textarea>
    <div class="sql-bar"><label class="check"><input type="checkbox" id="sql-allow" ${q.allow ? 'checked' : ''}><span>${esc(t('console.sqlAllow', 'Allow changes (a backup is made first)'))}</span></label><span class="spacer"></span><button class="button primary small" data-action="sql-run" ${q.busy ? 'disabled' : ''}>${icon('play')}${esc(q.busy ? t('console.sqlRunning', 'Running…') : t('console.sqlRun', 'Run'))}</button></div>
    <div class="sql-results">${results}</div>
  </section>`;
}

function consoleView() {
  if ((App.state.consoleMode || 'commands') === 'sql') return `<div class="page classic">${consoleTabs()}${sqlView()}</div>`;
  const log = App.state.consoleLog.map(entry => `<div class="console-entry"><code class="console-cmd">${entry.realm ? realmEmblem(entry.realm, 16) : ''}AC&gt; ${esc(entry.command)}</code><pre class="${entry.error ? 'bad' : ''}">${esc(entry.output)}</pre></div>`).join('');
  const realm = App.state.consoleRealm || 'coa';
  if (!App.state.realms && App.state.server?.path) loadRealms();
  return `<div class="page classic"><div class="srv-tabs-row console-row">${consoleTabs()}${realmPicker(realm, 'console-realm')}</div>${createdRealms().length > 1 ? realmBanner(realm, t('realms.consoleOn', 'The commands go to this realm only.')) : ''}<section class="panel console-panel">
    <header><h2>${icon('terminal')}${esc(t('console.title', 'World console'))}</h2><div class="button-row">${CONSOLE_QUICK.map(command => `<button class="button ghost small" data-action="console-quick" data-command="${esc(command)}">${esc(command)}</button>`).join('')}<button class="button ghost small" data-action="chars-dialog">${icon('download')}${esc(t('chars.title', 'Export / import a character'))}</button></div></header>
    <p class="muted small">${esc(t('console.hint', 'The server commands, as in World_Console.bat (the worldserver must run). Up and down arrows bring back the last commands.'))}</p>
    <div class="console-log" id="console-log">${log || `<p class="muted">${esc(t('console.empty', 'Type a command below, for example server info.'))}</p>`}</div>
    <form class="console-form" id="console-form"><span>AC&gt;</span><input id="console-input" autocomplete="off" spellcheck="false" maxlength="500" placeholder="server info"><button class="button primary small" type="submit">${esc(t('console.send', 'Send'))}</button></form>
  </section></div>`;
}
let consoleHistory = [];
let consoleIndex = -1;
async function consoleSend(command) {
  command = String(command || '').trim();
  if (!command) return;
  if (/^\.?server (shutdown|restart)/i.test(command) && !(await confirmDialog({ title: t('console.stopTitle', 'Stop the server?'), body: esc(t('console.stopBody', 'This command stops the worldserver for everyone connected.')), confirm: t('console.stopConfirm', 'Send it'), danger: true }))) return;
  consoleHistory = [command, ...consoleHistory.filter(item => item !== command)].slice(0, 30);
  consoleIndex = -1;
  const realm = App.state.consoleRealm && App.state.consoleRealm !== 'coa' ? App.state.consoleRealm : '';
  const entry = { command, output: t('console.waiting', '…'), realm: realm || 'coa' };
  App.state.consoleLog = [...App.state.consoleLog, entry].slice(-60);
  App.render();
  try { entry.output = (await App.api.consoleRun(command, realm)) || t('console.noOutput', '(no answer)'); }
  catch (error) { entry.output = translateError(error.message); entry.error = true; }
  if (App.state.tab === 'console') App.render();
}
Object.assign(App.actions, {
  'console-mode': button => { App.state.consoleMode = button.dataset.id; App.render(); },
  'sql-quick': button => { const item = SQL_QUICK[Number(button.dataset.index)]; if (item) { App.state.sql.query = item[2]; App.render(); } },
  'sql-run': button => guard(async () => {
    const q = App.state.sql;
    q.query = $('#sql-input')?.value || q.query;
    q.allow = !!$('#sql-allow')?.checked;
    if (q.allow && !(await confirmDialog({ title: t('console.sqlConfirmTitle', 'Run with changes allowed?'), body: esc(t('console.sqlConfirmBody', 'A query that changes the databases cannot be undone by itself: a backup of the databases is made first, restore it from Settings > Backups if needed.')), confirm: t('console.sqlRun', 'Run') }))) return;
    q.busy = true; q.error = ''; App.render();
    try { q.results = await App.api.sqlRun(q.query, q.allow); }
    catch (error) { q.results = null; q.error = translateError(error.message); }
    finally { q.busy = false; if (App.state.tab === 'console') App.render(); }
  }, button),
  'sql-copy': () => {
    const r = App.state.sql.results;
    if (!r) return;
    const text = r.results.map(item => [item.statement, item.columns.join('\t'), ...item.rows.map(row => row.map(cell => cell === null ? 'NULL' : cell).join('\t'))].join('\n')).join('\n\n');
    navigator.clipboard.writeText(text).then(() => toast(t('console.sqlCopied', 'Copied: paste it on Discord.'), 'success')).catch(() => {});
  },
});
App.pages.console = {
  render: consoleView,
  mount() {
    const log = $('#console-log');
    if (log) log.scrollTop = log.scrollHeight;
    const input = $('#console-input');
    if (!input || input.dataset.bound) return;
    input.dataset.bound = '1';
    // The page stays at its top (the SQL / commands switch), the cursor goes in the field.
    input.focus({ preventScroll: true });
    $('#view')?.scrollTo({ top: 0 });
    $('#console-form').addEventListener('submit', event => { event.preventDefault(); const value = input.value; input.value = ''; consoleSend(value); });
    input.addEventListener('keydown', event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      consoleIndex = Math.max(-1, Math.min(consoleHistory.length - 1, consoleIndex + (event.key === 'ArrowUp' ? 1 : -1)));
      input.value = consoleIndex >= 0 ? consoleHistory[consoleIndex] : '';
    });
  },
};
Object.assign(App.actions, { 'console-quick': button => consoleSend(button.dataset.command) });

// One character to another PC or server: the world console writes it to a file (pdump), or reads one into an account.
async function charsDialog() {
  // The lists of the server (characters of the players, game accounts); typed by hand when MySQL cannot be read.
  const list = await App.api.charsList().catch(() => null);
  const pick = `<input id="chars-name" maxlength="24" list="chars-names" autocomplete="off" placeholder="${esc(t('chars.name', 'Character name'))}"><datalist id="chars-names">${(list?.characters || []).map(item => `<option value="${esc(item.name)}">${esc(t('chars.level', 'level {n}', { n: item.level }))} · ${esc(item.account)}</option>`).join('')}</datalist>`;
  const account = `<input id="chars-account" maxlength="20" list="chars-accounts" autocomplete="off" placeholder="${esc(t('chars.account', 'Game account'))}"><datalist id="chars-accounts">${(list?.accounts || []).map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>`;
  dialog.open(`${dialog.header(t('chars.title', 'Export / import a character'))}<div class="dialog-content">
    <p class="muted small">${esc(t('chars.hint', 'The world must run. The file (.sql) goes to the Characters folder of the server: copy it to the other PC, then import it there into a game account.'))}</p>
    <h3>${icon('download')}${esc(t('chars.export', 'Export'))}</h3>
    <label class="chars-label">${esc(t('chars.which', 'The character to export'))}</label>
    <div class="button-row">${pick}<button class="button primary small" data-action="chars-export">${esc(t('chars.exportButton', 'Export to a file'))}</button></div>
    <h3>${icon('folder')}${esc(t('chars.import', 'Import'))}</h3>
    <label class="chars-label">${esc(t('chars.into', 'The game account that receives it'))}</label>
    <div class="button-row">${account}<button class="button primary small" data-action="chars-import">${esc(t('chars.importButton', 'Choose the file and import'))}</button></div>
    <p class="muted small">${esc(t('chars.importHint', 'The account must exist (Game account card) and have a free character slot. A character of the same name gets a rename at its next login.'))}</p>
  </div>`);
}
Object.assign(App.actions, {
  'chars-dialog': button => guard(() => charsDialog(), button),
  'chars-export': button => guard(async () => { const result = await App.api.charsExport($('#chars-name').value.trim()); toast(t('chars.exported', 'Character written: {file}', { file: result.file }), 'success'); }, button),
  'chars-import': button => guard(async () => { const result = await App.api.charsImport($('#chars-account').value.trim()); if (result) toast(t('chars.imported', 'Character imported. Log in to see it.'), 'success'); }, button),
});

// The community server beside the news: who is online when its widget is public, and a join button.
function discordPanel() {
  const discord = App.state.feed?.discord;
  if (!discord) return '';
  const live = discord.live;
  const members = (live?.members || []).map(member => `<li><i class="presence ${esc(member.status)}"></i>${esc(member.name)}</li>`).join('');
  return `<aside class="discord-card">
    <header>${icon('discord')}<div><strong>${esc(discord.name || live?.name || 'Discord')}</strong><small>${live ? `<i class="presence online"></i>${esc(t('home.discordOnline', '{n} online', { n: live.online }))}` : esc(t('home.discordCommunity', 'Community'))}</small></div></header>
    ${members ? `<ul class="discord-members">${members}</ul>` : `<p>${esc(discord.text || t('home.discordText', 'Help, news, bug reports and ideas: join the players of the realm.'))}</p>`}
    ${discord.invite || live?.invite ? `<button class="button primary" data-action="feed-open" data-kind="discord">${icon('external')}${esc(t('home.discordJoin', 'Join the Discord'))}</button>` : ''}
  </aside>`;
}

// A new launcher downloaded and verified: one click restarts into it.
const ASSEMBLE_STEPS = { dbc: ['Game tables (DBC)', '~1 min'], maps: ['Terrain and cameras', '~3 min'], vmaps: ['Buildings and objects (vmaps)', '~10 min'], sql: ['Public SQL of the core', '~2 min'], db: ['Database', '~9 min'], bots: ['CoA Bots', '~2 min'], mmaps: ['Navigation maps of the bots (download)', '~10 min'] };
// « 1,1 / 1,9 Go · 12 Mo/s · ~1 min left » while the navigation maps download.
function downloadLine(p) {
  const parts = [`${formatBytes(p.done)} / ${formatBytes(p.total)}`];
  if (p.speed > 0) parts.push(`${formatBytes(p.speed)}/s`);
  if (p.left > 0) parts.push(p.left < 60 ? t('assemble.leftSeconds', '~{n} s left', { n: Math.max(5, Math.round(p.left / 5) * 5) }) : t('assemble.leftMinutes', '~{n} min left', { n: Math.ceil(p.left / 60) }));
  return parts.join(' · ');
}
// « Still working (1 min 05 s) » on the step in progress: a long step does not look frozen.
function stepElapsed() {
  const since = App.state.assembleProgress?.since;
  if (!since) return '';
  const seconds = Math.floor((Date.now() - since) / 1000);
  return t('assemble.still', 'Still working ({time})', { time: seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s` });
}
setInterval(() => { const line = document.getElementById('assemble-elapsed'); if (line) line.textContent = stepElapsed(); }, 1000);
function assemblyCard(asm) {
  const p = App.state.assembleProgress;
  const pct = p?.total ? Math.floor((100 * p.done) / p.total) : null;
  // The steps run in this order: those before the current one are done (the server info is read before the run).
  const order = Object.keys(ASSEMBLE_STEPS);
  // Without the game folder nothing can start: the card says so instead of looking at work.
  const noGame = !(App.state.client?.path || asm.client);
  // The download of the navigation maps only with a launcher that has their address.
  const rows = Object.entries(ASSEMBLE_STEPS).filter(([id]) => id !== 'mmaps' || App.state.config.hasMmaps).map(([id, [label, time]]) => {
    const now = p?.step === id;
    const finished = id === 'bots' ? !asm.needed : id === 'mmaps' ? (asm.mmaps?.done || 0) > 0 : !asm.missing.includes(id);
    const done = !now && (finished || (p?.step && order.indexOf(id) < order.indexOf(p.step)));
    return `<li class="${done ? 'ok' : now ? 'busy' : 'todo'}">${icon(done ? 'check' : now ? 'refresh' : 'chevron')}<span>${esc(t(`assemble.${id}`, label))}</span><small class="muted">${esc(done ? t('assemble.done', 'done') : now && pct !== null ? `${pct}%` : !p && noGame ? t('assemble.waiting', 'waiting') : time)}</small></li>`;
  }).join('');
  const progress = p ? `<div class="hero-progress"><div class="progress${pct === null ? ' indeterminate' : ''}"><span data-pct="${pct ?? 30}"></span></div><span>${pct === null ? '' : `${pct}%`}</span></div><p class="muted small" title="${esc(p.text || '')}">${esc(ASSEMBLE_STEPS[p.step] ? t(`assemble.${p.step}`, ASSEMBLE_STEPS[p.step][0]) : t('assemble.starting', 'Starting…'))}${p.step === 'db' && p.text ? ` · ${esc(p.text)}` : ''} · ${p.step === 'mmaps' && p.total > 1e6 ? esc(downloadLine(p)) : `<span id="assemble-elapsed">${esc(stepElapsed())}</span>`}</p>${p.warning ? `<p class="status-line bad">${icon('warning')}${esc(t('assemble.stuck', p.warning))}</p>` : ''}` : '';
  const detail = p?.detail && !['mmaps', 'mmaps-fetch'].includes(p.step) ? `<p class="muted small assemble-detail" id="assemble-detail">${esc(p.detail)}</p>` : '';
  const error = App.state.assembleError ? `<p class="status-line bad">${icon('warning')}${esc(translateError(App.state.assembleError))}</p>` : '';
  return `<p class="status-line">${esc(App.state.config.hasMmaps ? t('assemble.intro2', 'This server comes without any game data: the launcher takes it from your own Conquest of Azeroth client (about 30 minutes), installs the bots, then downloads their navigation maps (about 1.9 GB).') : t('assemble.intro', 'This server comes without any game data: the launcher takes it from your own Conquest of Azeroth client (about 30 minutes), then installs the bots and builds the navigation maps of the bots in the background (about an hour, you can already play).'))}</p>
    ${App.state.server?.driveBus === 'USB' ? `<p class="status-line bad">${icon('warning')}${esc(t('assemble.usbDrive', 'This server is on an external (USB) drive: MySQL can freeze there while the database is built. An internal disk is safer.'))}</p>` : ''}
    <ol class="assemble-steps">${rows}</ol>${progress}${detail}${error}
    ${noGame && !p ? `<p class="status-line warn">${icon('warning')}${esc(t('assemble.waitGame', 'Waiting for your game folder: choose it and the preparation starts.'))}</p><div class="button-row"><button class="button primary" data-action="assemble-locate">${icon('folder')}${esc(t('setup.pickGame', 'Choose the game folder'))}</button></div>` : ''}
    ${p ? '' : `<div class="button-row"><button class="split-button update" data-action="assemble-run" ${noGame ? 'disabled' : ''}><span class="split-main">${icon('download')}<span><strong>${esc(t('assemble.run', 'Prepare the data from my game'))}</strong><small class="muted">${esc(t('assemble.client', 'Game folder: {path}', { path: App.state.client?.path || asm.client || t('assemble.noClient', 'not chosen yet (Play tab)') }))}</small></span></span></button></div>`}`;
}
// The game was patched since the server's data were taken from it: they are taken again (about 30 minutes).
function clientBanner(asm) {
  if (!asm.clientChanged) return '';
  return `<div class="update-banner"><i class="dot"></i><span>${esc(t('assemble.clientChanged', 'Your game was updated since the server data were taken from it. Take them again (about 30 minutes, server stopped) so the server matches your game.'))}</span><button class="button ghost small" data-action="assemble-refresh">${esc(t('assemble.refresh', 'Update the data'))}</button><button class="button ghost small subtle" data-action="assemble-keep-client">${esc(t('assemble.keepClient', 'Keep my modified files'))}</button></div>`;
}
// The reasons the assembler writes (in English), said in the launcher's language; an unknown one stays as written.
function mmapsReason(text) {
  if (/^The terrain the navigation maps are built from/.test(text)) return t('assemble.mmapsTerrainGone', 'The terrain the navigation maps are built from (Data\\maps) is empty or unreachable. Take the data from your game again (Verification), then build the navigation maps again.');
  if (/^Extract the maps and vmaps first/.test(text)) return t('assemble.mmapsExtractFirst', 'Take the data from your game first (maps and vmaps), then build the navigation maps.');
  return text;
}
function mmapsBanner(mm) {
  // Every map done, except the new ones whose build stopped with a reason: said on the home page too (22/11).
  if (mm?.complete && mm.error && !mm.running) return `<div class="update-banner bad"><i class="dot"></i><span>${esc(t('assemble.mmapsNewStopped', 'Navigation of the new maps not built. {error}', { error: mmapsReason(mm.error) }))}</span><button class="button ghost small" data-action="assemble-mmaps">${esc(t('assemble.mmapsRetry', 'Try again'))}</button></div>`;
  if (!mm || mm.complete) return '';
  const pct = mm.tilesTotal ? Math.min(99, Math.floor((100 * mm.tiles) / mm.tilesTotal)) : mm.total ? Math.floor((100 * mm.done) / mm.total) : 0;
  // Shown as running for a minute after the click, unless the build has already stopped with a reason since.
  const asked = App.state.mmapsAsked || 0;
  if (!mm.running && !(mm.error && mm.errorAt >= asked) && Date.now() - asked < 60000) mm = { ...mm, running: true };
  // Stopped with a reason: said as it is, not as a pause (19/11).
  if (mm.error && !mm.running) return `<div class="update-banner bad"><i class="dot"></i><span>${esc(t('assemble.mmapsStopped', 'Navigation maps of the bots: stopped at {done} of {total} maps. {error}', { done: mm.done, total: mm.total || '…', error: mmapsReason(mm.error) }))}</span><button class="button ghost small" data-action="assemble-mmaps">${esc(t('assemble.mmapsRetry', 'Try again'))}</button></div>`;
  if (mm.paused && !mm.running) return `<div class="update-banner"><i class="dot"></i><span>${esc(t('assemble.mmapsPausedText', 'Navigation maps of the bots: paused at {done} of {total} maps. Resume when you like; the maps already built are kept.', { done: mm.done, total: mm.total || '…' }))}</span><button class="button ghost small" data-action="assemble-mmaps">${esc(t('assemble.mmapsContinue', 'Resume'))}</button></div>`;
  return `<div class="update-banner"><i class="dot"></i><span>${esc(mm.running ? t('assemble.mmapsRunning2', 'Navigation maps of the bots: {pct}% of the work done ({done} of {total} maps, the large continents come last), built in the background.', { done: mm.done, total: mm.total || '…', pct }) : t('assemble.mmapsPaused', 'Navigation maps of the bots: {done} of {total} maps. Until they are all built, bots may walk in straight lines.', { done: mm.done, total: mm.total || '…' }) + (mm.failed ? ` ${t('assemble.mmapsFailedCount', '{count} could not be built: Build them now tries them again.', { count: mm.failed })}` : ''))}</span>${mm.running ? `<button class="button ghost small" data-action="assemble-mmaps-pause">${esc(t('assemble.mmapsPause', 'Pause'))}</button>` : `<button class="button ghost small" data-action="assemble-mmaps">${esc(mm.paused ? t('assemble.mmapsContinue', 'Resume') : t('assemble.mmapsResume', 'Build them now'))}</button>`}</div>`;
}

function launcherBanner() {
  const update = App.state.launcherUpdate;
  // Not while the server is prepared: restarting would cut it.
  if (update?.phase === 'downloaded' && App.state.assembleProgress) return `<div class="update-banner"><i class="dot"></i><span>${esc(t('home.launcherReadyLater', 'A new version of the launcher ({version}) is ready: restart into it once the server is prepared.', { version: update.version || '' }))}</span></div>`;
  if (update?.phase === 'downloaded') return `<div class="update-banner"><i class="dot"></i><span>${esc(t('home.launcherReady', 'A new version of the launcher ({version}) is ready.', { version: update.version || '' }))}</span><button class="button primary small" data-action="launcher-install">${esc(t('home.launcherRestart', 'Restart and update'))}</button></div>`;
  if (update?.phase === 'downloading') return `<div class="update-banner"><i class="dot"></i><span>${esc(t('home.launcherDownloading', 'Downloading the new launcher… {percent}%', { percent: update.percent || 0 }))}</span></div>`;
  // A failed launcher update says so (it used to leave the bar empty) and can be tried again. Only a real local
  // problem lands here: an update host that does not answer is 'unavailable', shown nowhere on the home page.
  if (update?.phase === 'error') return `<div class="update-banner bad">${icon('warning')}<span>${esc(t('home.launcherFailed', 'The new launcher could not be prepared: {message}', { message: update.message || '' }))}</span><button class="button ghost small" data-action="launcher-check">${esc(t('common.retry', 'Try again'))}</button></div>`;
  return '';
}

// ---------------------------------------------------------------- Bots' language (user, 02/12)
// One choice next to « Who can join »: AiPlayerbot.BotTextLocale of the main realm, the key the dashboard offers too
// (contract 3.4.2). IA MIND+ and the message banks follow it from CoA Bots 3.4.2; before, or without the key, the
// choice is greyed and nothing is written. Written only when the player changes it, and only this key.
const BOT_LANG_KEY = 'AiPlayerbot.BotTextLocale';
const BOT_LANG_SINCE = [3, 4, 2];
function botLangOld(version, since = BOT_LANG_SINCE) {
  const nums = (/^\d+(?:\.\d+)*/.exec(String(version || '').trim())?.[0] || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((nums[i] || 0) !== since[i]) return (nums[i] || 0) < since[i];
  return false;
}
let botLangLoading = false;
async function botLangLoad() {
  if (botLangLoading || !App.state.server?.path) return;
  botLangLoading = true;
  const before = JSON.stringify(App.state.botLang);
  try {
    const conf = await App.api.serverSettings('');
    App.state.botLang = { setting: (conf?.settings || []).find(item => item.key === BOT_LANG_KEY && item.file === 'playerbots.conf') || null };
  } catch { App.state.botLang = { setting: null }; }
  finally { botLangLoading = false; }
  // Drawn again only when something changed: drawing the home page reads this again (mount). Without this test the page
  // was redrawn without end and no click got through (0.5.5, 03/12).
  if (JSON.stringify(App.state.botLang) !== before && ['home', 'mind'].includes(App.state.tab)) App.render();
}
// The languages offered, in this order: one line each (code, BotTextLocale value, name, flag). Adding Russian (8) or
// Chinese (4) later is one more line and its flag; the button and its list take any number of them.
// Flags drawn here (simple SVG, no licensed pack). English: the US flag (user 02/12 16:28), stars drawn as dots; Spain: without the coat of arms.
// Deutsch (3): the bots speak it from CoA Bots 3.6.1 (published 23/12: their German bank, and IA MIND+ answers in
// German). Before it, the line is greyed and names the version.
const BOT_LANG_DE_SINCE = [3, 6, 1];
const BOT_LANGS = [
  { code: 'en', value: '0', name: 'English', flag: '<svg viewBox="0 0 7410 3900" preserveAspectRatio="none" aria-hidden="true"><rect width="7410" height="3900" fill="#B22234"/><path d="M0,450H7410M0,1050H7410M0,1650H7410M0,2250H7410M0,2850H7410M0,3450H7410" stroke="#fff" stroke-width="300"/><rect width="2964" height="2100" fill="#3C3B6E"/><path d="M247,210h0M741,210h0M1235,210h0M1729,210h0M2223,210h0M2717,210h0M494,420h0M988,420h0M1482,420h0M1976,420h0M2470,420h0M247,630h0M741,630h0M1235,630h0M1729,630h0M2223,630h0M2717,630h0M494,840h0M988,840h0M1482,840h0M1976,840h0M2470,840h0M247,1050h0M741,1050h0M1235,1050h0M1729,1050h0M2223,1050h0M2717,1050h0M494,1260h0M988,1260h0M1482,1260h0M1976,1260h0M2470,1260h0M247,1470h0M741,1470h0M1235,1470h0M1729,1470h0M2223,1470h0M2717,1470h0M494,1680h0M988,1680h0M1482,1680h0M1976,1680h0M2470,1680h0M247,1890h0M741,1890h0M1235,1890h0M1729,1890h0M2223,1890h0M2717,1890h0" stroke="#fff" stroke-width="150" stroke-linecap="round"/></svg>' },
  { code: 'fr', value: '2', name: 'Français', flag: '<svg viewBox="0 0 3 2" preserveAspectRatio="none" aria-hidden="true"><rect width="1" height="2" fill="#0055A4"/><rect x="1" width="1" height="2" fill="#fff"/><rect x="2" width="1" height="2" fill="#EF4135"/></svg>' },
  { code: 'es', value: '6', name: 'Español', flag: '<svg viewBox="0 0 3 2" preserveAspectRatio="none" aria-hidden="true"><rect width="3" height="2" fill="#AA151B"/><rect y=".5" width="3" height="1" fill="#F1BF00"/></svg>' },
  { code: 'de', value: '3', name: 'Deutsch', since: BOT_LANG_DE_SINCE, flag: '<svg viewBox="0 0 5 3" preserveAspectRatio="none" aria-hidden="true"><rect width="5" height="1" fill="#000"/><rect y="1" width="5" height="1" fill="#D00"/><rect y="2" width="5" height="1" fill="#FFCE00"/></svg>' },
];
// A language of the list the installed bots speak (since: the first CoA Bots version that does).
const botLangReady = lang => !lang.since || !botLangOld(App.state.server?.bots?.version, lang.since);
const botLangValues = () => BOT_LANGS.map(lang => lang.value);
// null while not known; else { off, reason, value, active, other }.
// The game client is English only (user, 02/12): -1 (each player's game language) works as English, so English shows
// as chosen; the file keeps -1 until the player picks a language. Another value (3 German, 8 Russian…) stays as it is,
// no language ticked, named on a small line.
function botLangModel() {
  const info = App.state.server, s = App.state.botLang;
  if (!info?.bots?.installed || !s) return null;
  const setting = s.setting;
  const off = botLangOld(info.bots.version) || !setting;
  const value = setting ? String(setting.value).trim() : '0';
  const active = value === '-1' ? '0' : botLangValues().includes(value) ? value : '';
  const choice = (setting?.choices || []).find(item => String(item.value) === value);
  const other = active ? '' : (choice ? loc(choice.label) : value);
  return { off, value, active, other, reason: off ? t('botLang.needs', 'Comes with CoA Bots 3.4.2: update the bots to choose it here.') : '' };
}
// One button (the flag and name of the language in use, a chevron); a click opens a small list of its own (not the
// select of Windows): a line per language, the one in use ticked. App.state.botLangOpen: where it is open.
function botLangPicker(m, where) {
  const lang = BOT_LANGS.find(item => item.value === m.active);
  const open = !m.off && App.state.botLangOpen === where;
  const face = lang ? `${lang.flag}<span>${esc(lang.name)}</span>` : `${icon('globe')}<span>${esc(m.other)}</span>`;
  const list = open ? `<div class="lang-menu" role="listbox" aria-label="${esc(t('botLang.title', 'Bots\' language'))}">${BOT_LANGS.map(item => `<button class="lang-option${item.value === m.active ? ' active' : ''}" role="option" aria-selected="${item.value === m.active}" data-action="bot-lang" data-value="${item.value}"${botLangReady(item) ? '' : ` disabled title="${esc(t('botLang.needsVersion', 'Comes with CoA Bots {version}', { version: item.since.join('.') }))}"`}>${item.flag}<span>${esc(item.name)}${botLangReady(item) ? '' : `<small>${esc(t('botLang.needsVersion', 'Comes with CoA Bots {version}', { version: item.since.join('.') }))}</small>`}</span>${item.value === m.active ? icon('check') : ''}</button>`).join('')}</div>` : '';
  const other = m.other ? `<small class="bot-lang-other">${esc(t('botLang.other', 'Set elsewhere: {name}. Kept as it is until you choose a language.', { name: m.other }))}</small>` : '';
  return `<div class="lang-pick-wrap${open ? ' open' : ''}" data-lang-where="${where}"><button class="lang-pick" data-action="bot-lang-open" data-where="${where}" aria-haspopup="listbox" aria-expanded="${open}" ${m.off ? 'disabled' : ''}>${face}${icon('chevron')}</button>${list}</div>${other}`;
}
// where: 'home' (a side card) or 'mind' (a panel of the IA MIND+ page).
function botLangControl(where = 'home') {
  if (!App.state.botLang) botLangLoad();
  const m = botLangModel();
  if (!m) return '';
  const hint = m.off ? m.reason : t('botLang.everywhere', 'The bots speak this language everywhere. If a player writes to them in another language, they answer in theirs.');
  if (where === 'mind') return `<section class="panel bot-lang-panel${m.off ? ' off' : ''}"><header><h2>${icon('globe')}${esc(t('botLang.title', 'Bots\' language'))}</h2></header><p class="muted small">${esc(hint)}</p>${botLangPicker(m, 'mind')}${m.off ? '' : `<p class="muted small">${esc(t('botLang.mindHint', 'The language the bots answer in by default. An order in the game (« speak english ») or the flag of an alt in the dashboard comes first.'))}</p>`}</section>`;
  const sub = m.off ? m.reason : t('botLang.sub', 'The language bots speak by default');
  return `<div class="side-card bot-lang${m.off ? ' off' : ''}">${icon('chat')}<span><strong>${esc(t('botLang.title', 'Bots\' language'))}</strong><small title="${esc(hint)}">${esc(sub)}</small></span>${botLangPicker(m, 'home')}</div>`;
}
// A language picked: written only when it changes the file (-1 picked as English writes 0, the player chose it).
async function botLangSave(value) {
  const s = App.state.botLang, m = botLangModel();
  if (!s?.setting || !m || m.off || !botLangValues().includes(value) || !botLangReady(BOT_LANGS.find(lang => lang.value === value)) || value === m.value) return;
  await App.api.saveServerSettings([{ file: 'playerbots.conf', key: BOT_LANG_KEY, value, kind: s.setting.kind }], '');
  s.setting.value = value;
  if (App.state.conf && !App.state.conf.error && confRealm() === '') for (const setting of App.state.conf.settings || []) if (setting.key === BOT_LANG_KEY) setting.value = value;
  // Read only when the world starts (PlayerbotAIConfig::Initialize): a .reload config does not change it (IA MIND, 22/12).
  if (worldRunning(App.state.server)) toast(t('botLang.restart', 'Saved: restart the server for the bots to speak it.'), 'info');
  else toast(t('net.saved', 'Saved: the server uses it at its next start.'), 'success');
  App.render();
}
// The list: opened by the button, closed by a pick, Escape or a click beside it; arrows move between the languages.
function botLangSetOpen(where) {
  App.state.botLangOpen = where || '';
  App.render();
  if (where) setTimeout(() => (document.querySelector('.lang-menu .lang-option.active') || document.querySelector('.lang-menu .lang-option'))?.focus(), 0);
  else setTimeout(() => document.querySelector(`.lang-pick-wrap[data-lang-where] .lang-pick`)?.focus(), 0);
}
// end of the bots' language block
Object.assign(App.actions, {
  'bot-lang-open': button => botLangSetOpen(App.state.botLangOpen === button.dataset.where ? '' : button.dataset.where),
  'bot-lang': button => { App.state.botLangOpen = ''; guard(() => botLangSave(button.dataset.value).then(() => { App.render(); setTimeout(() => document.querySelector('.lang-pick-wrap .lang-pick')?.focus(), 0); }), button); },
});
document.addEventListener('click', event => {
  if (App.state.botLangOpen && !event.target.closest?.('.lang-pick-wrap')) botLangSetOpen('');
});
document.addEventListener('keydown', event => {
  if (!App.state.botLangOpen) return;
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); botLangSetOpen(''); return; }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const items = [...document.querySelectorAll('.lang-menu .lang-option')];
  if (!items.length) return;
  event.preventDefault();
  const at = items.indexOf(document.activeElement);
  const next = { ArrowDown: Math.min(items.length - 1, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: items.length - 1 }[event.key];
  items[next].focus();
});

App.pages.home = {
  render: homeView,
  mount() {
    if (App.state.server?.path) botLangLoad();
    if (!App.state.server) App.api.serverInfo().then(info => { App.state.server = info; App.refresh('home'); }).catch(() => {});
    if (!App.state.dashboard) refreshDashboard();
    if (!App.state.network && App.state.server?.path) App.api.networkInfo().then(data => { App.state.network = data.network; if (App.state.tab === 'home') App.redraw(); }).catch(() => {});
    if (!App.state.verify && !App.state.verifying && App.state.server?.path && !App.state.server.assembly?.needed) runVerify(false);
  },
};

// A very small Markdown reader for changelogs: headings, bullets, bold; everything else is plain text.
function markdownLite(text) {
  const inline = line => esc(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  let list = false;
  let paragraph = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*] (.*)$/);
    if (list && !bullet && !/^\s{2,}\S/.test(line)) { out.push('</ul>'); list = false; }
    if (/^#{1,2} /.test(line)) out.push(`<h3>${inline(line.replace(/^#+ /, ''))}</h3>`);
    else if (/^#{3,} /.test(line)) out.push(`<h4>${inline(line.replace(/^#+ /, ''))}</h4>`);
    else if (bullet) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(bullet[1])}</li>`); }
    else if (list && /^\s{2,}\S/.test(line)) out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(line.trim())}</li>`);
    // Lines of the same paragraph (wrapped in the file) are joined back.
    else if (line.trim() && paragraph) out[out.length - 1] = out[out.length - 1].replace(/<\/p>$/, ` ${inline(line.trim())}</p>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    paragraph = !!line.trim() && !bullet && !/^#/.test(line) && !list;
  }
  if (list) out.push('</ul>');
  return out.join('');
}

function showNews(area) {
  const item = (App.state.news || []).find(entry => entry.area === area);
  if (!item) return;
  const label = { client: t('classic.newsGame', 'Game'), server: t('classic.newsServer', 'Server'), bots: t('classic.newsBots', 'Bots') }[area] || area;
  const date = item.publishedAt ? new Date(item.publishedAt).toLocaleString(I18N.lang, { dateStyle: 'long', timeStyle: 'short' }) : '';
  const facts = item.files ? t('news.facts', '{files} files, {size} in all (only the changed ones are downloaded)', { files: formatNumber(item.files), size: formatBytes(item.bytes) }) : '';
  dialog.open(`${dialog.header(item.version, `${label}${date ? ` · ${date}` : ''}`)}<div class="dialog-content patch-notes">
    ${item.notes.length ? `<h3>${esc(t('news.notes', 'In this release'))}</h3><ul>${item.notes.map(note => `<li>${esc(note)}</li>`).join('')}</ul>` : `<p class="muted">${esc(t('classic.noNotes', 'No notes for this release.'))}</p>`}
    ${facts ? `<p class="muted small">${esc(facts)}</p>` : ''}
    ${item.changelog ? `<div class="changelog"><p class="eyebrow">${esc(t('news.changelog', 'Changelog of the installed bots'))}</p>${markdownLite(item.changelog)}</div>` : ''}
  </div>`, 'wide');
}

async function refreshDashboard() {
  try { App.state.dashboard = await App.api.dashboardStatus(); } catch { App.state.dashboard = { available: false }; }
  if (App.state.tab === 'home') App.render();
}

Object.assign(App.actions, {
  'verify-run': () => runVerify(false),
  'install-server': button => guard(async () => {
    const info = await App.api.downloadInstall();
    if (!info) return;
    App.state.server = info;
    toast(t('install.done', 'The server is installed. Start it from the home page.'), 'success');
    await App.reloadAll();
  }, button),
  'install-cancel': () => App.api.downloadCancel(),
  // The game folder chosen from the preparation card: the preparation starts at once.
  'assemble-locate': button => guard(async () => {
    const info = await App.api.locateClient();
    if (!info) return;
    App.state.client = info;
    App.render();
    refreshAddon(true);
    App.actions['assemble-run']();
  }, button),
  'assemble-run': button => guard(async () => {
    App.state.assembleError = '';
    App.state.assembleProgress = { step: 'dbc', text: t('assemble.starting', 'Starting…') };
    App.render();
    App.state.server = await App.api.assembleRun();
    toast(t('assemble.ready', 'The server is ready. Start it from the home page.'), 'success');
    App.render();
  }, button),
  'server-restart': button => guard(async () => {
    App.state.server = await App.api.restartServer();
    toast(t('assemble.restarted', 'The server started again with the new navigation maps.'), 'success');
    App.render();
  }, button),
  'assemble-refresh': button => guard(async () => {
    if (!await confirmDialog({ title: t('assemble.refreshTitle', 'Update the map data?'), body: esc(t('assemble.refreshBody', 'The game tables, terrain and vmaps are taken again from your game (about 30 minutes). The server is stopped first if it runs; your characters, the bots and the database stay.')), confirm: t('assemble.refresh', 'Update the data') })) return;
    App.state.assembleError = '';
    App.state.assembleProgress = { step: 'dbc', text: t('assemble.starting', 'Starting…') };
    if (App.state.server?.assembly) Object.assign(App.state.server.assembly, { needed: true, running: true, clientChanged: false });
    App.render();
    try { App.state.server = await App.api.assembleRefresh({ stop: true }); } finally { if (App.state.server?.assembly?.running) App.state.server = await App.api.serverInfo(); }
    toast(t('assemble.ready', 'The server is ready. Start it from the home page.'), 'success');
    App.render();
  }, button),
  // The steps of the maps left to do, in their order (Verification): the data first when the game changed, then the
  // navigation (newer one downloaded, new maps added, a build stopped taken up again). Said as it is at the end.
  'maps-update-all': button => guard(async () => {
    const steps = App.state.verify?.checks?.find(check => check.id === 'maps.steps')?.data;
    if (!steps?.todo?.length) return;
    const todo = steps.todo;
    const lines = [];
    if (todo.includes('data')) lines.push(t('maps.doData', '2 · The data of the server are taken again from your game: about 30 minutes, the server is stopped first. Your characters, the bots and the database stay.'));
    if (todo.includes('download')) lines.push(t('maps.doDownload', '3 · The navigation that changed is downloaded ({version}).', { version: steps.update }));
    // After step 2, the maps whose data changed get their navigation again too, not only the new ones (0.6.3).
    if (todo.includes('data')) lines.push(t('maps.doBuildData', '3 · The navigation of the maps that are new or changed is downloaded when ours matches your game, built here in the background otherwise.'));
    else if (todo.includes('missing') || todo.includes('resume')) lines.push(t('maps.doBuild', '3 · The navigation still missing is downloaded when ours matches your game, built here in the background otherwise.'));
    if (!await confirmDialog({ title: t('maps.confirmTitle', 'Update the maps of the server?'), body: lines.map(esc).join('<br>'), confirm: t('maps.confirm', 'Update') })) return;
    if (todo.includes('data')) {
      App.state.assembleError = '';
      App.state.assembleProgress = { step: 'dbc', text: t('assemble.starting', 'Starting…') };
      if (App.state.server?.assembly) Object.assign(App.state.server.assembly, { needed: true, running: true, clientChanged: false });
      App.render();
      try { App.state.server = await App.api.assembleRefresh({ stop: true, mmaps: false }); } finally { if (App.state.server?.assembly?.running) App.state.server = await App.api.serverInfo(); }
    }
    App.state.mmapsAsked = Date.now();
    let building = false;
    try {
      if (todo.includes('download')) await App.api.assembleMmapsUpdate();
      if (todo.includes('missing') || todo.includes('data')) building = !!(await App.api.assembleMmapsMissing())?.building;
      if (todo.includes('resume')) { await App.api.assembleMmaps(); building = true; }
    } catch (error) { App.state.mmapsAsked = 0; App.state.server = await App.api.serverInfo().catch(() => App.state.server); runVerify(false); throw error; }
    if (!building) App.state.mmapsAsked = 0;
    App.state.server = await App.api.serverInfo();
    toast(building ? t('maps.building', 'The navigation is being built in the background: its progress is on the home page.') : t('maps.done', 'The maps of the server are up to date.'), 'success');
    runVerify(false);
  }, button),
  'assemble-mmaps-pause': button => guard(async () => {
    App.state.mmapsAsked = 0;
    const asm = await App.api.assembleMmapsPause();
    if (App.state.server) App.state.server.assembly = asm;
    App.render();
  }, button),
  'assemble-mmaps': button => guard(async () => {
    // Shown as running at once: the build takes a few seconds to say so itself.
    App.state.mmapsAsked = Date.now();
    App.render();
    try { await App.api.assembleMmaps(); } catch (error) { App.state.mmapsAsked = 0; App.state.server = await App.api.serverInfo().catch(() => App.state.server); App.render(); throw error; }
    App.state.server = await App.api.serverInfo();
    App.render();
  }, button),
  'feed-open': target => guard(async () => {
    const result = await App.api.openFeedLink(target.dataset.kind);
    toast(result?.copied ? t('feed.copied', 'Your browser could not be opened: the link is copied, paste it in your browser.') : t('feed.opened', 'Opened in your browser.'), 'success');
  }, target),
  'launcher-install': button => guard(() => App.api.installLauncher(), button),
  'world-force-stop': button => guard(async () => {
    if (!await confirmDialog({ title: t('home.forceStop', 'Force the world to stop'), body: esc(t('home.forceStopBody', 'Only the worldserver of this server is ended; the database keeps everything saved. What players did since the last save may be lost. The rest of the server is then stopped normally.')), confirm: t('home.forceStop', 'Force the world to stop'), danger: true })) return;
    App.state.server = await App.api.forceStopWorld();
    App.state.startFailed = '';
    App.state.live = null;
    toast(t('home.forceStopped', 'The server is stopped. You can start it again.'), 'success');
    App.render();
  }, button),
  // Settings > About: look for a new launcher now (the result also shows on the home page banner).
  // The folded section stays as the player left it when the page is drawn again.
  'troubleshoot-toggle': (summary, event) => { event.preventDefault(); App.state.troubleshootOpen = !summary.parentElement.open; summary.parentElement.open = App.state.troubleshootOpen; },
  'reinstall-run': button => guard(async () => {
    const info = App.state.reinstall || await App.api.reinstallPrepare();
    if (!info.game) { toast(t('reinstall.noGame', 'Show the launcher your game folder first (Play tab): the new server is prepared from it.'), 'error'); return; }
    if (info.free < info.need) { toast(t('reinstall.space', 'Free at least {size} more on this disk first.', { size: formatBytes(info.need - info.free) }), 'error'); return; }
    if (!await confirmDialog({ title: t('reinstall.title', 'Reinstall CoA + Bots completely?'), body: esc(t('reinstall.body', 'Everything is installed again from scratch in a new folder ({folder}). Your accounts, characters, bots, realms and settings are copied into it, and your current server stays untouched as long as the new one has not started. About 40 minutes, {size} of disk space. Close the game; the server is stopped during the reinstall.', { folder: info.folder, size: formatBytes(info.need) })), confirm: t('reinstall.go', 'Reinstall') })) return;
    Object.assign(App.state, { reinstallRunning: true, reinstallDone: false, upgradeLog: [] });
    App.render();
    try {
      await App.api.reinstallRun();
      App.state.reinstallDone = true;
      toast(t('reinstall.done', 'Reinstalled: the launcher now uses the new server. The previous one can be deleted in Troubleshooting.'), 'success');
    } finally {
      App.state.reinstallRunning = false;
      App.state.reinstall = null;
      await App.reloadAll();
    }
  }, button),
  'reinstall-remove-old': button => guard(async () => {
    const old = App.state.reinstall?.previous;
    if (!old) return;
    if (!await confirmDialog({ title: t('reinstall.removeTitle', 'Delete the previous server?'), body: esc(t('reinstall.removeBody', '{path} is deleted for good ({size} freed). Its backups move to the Backups folder of the current server first.', { path: old.path, size: formatBytes(old.bytes) })), confirm: t('reinstall.removeGo', 'Delete'), danger: true })) return;
    App.state.server = await App.api.reinstallRemoveOld();
    App.state.reinstall = null;
    App.state.reinstallDone = false;
    toast(t('reinstall.removed', 'The previous server is deleted.'), 'success');
    App.render();
  }, button),
  // Not safe, and said so: the server data no longer match the game.
  'assemble-keep-client': button => guard(async () => {
    if (!await confirmDialog({ title: t('assemble.keepTitle', 'Keep your modified game files?'), body: esc(t('assemble.keepBody', "The server data won't match your game. Things can go wrong in game (spells, maps, crashes) and we can't support it. Keep anyway?")), confirm: t('assemble.keepGo', 'Keep anyway'), danger: true })) return;
    App.state.server = await App.api.assembleKeepClient();
    App.state.verify = null;
    App.render();
  }, button),
  'mmaps-update': button => guard(async () => {
    if (!await confirmDialog({ title: t('verify.mmapsUpdateTitle', 'Download the navigation maps?'), body: esc(t('verify.mmapsUpdateBody', 'About 1.9 GB. The maps of this server are replaced one by one; the server can keep running.')), confirm: t('verify.mmapsUpdateGo', 'Download') })) return;
    await App.api.assembleMmapsUpdate();
    App.state.server = await App.api.serverInfo();
    toast(t('verify.mmapsUpdated', 'The navigation maps are up to date.'), 'success');
    runVerify(false);
  }, button),
  'mmaps-missing': button => guard(async () => {
    // Said as it is (22/11: « added » was shown with nothing built): downloaded, being built, or the reason.
    App.state.mmapsAsked = Date.now();
    let result;
    try { result = await App.api.assembleMmapsMissing(); } catch (error) { App.state.mmapsAsked = 0; App.state.server = await App.api.serverInfo().catch(() => App.state.server); runVerify(false); throw error; }
    App.state.server = await App.api.serverInfo();
    if (result?.building) toast(t('verify.mmapsMissingBuilding', 'The navigation of the new maps is being built in the background: its progress is on the home page.'), 'success');
    else { App.state.mmapsAsked = 0; toast(t('verify.mmapsMissingAdded', 'The navigation of the new maps is added ({count} downloaded).', { count: result?.downloaded || 0 }), 'success'); }
    runVerify(false);
  }, button),
  'mmaps-rebuild': button => guard(async () => {
    if (!await confirmDialog({ title: t('verify.mmapsTitle', 'Rebuild the navigation maps?'), body: esc(t('verify.mmapsBody', 'Every map is built again from your game data, in the background (about an hour). The bots keep the current maps until each new one is ready.')), confirm: t('verify.mmapsGo', 'Rebuild') })) return;
    App.state.mmapsAsked = Date.now();
    await App.api.assembleMmapsRebuild();
    App.state.server = await App.api.serverInfo();
    toast(t('verify.mmapsStarted', 'The navigation maps are being rebuilt in the background: their progress is on the home page.'), 'success');
    runVerify(false);
  }, button),
  'logs-clean': button => guard(async () => {
    if (!await confirmDialog({ title: t('verify.logsCleanTitle', 'Clean the logs?'), body: esc(t('verify.logsCleanBody', 'The old logs (.log.1 …) are deleted, and the big current ones too when the server is stopped. They only matter to look back at a past problem: send a support report first if you need them.')), confirm: t('verify.logsClean', 'Clean the logs') })) return;
    const result = await App.api.cleanLogs();
    toast(t('verify.logsCleaned', '{n} log file(s) deleted, {size} freed.', { n: result.deleted, size: formatBytes(result.freed) }) + (result.kept && result.worldOn ? ` ${t('verify.logsKept', 'Stop the server to clean the {n} big log(s) in use too.', { n: result.kept })}` : ''), 'success');
    runVerify(false);
  }, button),
  'crashes-archive': button => guard(async () => {
    const moved = await App.api.archiveCrashes();
    toast(t('verify.crashesArchived', '{n} crash file(s) put away in Crashes\\archive.', { n: moved }), 'success');
    runVerify(false);
  }, button),
  'launcher-check': button => guard(async () => {
    toast(t('settings.launcherChecking', 'Looking for a new launcher…'));
    const status = await App.api.checkLauncher();
    App.state.launcherUpdate = status;
    const kind = status?.phase === 'error' ? 'error' : status?.phase === 'unavailable' ? 'info' : 'success';
    toast(status?.phase === 'unavailable' ? t('settings.launcherUnavailable', 'The launcher update is not available right now. You can keep playing: it will be tried again later.') : status?.phase === 'downloading' || status?.phase === 'downloaded' ? t('settings.launcherFound', 'A new launcher is being downloaded: the home page tells when it is ready.') : status?.phase === 'ready' ? t('settings.launcherUpToDateServer', 'Launcher {version}: up to date. The server has its own updates, on the home page.', { version: App.state.version }) : status?.message || t('settings.launcherUpToDate', 'Your launcher is up to date.'), kind);
    // The server update window, if open, follows the launcher (a « Restart and update » once it is downloaded).
    if ($('#dialog[open] .dialog-content.update')) showUpdate();
    // The server update card waits for this check: it is drawn again, and so is the About line.
    const line = $('#launcher-line');
    if (line) line.textContent = `${App.state.config.appName} · ${launcherLine(App.state.version, status)}`;
    if (App.state.tab === 'home' && !$('#dialog').open) App.render();
  }, button),
  'feed-news': target => {
    const item = App.state.feed?.news?.[Number(target.dataset.index)];
    if (!item) return;
    dialog.open(`${dialog.header(item.title, item.date)}<div class="dialog-content patch-notes">${markdownLite(item.text)}</div>${item.url ? `<footer class="dialog-foot"><button class="button primary" data-action="feed-news-link" data-index="${esc(target.dataset.index)}">${icon('external')}${esc(t('home.readMore', 'Read more'))}</button></footer>` : ''}`, 'wide');
  },
  'note-open': target => {
    const item = App.state.notes?.[Number(target.dataset.index)];
    if (!item) return;
    dialog.open(`${dialog.header(item.title, item.date)}<div class="dialog-content patch-notes">${markdownLite(item.text)}</div>${item.url ? `<footer class="dialog-foot"><button class="button primary" data-action="note-link" data-index="${esc(target.dataset.index)}">${icon('external')}${esc(t('home.readMore', 'Read more'))}</button></footer>` : ''}`, 'wide');
  },
  'note-link': target => guard(() => App.api.openNote(target.dataset.index)),
  'feed-news-link': target => guard(() => App.api.openFeedLink(`news:${target.dataset.index}`)),
  'news-open': target => showNews(target.dataset.area),
  // "install:bots-install": open Management > Installation, then run that action there.
  'verify-run-in': button => {
    const [tab, action] = button.dataset.id.split(':');
    App.state.srvTab = tab;
    App.go('server');
    loadServerTab(true);
    const target = document.createElement('button');
    App.actions[action]?.(target);
  },
  'verify-deep': () => runVerify(true),
  'verify-copy': button => guard(async () => { await App.api.copyVersions(); toast(t('verify.copied', 'Versions copied: paste them on Discord.'), 'success'); }, button),
  'verify-fix': button => guard(async () => {
    const id = button.dataset.id;
    const ok = await confirmDialog({ title: t('verify.fixTitle', 'Apply this fix?'), body: esc(t('verify.fixBody', 'Only the setting or file named in the check is changed; a copy of any edited file is kept next to it.')), confirm: t('verify.fix', 'Fix') });
    if (!ok) return;
    App.state.verify = await App.api.verifyFix(id);
    toast(t('verify.fixed', 'Fixed. The checks were run again.'), 'success');
    App.render();
  }, button),
  'dashboard-start': button => guard(async () => { toast(t('home.dashboardStarting', 'Starting the dashboard…')); App.state.dashboard = await App.api.startDashboard(); await App.api.openDashboard(); App.render(); }, button),
  'dashboard-open': button => guard(() => App.api.openDashboard(), button),
  // Start, wait until it answers, then open its window.
  'dashboard-launch': button => guard(async () => {
    toast(t('home.dashboardStarting', 'Starting the dashboard…'));
    App.state.dashboard = await App.api.startDashboard();
    for (let i = 0; i < 20 && !App.state.dashboard?.running; i++) { await new Promise(resolve => setTimeout(resolve, 1000)); App.state.dashboard = await App.api.dashboardStatus(); }
    if (App.state.dashboard?.running) await App.api.openDashboard();
    App.render();
  }, button),
  'dashboard-stop': button => guard(async () => { App.state.dashboard = await App.api.stopDashboard(); App.render(); }, button),
  // Who can join: this PC only, or other PCs. Kept by the launcher and written again after every update.
  'network-open': button => guard(async () => {
    const data = await App.api.networkInfo();
    App.state.network = data.network;
    const n = data.network;
    const authPort = data.ports?.auth || 3724;
    const worldPort = data.ports?.world || 8085;
    const suffix = authPort !== 3724 ? `:${authPort}` : '';
    const chips = data.lan.map(ip => `<button class="chip" data-action="network-ip" data-ip="${esc(ip)}">${icon('globe')}<span>${esc(ip)}</span></button>`).join('');
    dialog.open(`${dialog.header(t('net.title', 'Who can join'), t('net.subtitle', 'Kept by the launcher: written again after every update of the server'))}<div class="dialog-content">
      <label class="toggle-row"><input type="radio" name="net-mode" value="local" ${n.mode === 'local' ? 'checked' : ''}><span><strong>${esc(t('net.local', 'This PC only'))}</strong><small>${esc(t('net.localHint', 'The game on this PC connects to 127.0.0.1{suffix}. Nobody else can join.', { suffix }))}</small></span></label>
      <label class="toggle-row"><input type="radio" name="net-mode" value="open" ${n.mode === 'open' ? 'checked' : ''}><span><strong>${esc(t('net.open', 'Other PCs too (home network or Internet)'))}</strong><small>${esc(t('net.openHint', 'The server listens on every network card and gives the address below to the players.'))}</small></span></label>
      ${localAccountNote(n.mode === 'open')}
      <div class="field-pair"><div class="field"><span>${esc(t('net.address', 'Address given to the players'))}</span><input id="net-address" value="${esc(n.address)}" spellcheck="false"><small>${esc(t('net.addressHint', 'Home: the IP of this PC. Internet: your public IP, ports {auth} and {world} forwarded to this PC.', { auth: authPort, world: worldPort }))}</small>${chips ? `<div class="button-row">${chips}</div>` : ''}</div>
      <div class="field"><span>${esc(t('net.name', 'Realm name'))}</span><input id="net-name" value="${esc(n.name)}" maxlength="32"></div></div>
      <div class="line-action">${icon('shield')}<span>${esc(n.mode === 'open' && ['on', 'off', 'restart'].includes(data.dashboard?.state)
        ? t('net.firewallDash', 'Windows Firewall: open ports {auth}, {world} and {dash} (bots dashboard) (administrator).', { auth: authPort, world: worldPort, dash: data.dashboard.port })
        : t('net.firewall', 'Windows Firewall: open ports {auth} and {world} (administrator).', { auth: authPort, world: worldPort }))}</span><button class="button ghost small" data-action="network-firewall">${esc(t('net.firewallButton', 'Open the firewall'))}</button></div>
      ${dashboardNote(data.dashboard, n.mode === 'open')}
      <div class="line-action" title="Data\\enUS\\realmlist.wtf">${icon('user')}<span>${esc(t('net.friends', 'Your friends, in their realmlist.wtf:'))}<code id="net-friends" data-suffix="${esc(suffix)}">set realmlist ${esc(n.address)}${esc(suffix)}</code></span><button class="button ghost small" data-action="network-copy">${icon('copy')}${esc(t('common.copy', 'Copy'))}</button></div>
    </div><footer class="dialog-foot"><button class="button ghost" data-action="dialog-close">${esc(t('common.cancel', 'Cancel'))}</button><button class="button primary" data-action="network-save">${esc(t('common.save', 'Save'))}</button></footer>`, 'wide');
  }, button),
  'network-ip': button => { const input = $('#net-address'); if (input) input.value = button.dataset.ip; const open = $('input[name=net-mode][value=open]'); if (open) open.checked = true; friendsLine(); showLocalNote(); },
  'network-copy': async () => {
    const line = friendsLine();
    try { await App.api.copyText(line); toast(t('net.copied', 'Copied: {line}', { line }), 'success'); }
    catch { toast(line); }
  },
  'network-save': button => guard(async () => {
    const mode = $('input[name=net-mode]:checked')?.value || 'local';
    const result = await App.api.saveNetwork({ mode, address: $('#net-address')?.value || '', name: $('#net-name')?.value || '' });
    App.state.network = result.network;
    dialog.close();
    refreshAddon();
    const saved = result.running ? t('net.savedRestart', 'Saved. Restart the server for it to take effect.') : t('net.saved', 'Saved: the server uses it at its next start.');
    // Opened to other PCs (or its dashboard page just turned on): the firewall rules too (Windows asks the
    // administrator), the dashboard's rule with them.
    if (result.firewall) {
      try {
        const done = await App.api.openFirewall();
        toast(`${saved} ${t('net.firewallDone', 'Firewall rules added.')} ${dashboardSaid(done.dashboard)}`.trim(), 'success');
      } catch { toast(`${saved} ${t('net.firewallLater', 'The firewall was not changed: use « Open the firewall » in « Who can join ».')} ${dashboardSaid(result.dashboard)}`.trim(), 'info'); }
    } else toast(`${saved} ${mode === 'open' ? dashboardSaid(result.dashboard) : ''}`.trim(), 'success');
    App.render();
  }, button),
  'network-firewall': button => guard(async () => {
    const done = await App.api.openFirewall();
    toast(`${t('net.firewallDone', 'Firewall rules added.')} ${dashboardSaid(done?.dashboard)}`.trim(), 'success');
    // The dialog stays open: its dashboard line now says what was done.
    const note = $('#net-dashboard-note');
    if (note && done?.dashboard) note.outerHTML = dashboardNote(done.dashboard, true);
  }, button),
  // A clean instance: an empty folder, the repack and its bots installed there; the others stay as they are.
  'instance-new': () => {
    dialog.open(`${dialog.header(t('instance.title', 'Create a new server'), t('instance.subtitle', 'A clean instance in a folder of its own'))}<div class="dialog-content">
      <p>${esc(t('instance.body', 'Choose an empty folder: the repack and its bots are installed there, with a fresh database. Your current server is not touched and stays in "My servers".'))}</p>
      <label class="toggle-row"><input type="checkbox" id="instance-ports"><span><strong>${esc(t('instance.ports', 'Other ports, to run it at the same time as another server'))}</strong><small>${esc(t('instance.portsHint', 'Free ports are chosen (for example 3308, 3725, 8086). Players then set their realmlist to 127.0.0.1:3725. Without this, only one server runs at a time.'))}</small></span></label>
    </div><footer class="dialog-foot"><button class="button ghost" data-action="dialog-close">${esc(t('common.cancel', 'Cancel'))}</button><button class="button primary" data-action="instance-create">${icon('folder')}${esc(t('instance.choose', 'Choose an empty folder'))}</button></footer>`);
  },
  'instance-create': button => guard(async () => {
    const result = await App.api.createInstance({ otherPorts: $('#instance-ports')?.checked === true });
    if (!result) return;
    dialog.close();
    Object.assign(App.state, { server: result.info, serverCheck: null, botsCheck: null, conf: null, realmQuick: {}, backups: null, upgrade: null, verify: null, network: null, pending: {}, withBots: true, srvTab: 'install' });
    toast(result.ports ? t('instance.createdPorts', 'New server folder ready, on ports {mysql}/{auth}/{world}. Install it now.', { mysql: result.ports.mysqlPort, auth: result.ports.authPort, world: result.ports.worldPort }) : t('instance.created', 'New server folder ready. Install it now.'), 'success');
    App.go('server');
    refreshUpdates();
  }, button),
  'instance-pick': button => guard(async () => {
    const list = await App.api.instances();
    const rows = list.map(item => `<div class="history-row"><div><strong>${esc(item.path)}</strong><small>${esc([item.repack ? item.release || '?' : t('instance.empty', 'not installed yet'), item.bots ? `CoA Bots ${item.bots}` : '', item.ports?.auth ? t('instance.portsOf', 'ports {mysql}/{auth}/{world}', { mysql: item.ports.mysql, auth: item.ports.auth, world: item.ports.world }) : ''].filter(Boolean).join(' · '))}</small></div>${item.current ? `<span class="pill ok">${esc(t('instance.current', 'Current'))}</span>` : `<button class="button primary small" data-action="instance-switch" data-path="${esc(item.path)}" ${item.exists ? '' : 'disabled'}>${esc(t('instance.use', 'Use'))}</button><button class="button ghost small" data-action="instance-forget" data-path="${esc(item.path)}">${esc(t('instance.forget', 'Forget'))}</button>`}</div>`).join('');
    dialog.open(`${dialog.header(t('home.menuSwitch', 'My servers…').replace('…', ''), t('instance.listHint', 'Forgetting a server only removes it from this list: its folder stays on the disk.'))}<div class="dialog-content"><div class="history-list">${rows}</div></div><footer class="dialog-foot"><button class="button ghost" data-action="instance-add">${icon('folder')}${esc(t('home.menuAdd', 'Add a repack folder I unpacked…'))}</button><button class="button ghost" data-action="instance-new">${icon('download')}${esc(t('home.menuNew', 'Create a new server (clean instance)…'))}</button></footer>`, 'wide');
  }, button),
  // A repack unpacked by hand: its folder is chosen, checked, added to "My servers" and managed from now on.
  'instance-add': button => guard(async () => {
    const info = await App.api.chooseServer();
    if (!info) return;
    dialog.close();
    Object.assign(App.state, { server: info, serverCheck: null, botsCheck: null, conf: null, realmQuick: {}, backups: null, upgrade: null, verify: null, network: null, botsError: '', pending: {} });
    toast(info.installed ? t('instance.switched', 'Now managing {path}.', { path: info.path }) : t('instance.notRepack', 'This folder is not a complete repack (Start_All_Server.bat, Core, mysql…): choose the folder that holds them.'), info.installed ? 'success' : 'error');
    App.go('home');
    refreshUpdates();
    if (info.installed) runVerify(false);
  }, button),
  'instance-switch': button => guard(async () => {
    const info = await App.api.switchInstance(button.dataset.path);
    dialog.close();
    Object.assign(App.state, { server: info, serverCheck: null, botsCheck: null, conf: null, realmQuick: {}, backups: null, upgrade: null, verify: null, network: null, pending: {} });
    toast(t('instance.switched', 'Now managing {path}.', { path: info.path }), 'success');
    App.render();
    refreshUpdates();
    if (info.installed) runVerify(false);
  }, button),
  'instance-forget': button => guard(async () => { await App.api.forgetInstance(button.dataset.path); App.actions['instance-pick'](button); }, button),
});

// The administrator account LOCAL, told as soon as other PCs may connect.
function localAccountNote(shown) {
  const via = App.state.addon?.realmlist?.viaNetwork;
  const game = via ? `<div class="line-action">${icon('warning')}<span>${esc(t('net.localVia', 'The game of this PC connects through {address}: LOCAL is refused there. With {expected} it works.', { address: via, expected: App.state.addon.realmlist.expected }))}</span><button class="button ghost small" data-action="addon-realmlist">${esc(t('game.realmSet', 'Set the realmlist'))}</button></div>` : '';
  return `<div id="net-local-note" ${shown ? '' : 'hidden'}><div class="line-action net-local warn">${icon('shield')}<span>${esc(t('net.localLock', 'The account LOCAL is an administrator. When other PCs may connect, the launcher locks it to this PC (unless you changed its password): it only works in the game of this PC, with 127.0.0.1.'))}<br>${esc(t('net.localAdvice', 'Create your own account and one for each friend (Game account, server running), and never give LOCAL to anyone.'))}</span></div>${game}</div>`;
}
App.api.onLocalLocked?.(() => { toast(t('net.localDone', 'The administrator account LOCAL is now locked to this PC (127.0.0.1). Other PCs need an account of their own.'), 'info'); refreshAddon(); });
// The bots dashboard for the other PCs, shown while « Other PCs too » is chosen: its address, or why it has none.
function dashboardNote(d, shown) {
  if (!d || d.state === 'none') return '';
  const who = `<small>${esc(t('net.dashboardWho', 'Visitors see the public pages without an account. Staff sign in with their game account; an Administrator account can restart or stop the world from this page.'))}</small>`;
  const body = d.state === 'on' ? `${esc(t('net.dashboard', 'Bots dashboard for the home network:'))}<code>${esc(d.url)}</code>${who}`
    : d.state === 'restart' ? `${esc(t('net.dashboard', 'Bots dashboard for the home network:'))}<code>${esc(d.url)}</code><small>${esc(t('net.dashboardRestart', 'Restart the bots dashboard for this page to open.'))}</small>${who}`
    : d.state === 'off' ? `${esc(t('net.dashboardOff', 'Bots dashboard for the home network: turned on (port {port}) when you save or open the firewall.', { port: d.port }))}${who}`
    : d.state === 'local' ? esc(t('net.dashboardLocal', 'The shared page of the bots dashboard (port {port}) is set to listen on this PC only: the launcher leaves your setting and opens nothing for it.', { port: d.port }))
    : d.state === 'declined' ? esc(t('net.dashboardDeclined', 'You turned off the shared page of the bots dashboard: the launcher leaves it off.'))
    : d.state === 'old' ? esc(t('net.dashboardOld', 'The bots dashboard opens to other PCs from its version 3.4.3: update the bots.'))
    : esc(t('net.dashboardBusy', 'Port 8090 is already used on this PC: the bots dashboard was not opened to the home network.'));
  return `<div id="net-dashboard-note" ${shown ? '' : 'hidden'}><div class="line-action">${icon('globe')}<span>${body}</span></div></div>`;
}
// One sentence for a toast.
function dashboardSaid(d) {
  if (!d || d.state === 'none') return '';
  if (d.state === 'on') return t('net.dashboardAt', 'Bots dashboard on the home network: {url}', { url: d.url });
  if (d.state === 'restart') return `${t('net.dashboardAt', 'Bots dashboard on the home network: {url}', { url: d.url })} ${t('net.dashboardRestart', 'Restart the bots dashboard for this page to open.')}`;
  if (d.state === 'declined') return t('net.dashboardDeclined', 'You turned off the shared page of the bots dashboard: the launcher leaves it off.');
  if (d.state === 'old') return t('net.dashboardOld', 'The bots dashboard opens to other PCs from its version 3.4.3: update the bots.');
  if (d.state === 'busy') return t('net.dashboardBusy', 'Port 8090 is already used on this PC: the bots dashboard was not opened to the home network.');
  if (d.state === 'local') return t('net.dashboardLocal', 'The shared page of the bots dashboard (port {port}) is set to listen on this PC only: the launcher leaves your setting and opens nothing for it.', { port: d.port });
  return '';
}
function showLocalNote() {
  const open = $('input[name=net-mode]:checked')?.value === 'open';
  for (const id of ['#net-local-note', '#net-dashboard-note']) { const note = $(id); if (note) note.hidden = !open; }
}
document.addEventListener('change', event => { if (event.target.name === 'net-mode') showLocalNote(); });

// The line the friends put in their game: follows the address typed in "Who can join".
function friendsLine() {
  const code = $('#net-friends');
  const line = `set realmlist ${($('#net-address')?.value || '').trim() || '127.0.0.1'}${code?.dataset.suffix || ''}`;
  if (code) code.textContent = line;
  return line;
}
document.addEventListener('input', event => { if (event.target.id === 'net-address') friendsLine(); });

// "main-20261018-0ab739f5" reads "main-20261018" on the home cards (the full id stays in Verification).
function shortRelease(release) { return String(release || '').replace(/-[0-9a-f]{7,40}$/i, ''); }
