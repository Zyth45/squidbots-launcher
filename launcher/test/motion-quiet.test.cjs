// A dot or a light that can stay on screen for hours must not animate: under a blurred panel a pulsing dot kept half
// a core busy on a small PC. Every animation pauses while the window is not in front.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'lite.css'), 'utf8');
const boot = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'boot.js'), 'utf8');

test('lasting dots and lights do not animate', () => {
  const rule = selector => (css.match(new RegExp(`^${selector.replace(/[.]/g, '\.')} \{[^}]*\}`, 'm')) || [''])[0];
  assert.ok(rule('.dot'), '.dot rule found');
  assert.doesNotMatch(rule('.dot'), /animation/);
  assert.ok(rule('.light.busy'), '.light.busy rule found');
  assert.doesNotMatch(rule('.light.busy'), /animation/);
});

test('animations pause while the window is not in front', () => {
  assert.match(css, /html\.asleep \*[^{]*\{ animation-play-state: paused !important; \}/);
  assert.match(boot, /classList\.toggle\('asleep', document\.hidden \|\| !document\.hasFocus\(\)\)/);
  assert.match(boot, /addEventListener\('blur', motionAsleep\)/);
});
