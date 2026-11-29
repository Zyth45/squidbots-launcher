'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Order of the module cards asked by the user: SquidBots first, IA MIND+ second (29/11), then Dawnrise, Manastorm,
// Dungeon Clear, SquidBots-AH, Enchanter, Rotation.
test('Modules page: IA MIND+ is the second card, right after SquidBots', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'server.js'), 'utf8');
  const at = mark => { const index = source.indexOf(mark); assert.ok(index > 0, `${mark} not found`); return index; };
  const order = [
    at("moduleArt('squidbots')"),
    at('${mindCard()}'),
    at('${dawnriseCard('),
    at("moduleArt('manastorm')"),
    at("moduleArt('dungeonclear')"),
    at("moduleArt('ahbot')"),
    at('${enchanterCard('),
    at("moduleArt('rotation')"),
  ];
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.equal(source.split('${mindCard()}').length, 2, 'the IA MIND+ card is drawn once');
});
