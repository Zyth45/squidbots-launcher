// Uploads a launcher published by publish-launcher.mjs to the GitHub release, in the order that keeps every player
// safe (lesson of 02/12, 0.5.4: a launcher.json one release behind latest.yml makes the running launchers refuse the
// new installer):
//   1. the installers and the blockmap (nobody is pointed at them yet);
//   2. launcher.json + launcher.json.sig, then wait until the PUBLIC address (not the API), with and without a
//      cache-buster, gives this very file 3 times in a row, 20 s apart. With latest.yml still on the old version, a
//      running launcher sees « up to date »: this state changes nothing for anyone;
//   3. latest.yml, and the same wait.
// Nothing is deleted. Usage (run only with the user's go):
//   node tools/upload-launcher.mjs <published folder> [--repo Zyth45/squidbots-updates] [--tag launcher]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const dir = argv[0];
const repo = opt('repo', 'Zyth45/squidbots-updates'), tag = opt('tag', 'launcher');
const tries = Number(opt('tries', 45)), gap = Number(opt('gap', 20000));
if (!dir || !fs.existsSync(path.join(dir, 'launcher.json'))) { console.log('Usage: node tools/upload-launcher.mjs <published folder> (launcher.json, .sig, latest.yml, Setup)'); process.exit(1); }
const signed = JSON.parse(fs.readFileSync(path.join(dir, 'launcher.json'), 'utf8'));
const setups = [signed.file, `${signed.file}.blockmap`, 'SquidBots-Server-Setup.exe'].filter(f => fs.existsSync(path.join(dir, f)));
if (!setups.includes(signed.file) || !setups.includes(`${signed.file}.blockmap`)) throw new Error(`${signed.file} or its blockmap is missing`);
if (!fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8').includes(signed.sha512)) throw new Error('latest.yml does not match launcher.json');

const upload = files => { console.log('upload', files.join(' ')); execFileSync('gh', ['release', 'upload', tag, '-R', repo, '--clobber', ...files.map(f => path.join(dir, f))], { stdio: 'inherit' }); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function stable(names) {
  const base = `https://github.com/${repo}/releases/download/${tag}/`;
  let row = 0;
  for (let i = 0; i < tries; i++) {
    let same = true;
    for (const name of names) {
      const want = fs.readFileSync(path.join(dir, name));
      for (const url of [base + name, `${base}${name}?fresh=${Date.now()}`]) {
        const got = await fetch(url, { cache: 'no-store', redirect: 'follow' }).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null);
        if (!got || !Buffer.from(got).equals(want)) same = false;
      }
    }
    row = same ? row + 1 : 0;
    console.log(`${new Date().toISOString().slice(11, 19)} ${names.join(' + ')}: ${same ? 'public' : 'not yet'} (${row}/3)`);
    if (row >= 3) return;
    await sleep(gap);
  }
  throw new Error(`${names.join(' + ')} not served by the public address: stop here, latest.yml is not sent (nothing changes for the players).`);
}

if (argv.includes('--verify')) { await stable(['launcher.json', 'launcher.json.sig', 'latest.yml']); console.log('served as published'); process.exit(0); }
upload(setups);
upload(['launcher.json', 'launcher.json.sig']);
await stable(['launcher.json', 'launcher.json.sig']);
upload(['latest.yml']);
await stable(['latest.yml']);
console.log(`launcher ${signed.version} uploaded and served; now: gh release download + signature check, prove-launcher on the downloaded setup, and the real self-update from the previous version.`);
