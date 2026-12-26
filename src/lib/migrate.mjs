import { gradeLabel, isSold, normalizeCard, normalizeRefund, toCents, totalCost, validateCard } from './cards.mjs';

// Column names are compared without case, spaces, punctuation or anything in brackets.
const plain = value => String(value ?? '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9%]/g, '');
const HEADERS = {
  name: ['carditem', 'card', 'item', 'cardname', 'name'], quantity: ['qty', 'quantity', 'carditem2'],
  purchase: ['purchasecost', 'purchaseprice', 'cost'], grading: ['gradingcost', 'gradingfee', 'gradingfees'], other: ['othercost', 'othercosts'],
  value: ['estcurrentvalue', 'estimatedcurrentvalue', 'currentvalue', 'estimatedvalue', 'estvalue'], sold: ['soldprice', 'saleprice'], fees: ['sellingfees', 'sellingfee'],
  status: ['status'], notes: ['notes', 'note'], grader: ['grader'], grade: ['grade'], set: ['set'], language: ['language'], condition: ['condition', 'cardcondition'], number: ['number', 'cardnumber'], boughtOn: ['boughton', 'datebought'], soldOn: ['soldon', 'datesold'],
};
const AMOUNTS = { purchase: 'purchase cost', grading: 'grading cost', other: 'other costs', value: 'current value', sold: 'sold price', fees: 'selling fees' };
const GRADE = /[([]?\s*\b(PSA|BGS|CGC|SGC|TAG|ACE|ARS)[\s-]*(10|[1-9](?:\.5)?)\b\s*[)\]]?/i;

function findTable(values) {
  for (let index = 0; index < Math.min(values.length, 40); index++) {
    const headings = (values[index] || []).map(plain), columns = {};
    for (const [key, names] of Object.entries(HEADERS)) {
      const column = names.map(name => headings.indexOf(name)).find(found => found >= 0);
      if (column !== undefined) columns[key] = column;
    }
    if ('name' in columns && 'purchase' in columns) return { index, columns, headings: values[index] };
  }
  return null;
}
function readStatus(value, sold) {
  const raw = plain(value);
  if (!raw) return [sold === null ? 'Holding' : 'Sold'];
  if (raw.includes('pending')) return ['Pending sale'];
  if (raw.includes('unsold') || raw.includes('notsold')) return ['Holding'];
  if (raw.includes('sold')) return ['Sold'];
  if (raw.includes('grading')) return ['At grading'];
  return raw.includes('hold') || raw.includes('held') ? ['Holding'] : ['Holding', `Status “${String(value).trim()}” is copied as Holding.`];
}
function readRow(values, { columns, headings }, line) {
  const raw = Object.fromEntries(Object.entries(columns).map(([key, column]) => [key, values[column]]));
  const name = String(raw.name ?? '').trim(), remarks = [], problems = [];
  if (!name || /^(grand\s*|sub\s*-?)?totals?\b/i.test(name)) return null;
  for (const [key, label] of Object.entries(AMOUNTS)) {
    raw[key] = toCents(raw[key]);
    if (Number.isNaN(raw[key])) { raw[key] = null; problems.push(`The ${label} is not a valid amount.`); }
  }
  const quantity = String(raw.quantity ?? '').trim(), notes = [String(raw.notes ?? '').trim()];
  raw.quantity = Number(quantity || 1);
  if (!Number.isInteger(raw.quantity) || raw.quantity < 1 || raw.quantity > 9999) {
    raw.quantity = 1;
    // This column is not a count after all, so keep what it says.
    notes.push(`${String(headings[columns.quantity]).trim()}: ${quantity}`); remarks.push(`“${quantity}” is kept in the notes.`);
  }
  const [status, remark] = readStatus(raw.status, raw.sold);
  if (remark) remarks.push(remark);
  if (!raw.grader) {
    const inName = GRADE.exec(name), found = inName || GRADE.exec(notes[0]);
    if (found) { raw.grader = found[1].toUpperCase(); raw.grade = found[2]; }
    if (inName) raw.name = name.replace(GRADE, ' ').trim() || name;
    if (found && notes[0].replace(GRADE, '').trim() === '') notes[0] = '';
  }
  const card = normalizeCard({ ...raw, id: crypto.randomUUID(), status, notes: notes.filter(Boolean).join(' · ') });
  if (raw.sold !== null && status !== 'Sold' && status !== 'Pending sale') remarks.push(`It has a sold price but its status is ${status}.`);
  problems.push(...validateCard(card));
  return { line, card, remarks, problems };
}

/** Read cards from someone's own Sheet, given each tab's values. Nothing is written to it. */
export function readOldSheet(tabs) {
  const tables = tabs.map(({ title, values }) => {
    const table = findTable(values);
    return table && { title, items: values.slice(table.index + 1).map((row, offset) => readRow(row, table, table.index + offset + 2)).filter(Boolean) };
  }).filter(table => table?.items.length);
  // Several tabs can list the same cards, so use the fullest one instead of adding them together.
  tables.sort((a, b) => b.items.length - a.items.length);
  if (!tables.length) return null;
  return { ...tables[0], others: tables.slice(1).map(table => table.title), refund: findRefund(tabs) };
}
function findRefund(tabs) {
  for (const { values } of tabs) for (const row of values) {
    const at = row.findIndex(cell => /^wnrefunds?(cashback)?$/.test(plain(cell)));
    const amount = at < 0 ? null : row.slice(at + 1).map(toCents).find(value => value > 0);
    if (amount) return normalizeRefund({ id: crypto.randomUUID(), amount, note: 'Total from old Sheet' });
  }
  return null;
}

const same = card => [plain(card.name), gradeLabel(card).toLowerCase(), isSold(card), totalCost(card)].join('|');
/** Mark cards that look like ones already here. Two identical rows only count as copies when two are already here. */
export function markCopies(items, cards) {
  const left = new Map();
  for (const card of cards) left.set(same(card), (left.get(same(card)) || 0) + 1);
  return items.map(item => {
    const count = left.get(same(item.card)) || 0;
    if (count) left.set(same(item.card), count - 1);
    return { ...item, copy: count > 0 };
  });
}
