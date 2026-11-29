// The MIND-TEST launcher's server folder (PC gamer bug, 28/11): its .bat root must sit next to the launcher folder (a
// root inside it is refused as "inside the launcher folder"), and a server folder outside the root is refused even
// when it is empty (C:\server-mind was taken).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { launcherClash, serverAllowed } = require('../src/folder-rules.cjs');

const exeDir = 'C:\\Users\\joueur\\Downloads\\SquidBots-MIND-TEST';
// What the .bat sets: %~dp0..\serveur-mindtest (and the old one, %~dp0serveur-mindtest).
const root = path.resolve(`${exeDir}\\..\\serveur-mindtest`);
const oldRoot = path.resolve(`${exeDir}\\serveur-mindtest`);

test('the .bat root next to the launcher folder works, the old one inside it never could', () => {
  assert.equal(root, 'C:\\Users\\joueur\\Downloads\\serveur-mindtest');
  const server = path.join(root, 'CoA-Repack');
  assert.equal(launcherClash(server, exeDir), false);
  assert.equal(serverAllowed(server, root), true);
  assert.equal(launcherClash(path.join(oldRoot, 'CoA-Repack'), exeDir), true);
});

test('a server folder outside the root is refused, empty or not; the root itself too', () => {
  assert.equal(serverAllowed('C:\\server-mind', root), false);
  assert.equal(serverAllowed('C:\\CoAserver', 'C:\\SquidBots-MAJ30'), false);
  assert.equal(serverAllowed('C:\\SquidBots-MAJ30-bis\\CoA-Repack', 'C:\\SquidBots-MAJ30'), false);
  assert.equal(serverAllowed(root, root), false);
  assert.equal(serverAllowed('C:\\SquidBots-MAJ30\\CoA-Repack', 'C:\\SquidBots-MAJ30'), true);
});

test('the laptop: launcher unpacked inside C:\\SquidBots-MAJ30 next to its CoA-Repack', () => {
  assert.equal(launcherClash('C:\\SquidBots-MAJ30\\CoA-Repack', 'C:\\SquidBots-MAJ30\\SquidBots-MIND-TEST'), false);
});

test('a normal launcher (no root) has no limit', () => {
  assert.equal(serverAllowed('C:\\server-mind', ''), true);
  assert.equal(launcherClash('C:\\Games\\Conquest', 'C:\\Program Files\\SquidBots Server'), false);
});

// Lancer-dossier-existant.bat (Pilote 29/11): the player names an existing server folder (C:\server-mind); the test
// launcher uses that one folder exactly (COA_SERVER_ONLY), takes and updates it, and nothing else.
test('an existing server folder named by the player: that folder only', () => {
  const { updateAllowed } = require('../src/repack-update.cjs');
  assert.equal(serverAllowed('C:\\server-mind', '', 'C:\\server-mind'), true);
  assert.equal(serverAllowed('c:\\Server-Mind\\', '', 'C:\\server-mind'), true);
  assert.equal(updateAllowed('C:\\server-mind', '', 'C:\\server-mind'), true);
  assert.equal(serverAllowed('C:\\server-mind\\CoA-Repack', '', 'C:\\server-mind'), false);
  assert.equal(serverAllowed('C:\\server-mind-2', '', 'C:\\server-mind'), false);
  assert.equal(serverAllowed('C:\\CoAserver', '', 'C:\\server-mind'), false);
  assert.equal(updateAllowed('', '', 'C:\\server-mind'), false);
});
