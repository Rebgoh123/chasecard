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
  assert.deepEqual(splitSearch('charizard ex 199/165'), { name: 'charizard ex', prefix: '', number: '199' }); assert.deepEqual(splitSearch('Porygon2'), { name: 'Porygon2', prefix: '', number: '' });
  const list = [{ id: 'svp-085', localId: '085', name: 'Pikachu' }, { id: 'A1-085', localId: '085', name: 'Pikachu' }, { id: 'x-2', localId: '2', name: 'Pikachu' }];
  const found = await searchCards('pikachu 85', async () => new Response(JSON.stringify(list)));
  assert.deepEqual(found, [{ id: 'svp-085', name: 'Pikachu', number: '085', setId: 'svp', image: '' }]);
});
test('search understands promo numbers with letters', async () => {
  const list = [{ id: 'xyp-XY143', localId: 'XY143', name: 'Magikarp' }, { id: 'smp-SM143', localId: 'SM143', name: 'Magikarp' }, { id: 'svp-143', localId: '143', name: 'Magikarp' }, { id: 'swshp-SWSH039', localId: 'SWSH039', name: 'Magikarp' }];
  const ids = async query => (await searchCards(query, async () => new Response(JSON.stringify(list)))).map(card => card.id);
  assert.deepEqual(await ids('magikarp xy143'), ['xyp-XY143']); assert.deepEqual(await ids('Magikarp XY 143'), ['xyp-XY143']);
  assert.deepEqual(await ids('magikarp svp143'), ['svp-143']); assert.deepEqual(await ids('magikarp swsh39'), ['swshp-SWSH039']);
  assert.deepEqual(await ids('magikarp 143'), ['xyp-XY143', 'smp-SM143', 'svp-143']);
  assert.equal(splitSearch('mew ex 151').name, 'mew ex');
});
test('search works with a card number alone', async () => {
  const cards = [{ id: 'xyp-XY143', localId: 'XY143', name: 'Magikarp' }, { id: 'xy1-143', localId: '143', name: 'Other' }, { id: 'svp-143', localId: '143', name: 'Another' }];
  const asked = [];
  const ids = async query => (await searchCards(query, async url => { asked.push(new URL(url).search); return new Response(JSON.stringify(cards)); })).map(card => card.id);
  assert.deepEqual(await ids('xy143'), ['xyp-XY143']); assert.deepEqual(asked, ['?localId=143', '?localId=xy']);
  assert.deepEqual(await ids('XY 143'), ['xyp-XY143']); assert.deepEqual(await ids('svp143'), ['svp-143']);
  assert.equal((await ids('143')).length, 3); assert.equal((await ids('#143/165')).length, 3);
  assert.equal(splitSearch('Porygon2').name, 'Porygon2'); assert.deepEqual(await ids(''), []);
});
