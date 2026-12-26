'use strict';
// A redraw between the press and the release of the mouse loses the click (0.6.4: the first click on a tab, while the
// page was still loading): every render waits for the release, not only App.redraw.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/core.js'), 'utf8');

test('no render while the mouse is pressed; it comes right after the release', () => {
  const listeners = {}, timers = [];
  let drawn = 0;
  const window = {};
  const context = { window, Date, console, setTimeout: work => timers.push(work), clearTimeout() {}, setInterval() {}, addEventListener: (name, work) => (listeners[name] ||= []).push(work), document: { activeElement: null, querySelectorAll: () => [], documentElement: { dataset: {} }, getElementById: () => null, addEventListener() {}, querySelector: () => ({ innerHTML: '', style: {} }) } };
  vm.createContext(context);
  vm.runInContext(`${source}\nthis.App = App;`, context);
  const { App } = context;
  Object.assign(context, { t: (key, text) => text, icon: () => '', esc: String, isNew: () => false, applyBars() {} });
  App.state.config = { edition: 'server', game: {} };
  App.state.tab = 'home';
  App.pages.home = { render: () => { drawn += 1; return ''; } };
  const fire = (name, target = {}) => { for (const work of listeners[name] || []) work({ target }); };
  fire('pointerdown');
  App.render();
  assert.equal(drawn, 0);
  fire('pointerup');
  timers.splice(0).forEach(work => work());
  assert.equal(drawn, 1);
  App.render();
  assert.equal(drawn, 2, 'at once when nothing is pressed');
});

test('the Squid World window, opened by itself, waits for the release of the mouse too', () => {
  const listeners = {}, timers = [], opened = [];
  // The one dialog of the page, as core.js opens it.
  const element = { innerHTML: '', className: '', open: false, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], focus() {}, showModal() { this.open = true; opened.push(body.innerHTML || this.innerHTML); } }, body = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], scrollTop: 0 };
  const context = { window: {}, Date, console, setTimeout: work => timers.push(work), clearTimeout() {}, setInterval() {}, addEventListener: (name, work) => (listeners[name] ||= []).push(work), document: { activeElement: null, querySelectorAll: () => [], documentElement: { dataset: {} }, getElementById: () => null, querySelector: name => (name === '#dialog-body' ? body : element) }, localStorage: { getItem: () => null, setItem() {} } };
  vm.createContext(context);
  const server = fs.readFileSync(path.join(__dirname, '..', 'public/js/server.js'), 'utf8').replace(/\r\n/g, '\n'), from = server.indexOf('function livingOfferDialog(');
  let offered = true;
  vm.runInContext(`${source}\nthis.App = App;\n${server.slice(from, server.indexOf('\n}', from) + 2)}`, context);
  Object.assign(context, { t: (key, text) => text, esc: String, icon: () => '', isNew: () => offered, markSeen: () => { offered = false; } });
  context.App.state.realms = { supported: true, realms: [{ key: 'living', ready: true, state: 'absent' }] };
  const fire = name => { for (const work of listeners[name] || []) work({ target: {} }); }, tick = () => timers.splice(0).forEach(work => work());
  fire('pointerdown');
  context.livingOfferDialog();
  tick();
  assert.equal(opened.length, 0, 'not while the mouse is pressed');
  assert.equal(offered, true, 'and not counted as seen');
  fire('pointerup');
  tick();
  tick();
  assert.equal(opened.length, 1, 'once, after the release');
  assert.match(opened[0], /Squid World/);
});
