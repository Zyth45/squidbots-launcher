// IA MIND+ card (Pilote 29/11): the switch saves at once; « Save » clicked 800 ms later, while that save and the reload
// by the running server were still going, sent the old Enable and wrote Enable = 0 last. Saves now go one at a time and
// the value asked for wins. Also: the dashboard tile status is read again with the live figures (refreshLive).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const js = name => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', name), 'utf8');
const server = js('server.js');
const block = /let mindQueue = [\s\S]*?\nfunction mindSave\(enable\) \{[\s\S]*?\n\}/.exec(server)[0];
const actions = /'mind-save': [^\n]*\n\s*'mind-switch': [^\n]*/.exec(server)[0];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function card({ delay = 300, fail = false } = {}) {
  const disk = { enable: false };
  const calls = [];
  let busy = 0, overlap = false;
  const App = {
    state: { mind: { known: true, enable: false, url: 'http://127.0.0.1:11434', model: 'gemma3n:e4b', keepAlive: 10 }, mindForm: { url: 'http://127.0.0.1:11434', model: 'gemma3n:e4b', keepAlive: '10' } },
    api: {
      async mindSave(value) {
        calls.push(value.enable);
        if (++busy > 1) overlap = true;
        await sleep(delay);
        busy--;
        if (fail) throw new Error('boom');
        disk.enable = value.enable;
        return { known: true, enable: disk.enable, url: value.url, model: value.model, keepAlive: Number(value.keepAlive), reloaded: true, running: true };
      },
    },
    render() {},
  };
  const toasts = [];
  const guard = async action => { try { return await action(); } catch (error) { toasts.push(['error', error.message]); } };
  const make = new Function('App', 't', 'toast', 'guard', `${block}\nconst acts = {${actions}};\nreturn { acts, mindEnable };`);
  const { acts, mindEnable } = make(App, (k, f) => f, (m, kind) => toasts.push([kind, m]), guard);
  return { App, acts, mindEnable, disk, calls, toasts, overlap: () => overlap };
}

test('switch then « Save » 800 ms later (reload slower): Enable stays 1', async () => {
  const c = card({ delay: 2000 });
  const one = c.acts['mind-switch']({ dataset: { on: '0' } });
  assert.equal(c.mindEnable(), true, 'the switch shows on at once');
  await sleep(800);
  const two = c.acts['mind-save']({});
  await Promise.all([one, two]);
  assert.deepEqual(c.calls, [true, true]);
  assert.equal(c.disk.enable, true);
  assert.equal(c.App.state.mind.enable, true);
  assert.equal(c.mindEnable(), true);
  assert.equal(c.overlap(), false, 'never two saves at once');
  assert.equal(c.toasts.filter(([kind]) => kind === 'success').length, 1);
});

test('two quick clicks on the switch: off again, saved in order', async () => {
  const c = card({ delay: 200 });
  const one = c.acts['mind-switch']({ dataset: { on: '0' } });
  const two = c.acts['mind-switch']({ dataset: { on: '0' } });
  await Promise.all([one, two]);
  assert.deepEqual(c.calls, [false, false], 'each save sends the last value asked for');
  assert.equal(c.disk.enable, false);
  assert.equal(c.mindEnable(), false);
  assert.equal(c.overlap(), false);
});

test('« Save » alone keeps the saved Enable', async () => {
  const c = card({ delay: 10 });
  c.App.state.mind.enable = true; c.disk.enable = true;
  await c.acts['mind-save']({});
  assert.deepEqual(c.calls, [true]);
  assert.equal(c.disk.enable, true);
});

test('a failed save shows the saved state again and does not block the next one', async () => {
  const c = card({ delay: 10, fail: true });
  await c.acts['mind-switch']({ dataset: { on: '0' } });
  assert.equal(c.mindEnable(), false);
  assert.ok(c.toasts.some(([kind]) => kind === 'error'));
  const ok = card({ delay: 10 });
  await ok.acts['mind-switch']({ dataset: { on: '0' } });
  assert.equal(ok.disk.enable, true);
});

test('the dashboard tile is read again with the live figures', () => {
  const body = /async function refreshLive\(\) \{[\s\S]*?\n\}/.exec(js('serverhome.js'))[0];
  assert.match(body, /App\.state\.dashboard = await App\.api\.dashboardStatus\(\)/);
  assert.match(js('serverhome.js'), /setInterval\(refreshLive, 10000\)/);
});
