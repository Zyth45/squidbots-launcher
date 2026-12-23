'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decode, encode } = require('../src/conf-text.cjs');
const { ServerConfig } = require('../src/server-config.cjs');
const { setKey } = require('../src/modules.cjs');

const ansi = text => Buffer.from(text, 'latin1');
function server(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conf-text-'));
  for (const [name, bytes] of Object.entries(files)) { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); }
  return root;
}
const BOTS = 'CoA-Bots/Core/configs/modules/playerbots.conf', CLEAR = 'CoA-Bots/Core/configs/modules/mod_dungeon_clear.conf';

test('every byte of an ANSI file comes back; UTF-8 stays UTF-8; a letter ANSI lacks makes it UTF-8', () => {
  const all = Buffer.from(Array.from({ length: 256 }, (_x, i) => i));
  assert.deepEqual(encode(decode(all), all), all);
  assert.equal(decode(Buffer.from([0x92, 0x80, 0xe9])), '’€é');
  const utf8 = Buffer.from('\ufeff# é Привет', 'utf8');
  assert.deepEqual(encode(decode(utf8), utf8), utf8);
  assert.deepEqual(encode('Привет', all), Buffer.from('Привет', 'utf8'));
  assert.deepEqual(encode('é', null), Buffer.from('é', 'utf8'));
});

test('a setting saved in an ANSI .conf changes its line only', async () => {
  const text = value => ansi(`# R\xe9glages de l'\xe9quipe \x96 no\xebl\r\nAiPlayerbot.MaxRandomBots = ${value}\r\n`);
  const root = server({ [BOTS]: text(500) });
  await new ServerConfig(root).save([{ file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '300' }]);
  assert.deepEqual(fs.readFileSync(path.join(root, BOTS)), text(300));
});

test('several files: all of them or none', async t => {
  const root = server({ [BOTS]: 'AiPlayerbot.MaxRandomBots = 500\n', [CLEAR]: 'DungeonClear.BgQueueFill.Enable = 0\n' });
  const config = new ServerConfig(root), fsp = require('node:fs/promises'), rename = fsp.rename;
  const changes = [{ file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '300' }, { file: 'mod_dungeon_clear.conf', key: 'DungeonClear.BgQueueFill.Enable', value: '1' }];
  let n = 0;
  t.mock.method(fsp, 'rename', async (...args) => { if (/\.conf$/.test(args[1]) && ++n === 2) throw new Error('EPERM: locked'); return rename(...args); });
  await assert.rejects(config.save(changes), /Nothing was saved: EPERM/);
  assert.match(fs.readFileSync(path.join(root, BOTS), 'utf8'), /= 500/); assert.match(fs.readFileSync(path.join(root, CLEAR), 'utf8'), /= 0/);
  assert.deepEqual((await config.backups()).length, 0);
  assert.equal(fs.readdirSync(path.join(root, path.dirname(BOTS))).some(name => name.endsWith('.coa-tmp')), false);
  t.mock.restoreAll();
  assert.equal((await config.save(changes)).written.length, 2);
  // A key the second file does not have: the first one is left alone too.
  await assert.rejects(config.save([{ file: 'playerbots.conf', key: 'AiPlayerbot.MaxRandomBots', value: '100' }, { file: 'mod_dungeon_clear.conf', key: 'DungeonClear.Nowhere', value: '1' }]), /Not found/);
  assert.match(fs.readFileSync(path.join(root, BOTS), 'utf8'), /= 300/);
});
