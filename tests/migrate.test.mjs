import test from 'node:test';
import assert from 'node:assert/strict';
import { markCopies, readOldSheet } from '../src/lib/migrate.mjs';

const HEAD = ['Card / Item', 'Card / Item 2', 'Purchase Cost (S$)', 'Est. Current Value (S$)', 'Sold Price (S$)', 'Status', 'Realized Profit / (Loss) (S$)', 'ROI %', 'Notes'];
const read = (...rows) => readOldSheet([{ title: 'Cards', values: [[], ['My collection'], HEAD, ...rows] }]);

test('reads the old layout, with its title rows, counts and grades', () => {
  const { items } = read(['Pikachu grunt 14 (PSA10)', 1, 1800, 4500, '', 'Holding', '', '', 'PSA10'], ['Van Gogh #85 PSA9', 2, 1215, '', '', 'Holding'], [], ['Mew', '', 100, '', 250, 'SOLD', 150, 1.5, 'includes $80 card'], ['Total', 4, 3115]);
  assert.deepEqual(items.map(({ line, card }) => [line, card.name, card.grader, card.grade, card.quantity, card.purchase, card.value, card.sold, card.status, card.notes]), [
    [4, 'Pikachu grunt 14', 'PSA', '10', 1, 180000, 450000, null, 'Holding', ''],
    [5, 'Van Gogh #85', 'PSA', '9', 2, 121500, null, null, 'Holding', ''],
    [7, 'Mew', '', '', 1, 10000, null, 25000, 'Sold', 'includes $80 card'],
  ]);
  assert.ok(items.every(item => !item.problems.length && !item.remarks.length));
});
test('points out rows it cannot copy or had to interpret', () => {
  const { items } = read(['A', 1, '#REF!', '', '', 'Holding'], ['B', 1, 10, '', '', 'Sold'], ['C', 'Mewtwo', 10, '', '', 'Listed'], ['D', 1, 10, '', 30, 'Holding'], ['E', 1, 10, '', 30, 'Pending']);
  assert.deepEqual(items.map(item => [item.problems.length, item.remarks.length]), [[1, 0], [1, 0], [0, 2], [0, 1], [0, 0]]);
  assert.equal(items[2].card.notes, 'Card / Item 2: Mewtwo'); assert.equal(items[4].card.status, 'Pending sale');
});
test('uses the fullest tab and finds the refund total', () => {
  const found = readOldSheet([{ title: 'Quick view', values: [['iPHONE QUICK VIEW'], ['WN refunds / cashback', '', 25.5]] }, { title: 'Sold', values: [HEAD, ['A', 1, 5]] }, { title: 'All', values: [HEAD, ['A', 1, 5], ['B', 1, 6]] }]);
  assert.equal(found.title, 'All'); assert.deepEqual(found.others, ['Sold']); assert.equal(found.refund.amount, 2550);
  assert.equal(readOldSheet([{ title: 'x', values: [['Date', 'Amount']] }]), null);
});
test('marks cards that are already here, one for one', () => {
  const { items } = read(['Mew (PSA10)', 1, 10], ['Mew PSA 10', 1, 10], ['Mew', 1, 10]);
  assert.deepEqual(markCopies(items, [items[0].card]).map(item => item.copy), [true, false, false]);
});
