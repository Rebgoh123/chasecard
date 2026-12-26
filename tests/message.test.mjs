import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCard } from '../src/lib/cards.mjs';
import { cardMessage } from '../src/lib/message.mjs';

const card = values => normalizeCard({ name: 'Pikachu', ...values });
test('the message includes known details and never what was paid', () => {
  const full = card({ grader: 'PSA', grade: '10', set: 'Base', number: '58', finish: 'Holo', quantity: 2, value: 450000, purchase: 180000, notes: 'From a friend' });
  assert.equal(cardMessage(full), 'Hi! Here are the card details:\n\n*Pikachu*\nGrade: PSA 10\nSet: Base #58\nFinish: Holo\nQuantity: 2\nPrice: S$4,500.00');
  assert.equal(cardMessage(card({ purchase: 180000 })), 'Hi! Here are the card details:\n\n*Pikachu*');
  assert.equal(cardMessage(card({ status: 'Pending sale', sold: 50000, fees: 2000 }), '{price}'), 'S$500.00');
});
test('custom messages keep unknown fields, card braces and blank lines', () => {
  assert.equal(cardMessage(card({ name: '{price} & co', value: 100 }), 'Selling {name} ({grade}) today\n\n{set}\n{cost} {toString} {notes}\nThanks'), 'Selling {price} & co today\n\n{cost} {toString} {notes}\nThanks');
});
test('mentions the stamp with the finish', () => {
  assert.equal(cardMessage(card({ finish: 'Holo', stamp: 'Staff' }), '{finish}'), 'Holo, Staff stamp'); assert.equal(cardMessage(card({ stamp: 'Stamped' }), '{finish}'), 'Stamped');
});
