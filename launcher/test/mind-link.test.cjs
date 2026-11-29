'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The IA MIND+ pill of the CoA realm card (user 29/11): its state, a link to the Modules card, never a switch.
const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'server.js'), 'utf8');
const pick = name => { const start = source.indexOf(`function ${name}(`); assert.ok(start >= 0, name); let depth = 0; for (let i = source.indexOf('{', start); i < source.length; i++) { if (source[i] === '{') depth++; else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1); } throw new Error(name); };

function render(state, api = {}) {
  const calls = { tests: 0, loads: 0, refresh: [] };
  const context = {
    App: { state, api: { mindTest: async url => { calls.tests++; calls.url = url; return api.result || { ok: true, models: [] }; } }, refresh: tab => calls.refresh.push(tab) },
    t: (key, fallback) => `${key}|${fallback}`, esc: text => String(text), icon: name => `<i:${name}>`,
    loadMind: () => { calls.loads++; },
  };
  vm.createContext(context);
  vm.runInContext(`${pick('mindEnable')}\n${pick('mindLink')}\nthis.html = mindLink();`, context);
  return { html: context.html, calls };
}

test('without CoA Bots 3.4 (IA MIND+ unknown) nothing is shown; not loaded yet, it is loaded', () => {
  assert.equal(render({ mind: { known: false } }).html, '');
  const { html, calls } = render({});
  assert.equal(html, '');
  assert.equal(calls.loads, 1);
});

test('off: « off · turn it on », a link to the Modules card and no switch', () => {
  const { html, calls } = render({ mind: { known: true, enable: false, url: 'http://127.0.0.1:11434' } });
  assert.match(html, /data-action="mind-open"/);
  assert.match(html, /mind\.linkOff\|IA MIND\+: off · turn it on/);
  assert.doesNotMatch(html, /switch|mind-switch/);
  assert.equal(calls.tests, 0);
});

test('on, the running server reaches Ollama: « on · Ollama answers »; it does not: « does not answer »', () => {
  assert.match(render({ mind: { known: true, enable: true, live: { reachable: true } } }).html, /pill ok.*Ollama answers/);
  assert.match(render({ mind: { known: true, enable: true, live: { reachable: false } } }).html, /pill warn.*Ollama does not answer/);
});

test('on, server stopped: one test of the address in the background, then its answer', () => {
  const state = { mind: { known: true, enable: true, url: 'http://10.0.0.5:11434' } };
  const first = render(state);
  assert.match(first.html, /mind\.linkOn\|IA MIND\+: on</);
  assert.equal(first.calls.tests, 1);
  assert.equal(first.calls.url, 'http://10.0.0.5:11434');
  assert.equal(render(state).calls.tests, 0);
  assert.match(render({ ...state, mindTest: { ok: false, error: 'refused' } }).html, /pill warn.*does not answer/);
});

test('the switch just turned on (saving) shows on at once', () => {
  assert.match(render({ mind: { known: true, enable: false }, mindWanted: true, mindAutoTest: true }).html, /mind\.linkOn/);
});
