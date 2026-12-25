import test from 'node:test';
import assert from 'node:assert/strict';
import { finishesOf, marketPrice, searchCards, splitSearch } from '../src/lib/prices.mjs';

const rates = { USD: 0.8, EUR: 0.5 };
const card = { variants: { normal: true, reverse: true }, pricing: { tcgplayer: { normal: { marketPrice: 4 } }, cardmarket: { trend: 9, 'trend-holo': 2 } } };
test('converts prices to SGD, preferring TCGplayer', () => {
  assert.deepEqual(marketPrice(card, 'Normal', rates), { cents: 500, source: 'TCGplayer' });
  assert.deepEqual(marketPrice(card, 'Reverse holo', rates), { cents: 400, source: 'Cardmarket' });
});
test('never prices one finish as another', () => {
  assert.equal(marketPrice(card, '1st edition', rates), null); assert.equal(marketPrice({}, 'Normal', rates), null);
  assert.deepEqual(finishesOf(card), ['Normal', 'Reverse holo']);
});
test('search understands card numbers and leaves out digital cards', async () => {
  assert.deepEqual(splitSearch('charizard ex 199/165'), { name: 'charizard ex', number: '199' }); assert.deepEqual(splitSearch('Porygon2'), { name: 'Porygon2', number: '' });
  const list = [{ id: 'svp-085', localId: '085', name: 'Pikachu' }, { id: 'A1-085', localId: '085', name: 'Pikachu' }, { id: 'x-2', localId: '2', name: 'Pikachu' }];
  const found = await searchCards('pikachu 85', async () => new Response(JSON.stringify(list)));
  assert.deepEqual(found, [{ id: 'svp-085', name: 'Pikachu', number: '085', setId: 'svp', image: '' }]);
});
