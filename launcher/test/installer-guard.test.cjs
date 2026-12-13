// The Setup must never close processes by a bare prefix of the install folder (electron-builder's default stops
// every process whose path starts with $INSTDIR: with an empty /D= that was every process of the user).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const nsh = fs.readFileSync(path.join(__dirname, '..', 'editions', 'server', 'installer.nsh'), 'utf8');

test('the server Setup replaces the process check of electron-builder', () => {
  assert.match(nsh, /!macro customCheckAppRunning/);
  assert.match(nsh, /!macro customInit/);
  assert.match(nsh, /SQB_INSTDIR", t "\$INSTDIR\\"/, 'the folder ends with a backslash and goes through the environment');
  assert.doesNotMatch(nsh, /StartsWith\('\$INSTDIR/, 'the folder is never written inside the PowerShell command');
});

test('an empty folder or a drive root stops the Setup before anything', () => {
  const init = nsh.slice(nsh.indexOf('!macro customInit'), nsh.indexOf('!macroend', nsh.indexOf('!macro customInit')));
  assert.match(init, /sqbSafeDir "\$INSTDIR"/);
  assert.match(init, /InstallLocation/);
  assert.match(init, /Quit/);
});
