'use strict';
// « Play with your guild » (0.6.4): the settings CoA Bots 3.6.1 brings, greyed before it, and nothing written by itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const catalog = require('../src/catalog.cjs');
const page = fs.readFileSync(path.join(__dirname, '..', 'public/js/server.js'), 'utf8');
const NEW = { 'AiPlayerbot.CoaWorld.Guilds.PlayerGuildSwapPerMinute': '20', 'AiPlayerbot.CoaWorld.SimGuildGroups': '1', 'AiPlayerbot.CoaWorld.SimExcludeGuilds': '', 'AiPlayerbot.CoaWorld.SimExcludeBots': '', 'AiPlayerbot.CoaWorld.LfgBotLevelWindow': '0', 'AiPlayerbot.CoaLfgRoleMinGear': '3', 'DungeonClear.DungeonQueueFill.WorldBots': '0', 'DungeonClear.DungeonQueueFill.PreferGuild': '', 'DungeonClear.DungeonQueueFill.WorldBotCooldown': '600' };
const of = key => catalog.settings.find(setting => setting.key === key);

test('the guild settings of 3.6.1 have the default of its .conf.dist, and are asked of the installed version', () => {
  assert.deepEqual(catalog.refused, []);
  for (const [key, value] of Object.entries(NEW)) {
    const setting = of(key);
    assert.ok(setting, key);
    assert.deepEqual([setting.default, setting.needsDist, setting.since], [value, true, '3.6.1'], key);
    for (const lang of ['en', 'fr', 'de', 'ru', 'zh']) assert.ok(setting.label[lang] && setting.help[lang], `${key} ${lang}`);
  }
  assert.equal(of('AiPlayerbot.CoaBgGuildFirstSeconds'), undefined);
});

test('every setting of the guild page is in the catalog', () => {
  const block = /const GUILD_BLOCKS = \[([\s\S]*?)\n\];/.exec(page)[1];
  const keys = [...block.matchAll(/'((?:AiPlayerbot|DungeonClear|AllowTwoSide)[\w.]+)'/g)].map(match => match[1]);
  assert.equal(keys.length, 14);
  for (const key of keys) assert.ok(of(key), key);
  for (const key of Object.keys(NEW)) assert.ok(keys.includes(key), key);
});

test('Classic never resets what the player chose for the guild', () => {
  const classic = catalog.packs.find(pack => pack.id === 'classic').changes;
  for (const key of ['AiPlayerbot.CoaWorld.Guilds.PlayerGuildSwapPerMinute', 'AiPlayerbot.CoaWorld.SimGuildGroups', 'AiPlayerbot.CoaWorld.SimExcludeGuilds']) assert.equal(Object.hasOwn(classic, key), false, key);
});
