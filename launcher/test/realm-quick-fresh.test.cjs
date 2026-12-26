'use strict';
// The realm cards keep the values they read. After an update of the server, or a save on the settings page, they read them again:
// found on 26/12, "Recycle rerolls" stayed greyed out ("Available with CoA Bots 3.7") right after the update to 3.7.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const js = name => fs.readFileSync(path.join(__dirname, '../public/js', name), 'utf8').replace(/\r\n/g, '\n');
const REROLLS = 'AiPlayerbot.CoaWorld.Population.Rerolls';
const cut = (text, start) => { const from = text.indexOf(start); assert.ok(from >= 0, start); return text.slice(from, text.indexOf('\n}', from) + 3); };

function page(settings) {
  const none = () => Promise.resolve(null);
  const api = new Proxy({ serverSettings: async () => ({ settings: settings.now }), serverInfo: async () => ({}), bootstrap: async () => ({}) }, { get: (all, key) => all[key] || none });
  const App = { state: { realms: {}, config: { edition: 'lite' } }, api, refresh() {}, render() {} };
  const context = vm.createContext({ App, confRealm: () => 'living', translateError: String, REROLL_KEY: REROLLS, CHAT_KEY: 'c', SELFLOOT_KEY: 's', MAXLEVEL_KEY: 'm', CATCHUP_KEY: 'u', POP_KEYS: ['a', 'b'], LEVEL_KEYS: {} });
  vm.runInContext(cut(js('realms.js'), 'function quickOf(') + cut(js('server.js'), 'async function loadConf(') + cut(js('boot.js'), 'App.reloadAll = async') + ';this.quickOf = quickOf; this.loadConf = loadConf;', context);
  return { App, read: async () => { context.quickOf('living'); await new Promise(setImmediate); return context.quickOf('living'); }, loadConf: context.loadConf };
}

for (const [name, again] of [['the server was updated', p => p.App.reloadAll()], ['the settings page read its values again', p => p.loadConf()]]) {
  test('realm cards: values read again once ' + name, async () => {
    const settings = { now: [] }, p = page(settings);
    assert.equal((await p.read()).hasRerolls, false);
    settings.now = [{ key: REROLLS, value: '1' }];
    assert.equal((await p.read()).hasRerolls, false, 'kept until something changes');
    await again(p);
    const q = await p.read();
    assert.equal(q.hasRerolls, true);
    assert.equal(q.rerolls, '1');
  });
}
