// A launcher version with a suffix (0.5.2-mind.1, the MIND-TEST build, 28/11): the renderer's versionBelow read it as
// 0.5.0 and asked for launcher 0.5.1. It now orders versions as compareVersions does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compareVersions } = require('../src/repack-update.cjs');
const since = require('../src/settings-since.cjs');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'update.js'), 'utf8');
const body = /function versionBelow\(a, b\) \{[\s\S]*?\n\}/.exec(source)[0];
const versionBelow = new Function(`${body}; return versionBelow;`)();

test('0.5.2-mind.1 >= 0.5.1 (renderer, main and What\'s new)', () => {
  assert.equal(versionBelow('0.5.2-mind.1', '0.5.1'), false);
  assert.ok(compareVersions('0.5.2-mind.1', '0.5.1') >= 0);
  assert.ok(since.compareVersions('0.5.2-mind.1', '0.5.1') > 0);
});

test('versionBelow agrees with compareVersions', () => {
  const list = ['0.4.3', '0.5', '0.5.0', '0.5.1', '0.5.2', '0.5.2-mind.1', '0.5.2-beta.1', '0.5.2-beta.2', '0.6.0', '1.0', '3.0-test-a57', '3.0'];
  for (const a of list) for (const b of list) assert.equal(versionBelow(a, b), compareVersions(a, b) < 0, `${a} < ${b}`);
});

test('public versions without a suffix are unchanged', () => {
  assert.equal(versionBelow('0.5.0', '0.5.1'), true);
  assert.equal(versionBelow('0.5.1', '0.5.1'), false);
  assert.equal(versionBelow('0.5.10', '0.5.9'), false);
  assert.equal(since.compareVersions('0.5.1', '0.5.2') < 0, true);
});
