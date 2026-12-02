'use strict';
// Self-update through electron-updater: latest.yml + installer published by the realm owner.
// electron-updater only checks the installer against the SHA-512 in latest.yml, which comes from
// the same host. The launcher therefore also reads launcher.json, signed with the owner's Ed25519
// key, and installs only an installer whose SHA-512 and version match that signed file.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { publicKey, fetchSigned } = require('./signing.cjs');

async function sha512(file) {
  const hash = crypto.createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('base64');
}

// A failure of the update host (nothing published, HTTP 4xx/5xx, timeout, no network) is not a problem on the
// player's PC: it is only noted, and tried again later. A refused signature, a full disk or a file that cannot be
// written stays an error.
function hostUnavailable(error) {
  if (!error || error.badSignature) return false;
  if (error.status || error.statusCode) return true;
  if (/^(ENOSPC|EPERM|EACCES|EBUSY|EROFS|EMFILE)$/.test(error.code || '')) return false;
  if (['TimeoutError', 'AbortError'].includes(error.name)) return true;
  const text = `${error.code || ''} ${error.message || ''} ${error.cause?.code || ''} ${error.cause?.message || ''}`;
  return /HTTP ?\d{3}|HttpError|timed? ?out|timeout|aborted|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ENETDOWN|net::ERR_|socket hang up|fetch failed|Nothing has been published|Cannot find (channel|latest)/i.test(text);
}

const UNAVAILABLE = 'The launcher update is not available right now. You can keep playing: it will be tried again later.';

function createLauncherUpdates(app, { feedUrl, key, fetchImpl, retryDelay = 20000, retryLater = 10 * 60 * 1000, updater: injected, log = () => {} }, notify, canRestart) {
  const trustKey = key ? publicKey(key) : null;
  let status;
  if (!app.isPackaged) status = { phase: 'development', message: 'Launcher updates run in the installed version only.' };
  else if (!feedUrl) status = { phase: 'disabled', message: 'Launcher updates are not configured.' };
  else if (!trustKey) status = { phase: 'disabled', message: 'Launcher updates need launcherUpdateKey in launcher.config.json.' };
  else status = { phase: 'idle', message: '' };
  const set = (phase, message, extra = {}) => { status = { phase, message, ...extra }; notify(status); };
  let updater = null;
  let checking = false;
  let signed = null;
  let downloaded = null;
  let later = null;
  // Every failure is logged in full; a failure of the host only shows a neutral note and is tried again later.
  const failed = (error, text) => {
    log(`${text}: ${error?.stack || error?.message || error}`);
    if (!hostUnavailable(error)) { set('error', `${text}: ${error?.message || error}`); return; }
    set('unavailable', UNAVAILABLE, { detail: error?.message || String(error) });
    clearTimeout(later);
    later = setTimeout(() => { later = null; api.check().catch(() => {}); }, retryLater);
    later.unref?.();
  };

  // launcher.json, signed: the version and SHA-512 of the only installer the launcher accepts.
  // fresh: an address past the caches (a host can hand out the previous launcher.json with its own valid signature).
  async function readSigned(fresh = false) {
    const url = new URL('launcher.json', feedUrl.endsWith('/') ? feedUrl : `${feedUrl}/`);
    if (fresh) url.searchParams.set('fresh', String(Date.now()));
    const result = await fetchSigned(url, { key: trustKey, fetchImpl, signal: AbortSignal.timeout(20000), maxBytes: 64 * 1024, redirect: 'follow' });
    const data = result.data;
    if (typeof data?.version !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(data.sha512 || '')) throw new Error('launcher.json is malformed.');
    signed = { version: data.version, sha512: data.sha512 };
  }

  async function matchesSignature(info) {
    if (!signed || !info?.downloadedFile || info.version !== signed.version) return false;
    return (await sha512(info.downloadedFile)) === signed.sha512;
  }

  if (status.phase === 'idle') {
    updater = injected || require('electron-updater').autoUpdater;
    updater.setFeedURL({ provider: 'generic', url: feedUrl });
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    updater.on('checking-for-update', () => set('checking', 'Checking for a new launcher…'));
    updater.on('update-available', info => set('downloading', `Downloading launcher ${info.version}…`, { version: info.version, percent: 0 }));
    updater.on('download-progress', progress => set('downloading', 'Downloading the new launcher…', { percent: Math.round(progress.percent) }));
    updater.on('update-not-available', () => set('ready', 'Your launcher is up to date.'));
    updater.on('update-downloaded', info => {
      // Just after a release, the host can still hand out the previous launcher.json for a moment: read again
      // twice, 20 s apart, before refusing the installer.
      (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt) { await new Promise(resolve => setTimeout(resolve, retryDelay)); await readSigned(true).catch(() => {}); }
          if (await matchesSignature(info)) return true;
        }
        return false;
      })().then(ok => {
        if (!ok) {
          downloaded = null;
          // What was compared, so a refusal can be explained (02/12: one refusal on the real feed left no trace).
          (async () => log(`Launcher update refused: installer ${info?.version} ${info?.downloadedFile ? await sha512(info.downloadedFile).catch(error => `(${error.message})`) : '(no file)'}, launcher.json ${signed ? `${signed.version} ${signed.sha512}` : '(not read)'}`))().catch(() => {});
          // Nothing is installed. Reproduced on 02/12: a launcher.json one release behind latest.yml (a host
          // still handing out the previous one) gives exactly this; so a neutral note and a check again later,
          // like a host that does not answer, rather than a red error the player cannot do anything about.
          set('unavailable', UNAVAILABLE, { detail: 'The new launcher does not match launcher.json yet. It was not installed.' });
          clearTimeout(later);
          later = setTimeout(() => { later = null; api.check().catch(() => {}); }, retryLater);
          later.unref?.();
          return;
        }
        downloaded = info;
        set('downloaded', `Launcher ${info.version} is ready. Restart to install it.`, { version: info.version });
      }).catch(error => failed(error, 'Launcher update failed'));
    });
    updater.on('error', error => failed(error, 'Launcher update failed'));
  }

  const api = {
    get status() { return status; },
    async check() {
      if (!updater || checking || ['downloading', 'downloaded'].includes(status.phase)) return status;
      checking = true;
      try {
        await readSigned();
        await updater.checkForUpdates();
      } catch (error) {
        failed(error, 'The launcher update could not be checked');
      } finally { checking = false; }
      return status;
    },
    async install() {
      if (!updater || status.phase !== 'downloaded' || !downloaded) throw new Error('No launcher update is ready yet.');
      await canRestart();
      if (!(await matchesSignature(downloaded))) { set('error', 'The new launcher does not match its signature. It was not installed.'); throw new Error(status.message); }
      // Silent (/S): the installer asks nothing on an update, keeps its folder, and starts the new launcher.
      updater.quitAndInstall(true, true);
    },
  };
  return api;
}

module.exports = { createLauncherUpdates, hostUnavailable, sha512 };
