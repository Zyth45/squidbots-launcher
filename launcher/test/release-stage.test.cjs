'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const data = name => JSON.parse(readFileSync(path.join(__dirname, '..', 'src', 'data', name), 'utf8'));
const find = (node, key) => { if (!node || typeof node !== 'object') return null; if (node.key === key) return node; for (const child of Object.values(node)) { const hit = find(child, key); if (hit) return hit; } return null; };

// coa.conf.dist, Ascension.CallboardCache.ReleaseStage: 3 opens Zul'Gurub, 4 Molten Core. The page had them swapped up
// to 0.6.4: a player who chose « Molten Core » (3) got it closed.
test('content released: Zul\'Gurub is stage 3, Molten Core stage 4', () => {
  const choices = Object.fromEntries(find(data('server-settings.json'), 'Ascension.CallboardCache.ReleaseStage').choices.map(choice => [choice.value, choice.label]));
  assert.match(choices[3].en, /^3 - Zul'Gurub$/); assert.match(choices[4].en, /^4 - Molten Core$/);
  assert.match(choices[3].fr, /Zul'Gurub/); assert.match(choices[4].fr, /Magma/);
  assert.match(choices[3].ru, /Гуруб/); assert.match(choices[4].ru, /Недра/);
  assert.match(choices[3].zh, /祖尔格拉布/); assert.match(choices[4].zh, /熔火之心/);
});
test('mythic simulated dungeons: the default is the module\'s, 58', () => {
  assert.equal(find(data('living-world.json'), 'AiPlayerbot.CoaWorld.DungeonSim.MythicMinItemLevel').default, 58);
});
