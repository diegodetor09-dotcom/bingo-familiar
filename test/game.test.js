import test from 'node:test';
import assert from 'node:assert/strict';
import { createCard, createUniqueCard, isValidCard, checkClaim, rowNumbers } from '../game.js';

test('20.000 cartones aleatorios cumplen el formato español', () => {
  const seen = new Set();
  for (let i = 0; i < 20000; i++) {
    const card = createCard();
    assert.ok(isValidCard(card), JSON.stringify(card));
    for (const n of card.flat()) if (n) seen.add(n);
  }
  assert.equal(seen.size, 90, 'todos los números aparecen en algún cartón');
});

test('los cartones no se repiten entre jugadores', () => {
  const cards = [];
  for (let i = 0; i < 60; i++) cards.push(createUniqueCard(cards));
  assert.equal(new Set(cards.map(String)).size, 60);
});

test('línea y bingo exigen números salidos y marcados', () => {
  const card = createCard();
  const row = rowNumbers(card[1]), all = card.flatMap(rowNumbers);
  assert.equal(checkClaim('line', card, row, row).ok, true);
  assert.deepEqual(checkClaim('line', card, row, row.slice(1)).notDrawn, [row[0]]);
  assert.deepEqual(checkClaim('line', card, row.slice(1), row).notMarked, [row[0]]);
  assert.equal(checkClaim('bingo', card, row, all).ok, false);
  assert.equal(checkClaim('bingo', card, all, all).ok, true);
});
