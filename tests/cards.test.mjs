import test from 'node:test';
import assert from 'node:assert/strict';
import { filterCards, filterChoices, normalizeCard, profit, roi, snapshot, summarize, toCents, toDate, totalCost, upsertHistory, validateCard } from '../src/lib/cards.mjs';
import { axisStep } from '../src/lib/chart.mjs';

const card = (values = {}) => normalizeCard({ id: crypto.randomUUID(), name: 'Pikachu', ...values });

test('reads amounts the way people type them', () => {
  assert.equal(toCents('S$1,800.50'), 180050); assert.equal(toCents(1800), 180000); assert.equal(toCents('$0.07'), 7); assert.equal(toCents(''), null);
  for (const bad of ['-5', 'abc', '(200)', '1.2.3']) assert.ok(Number.isNaN(toCents(bad)), bad);
});
test('reads typed dates and Google Sheets day numbers', () => {
  assert.equal(toDate('2026-12-26'), '2026-12-26'); assert.equal(toDate(46382), '2026-12-26'); assert.equal(toDate('2026-02-31'), ''); assert.equal(toDate('26/12/2026'), '');
});
test('profit takes off purchase, grading, other costs and selling fees', () => {
  const sold = card({ purchase: 40000, grading: 10000, other: 1500, status: 'Sold', sold: 90000, fees: 4500 });
  assert.equal(totalCost(sold), 51500); assert.equal(profit(sold), 34000); assert.equal(roi(sold).toFixed(4), (34000 / 51500).toFixed(4));
  assert.equal(profit(card({ purchase: 180000, value: 450000 })), 270000);
  assert.equal(profit(card({ purchase: 50000 })), null); assert.equal(roi(card({ value: 500 })), null);
});
test('cards without a value count towards cost but not towards the gain', () => {
  const total = summarize([card({ purchase: 180000, value: 450000 }), card({ purchase: 50000 }), card({ purchase: 1000, status: 'Sold', sold: 500 })]);
  assert.deepEqual([total.heldCost, total.value, total.unrealized, total.unvalued, total.realized, total.held, total.sold], [230000, 450000, 270000, 1, -500, 2, 1]);
});
test('current investment is all costs minus money received', () => {
  const list = [card({ purchase: 180000, value: 450000 }), card({ purchase: 40000, grading: 10000, status: 'Sold', sold: 80000, fees: 5000 }), card({ purchase: 30000, value: 10000, status: 'Pending sale', sold: 50000, fees: 2000 })];
  const total = summarize(list, [{ amount: 1500 }, { amount: 500 }]);
  assert.equal(total.spent, 260000); assert.equal(total.proceeds, 75000); assert.equal(total.refunds, 2000); assert.equal(total.investment, 183000);
  // A pending sale is still held, worth the agreed price, and not yet profit.
  assert.deepEqual([total.held, total.heldCost, total.value, total.sold, total.realized, total.pending, total.pendingSales], [2, 210000, 498000, 1, 25000, 1, 48000]);
});
test('a sold card needs a price and sensible dates', () => {
  assert.equal(validateCard(card({ status: 'Sold' })).length, 1); assert.equal(validateCard(card({ status: 'Pending sale' })).length, 1); assert.equal(validateCard(card({ status: 'Sold', sold: 0 })).length, 0);
  assert.equal(validateCard(card({ status: 'Sold', sold: 5, boughtOn: '2026-02-01', soldOn: '2026-01-01' })).length, 1); assert.equal(validateCard(normalizeCard({ name: ' ' })).length, 1);
});
test('only pictures from the card database are loaded', () => {
  assert.equal(card({ image: 'https://example.com/track.png' }).image, ''); assert.equal(card({ image: 'https://assets.tcgdex.net/en/base/base1/4' }).image, 'https://assets.tcgdex.net/en/base/base1/4');
});
test('history keeps one entry per day', () => {
  const first = snapshot([card({ value: 100 })], '2026-12-25'), again = snapshot([card({ value: 300 })], '2026-12-25');
  assert.deepEqual(upsertHistory(upsertHistory([], first), again).map(entry => entry.value), [300]);
});
test('search and sorting', () => {
  const list = [card({ name: 'Charizard', grader: 'PSA', grade: '10', value: 100 }), card({ name: 'Pikachu', value: null }), card({ name: 'Umbreon', value: 900 })];
  assert.deepEqual(filterCards(list, { query: 'psa 10' }).map(item => item.name), ['Charizard']);
  assert.deepEqual(filterCards(list, { sort: 'value' }).map(item => item.name), ['Umbreon', 'Charizard', 'Pikachu']);
  assert.deepEqual(filterCards(list).map(item => item.name), ['Umbreon', 'Pikachu', 'Charizard']);
});
test('chart axis uses round steps', () => { assert.equal(axisStep(450000), 200000); assert.equal(axisStep(0), 50); });
test('finds saved cards by number, finish and stamp', () => {
  const list = [normalizeCard({ id: '1', name: 'Charmander', number: '044', finish: 'Holo', stamp: 'Pokémon Center' }), normalizeCard({ id: '2', name: 'Magikarp', number: 'XY143', finish: 'Double holo' })];
  for (const [query, name] of [['pokemon center', 'Charmander'], ['stamp', 'Charmander'], ['double holo', 'Magikarp'], ['#xy143', 'Magikarp']]) assert.deepEqual(filterCards(list, { query }).map(item => item.name), [name]);
});

test('filters narrow cards together, and offer only what the cards have', () => {
  const list = [{ name: 'A', language: 'Japanese', grader: 'PSA', grade: '10', set: '151' }, { name: 'B', grader: 'PSA', grade: '9', set: '151', finish: 'Holo' }, { name: 'C', language: 'Japanese', stamp: 'Staff' }].map((card, index) => normalizeCard({ ...card, id: String(index) }));
  const names = filters => filterCards(list, { sort: 'name', filters }).map(card => card.name).join('');
  assert.equal(names({ language: 'Japanese' }), 'AC'); assert.equal(names({ language: 'Japanese', grade: 'PSA 10' }), 'A'); assert.equal(names({ grade: 'Graded' }), 'AB');
  assert.equal(names({ language: 'English', grade: 'PSA 10' }), ''); assert.equal(names({ language: '', grade: 'Not graded' }), 'C');
  assert.deepEqual(filterChoices(list, 'grade'), ['Graded', 'Not graded', 'PSA 9', 'PSA 10']); assert.deepEqual(filterChoices(list, 'language'), ['English', 'Japanese']);
});

test('conditions are read by letters or name, and filtered from best to worst', () => {
  const list = ['dmg', 'Near Mint', '', 'LP', 'mint?'].map((condition, index) => normalizeCard({ name: `Card ${index}`, condition, id: String(index) }));
  assert.deepEqual(list.map(card => card.condition), ['DMG', 'NM', '', 'LP', '']);
  assert.deepEqual(filterChoices(list, 'condition'), ['No condition', 'NM', 'LP', 'DMG']);
  assert.deepEqual(filterCards(list, { filters: { condition: 'LP' } }).map(card => card.name), ['Card 3']); assert.equal(filterCards(list, { query: 'dmg' }).length, 1);
});
