import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCard } from '../src/lib/cards.mjs';
import { findCards, finishesOf, lookupQueries, marketPrice, matchVersion, searchCards, splitSearch, splitWords, stampsOf, versionsOf } from '../src/lib/prices.mjs';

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
test('tells unlimited, double holo and 1st edition apart', () => {
  const magikarp = { variants: { holo: true, firstEdition: true }, pricing: { tcgplayer: { 'unlimited-holofoil': { marketPrice: 400 } }, cardmarket: { trend: 460 } } };
  assert.deepEqual(finishesOf(magikarp), ['Unlimited holo', '1st edition']); assert.deepEqual(finishesOf({ variants: { holo: true } }), ['Holo']);
  for (const finish of ['Unlimited holo', 'Holo']) assert.deepEqual(marketPrice(magikarp, finish, rates), { cents: 50000, source: 'TCGplayer' });
  for (const finish of ['Double holo', '1st edition']) assert.equal(marketPrice(magikarp, finish, rates), null);
  for (const finish of ['Unlimited holo', 'Double holo']) assert.equal(normalizeCard({ name: 'Shining Magikarp', finish }).finish, finish);
});
test('looks saved cards up by name and number without the grade', () => {
  assert.deepEqual(lookupQueries({ name: 'Pikachu grunt 14 (PSA10)', number: '' }), ['Pikachu grunt 14', 'Pikachu grunt', 'Pikachu 14']);
  assert.deepEqual(lookupQueries({ name: 'Van Gogh #85 PSA9', number: '' })[0], 'Van Gogh 85');
  assert.deepEqual(lookupQueries({ name: 'Magikarp', number: 'XY143' }), ['Magikarp XY143', 'Magikarp']);
  assert.deepEqual(lookupQueries({ name: 'Mewtwo vstar PSA10', number: '' }), ['Mewtwo vstar']);
});
test('a stamped card only gets a price of its own', () => {
  const plain = { type: 'holo', thirdParty: { cardmarket: 1, tcgplayer: 2 }, pricing: { tcgplayer: { holofoil: { marketPrice: 4 } } } };
  const stamped = { type: 'holo', stamp: ['pokemon-center'], thirdParty: { cardmarket: 3, tcgplayer: 4 }, pricing: { tcgplayer: { holofoil: { marketPrice: 40 } } } };
  const shared = { ...plain, stamp: ['staff'] }, first = { ...plain, stamp: ['1st-edition'] };
  const item = { pricing: plain.pricing, variants_detailed: [plain, stamped, shared, first] };
  assert.deepEqual(stampsOf(item), ['Pokémon Center', 'Staff']);
  assert.equal(marketPrice(item, 'Holo', rates).cents, 500); assert.equal(marketPrice(item, 'Holo', rates, 'Pokémon Center').cents, 5000);
  for (const stamp of ['Staff', 'Stamped']) assert.equal(marketPrice(item, 'Holo', rates, stamp), null);
  assert.equal(marketPrice(item, 'Normal', rates, 'Pokémon Center'), null);
});
test('search understands finish and stamp words', async () => {
  assert.deepEqual(splitWords('shining magikarp 66 1st edition holo'), { rest: 'shining magikarp 66', finish: '1st edition', stamp: undefined });
  assert.deepEqual(splitWords('Charmander 44 pokemon center stamp'), { rest: 'Charmander 44', finish: undefined, stamp: 'Pokémon Center' });
  assert.deepEqual(splitWords('pikachu reverse holo without stamp'), { rest: 'pikachu', finish: 'Reverse holo', stamp: '' });
  assert.equal(splitWords('Reversal Energy').rest, 'Reversal Energy');
  const cards = [{ id: 'svp-044', localId: '044', name: 'Charmander' }, { id: 'swsh1-1', localId: '1', name: 'Pokémon Center Lady' }];
  const plain = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const details = { 'svp-044': { variants: { holo: true }, variants_detailed: [{ type: 'holo', stamp: ['pokemon-center'] }] } };
  const fetcher = async url => new URL(url).pathname.endsWith('/svp-044') ? new Response(JSON.stringify(details['svp-044'])) : new Response(JSON.stringify(cards.filter(card => plain(card.name).includes(plain(new URL(url).searchParams.get('name'))))));
  const found = await findCards('charmander 44 pokemon center', fetcher);
  assert.deepEqual([found.results[0].id, found.stamp, found.listed], ['svp-044', 'Pokémon Center', true]);
  assert.equal((await findCards('charmander reverse holo', fetcher)).listed, false); assert.equal((await findCards('charmander double holo', fetcher)).listed, false);
  const lady = await findCards('Pokemon Center Lady', fetcher); assert.deepEqual([lady.results[0].id, lady.stamp], ['swsh1-1', undefined]);
  const card = { variants: { holo: true, firstEdition: true }, variants_detailed: [{ stamp: ['snowflake'] }] };
  assert.deepEqual(matchVersion(card, { finish: 'Holo', stamp: 'Stamped' }), { finish: 'Unlimited holo', stamp: 'Snowflake' }); assert.equal(matchVersion(card, { finish: 'Reverse holo' }).finish, undefined);
});
test('lists every finish and stamped version of a card', () => {
  const magikarp = { id: 'neo3-66', variants: { holo: true, firstEdition: true }, variants_detailed: [{ type: 'holo' }, { type: 'holo', stamp: ['1st-edition'] }] };
  assert.deepEqual(versionsOf(magikarp).map(item => item.finish), ['Unlimited holo', '1st edition', 'Double holo']);
  const pikachu = { id: 'x-1', variants: { normal: true, reverse: true }, variants_detailed: [{ type: 'normal' }, { type: 'reverse' }, { type: 'normal', stamp: ['snowflake'] }] };
  assert.deepEqual(versionsOf(pikachu), [{ finish: 'Normal', stamp: '' }, { finish: 'Reverse holo', stamp: '' }, { finish: 'Normal', stamp: 'Snowflake' }]);
});
