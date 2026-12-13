const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// The window's scripts share one global scope: a top-level function declared twice is silently replaced by the
// script loaded last (0.6.0: the console account banner was never drawn, its consoleView() being the home page's).
test('no top-level function of the window is declared twice', () => {
  const dir = path.join(__dirname, '..', 'public', 'js');
  const seen = new Map();
  const twice = [];
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.js'))) {
    for (const match of fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/^(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/gm)) {
      if (seen.has(match[1])) twice.push(`${match[1]} (${seen.get(match[1])}, ${file})`);
      else seen.set(match[1], file);
    }
  }
  assert.deepEqual(twice, []);
});

// The same in a class of the main process: a method declared twice keeps the last one (0.6.0: endProcess).
test('no method of a main-process class is declared twice', () => {
  const dir = path.join(__dirname, '..', 'src');
  const twice = [];
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.cjs'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const block of text.split(/^class\s+/m).slice(1)) {
      const body = block.split(/^}/m)[0];
      const names = [...body.matchAll(/^ {2}(?:async\s+)?(?:static\s+)?([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{/gm)].map(match => match[1]).filter(name => !['if', 'for', 'while', 'switch', 'catch'].includes(name));
      for (const name of new Set(names.filter((name, i) => names.indexOf(name) !== i))) twice.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(twice, []);
});
