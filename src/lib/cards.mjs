export const STATUSES = ['Holding', 'At grading', 'Pending sale', 'Sold'];
export const GRADERS = ['PSA', 'BGS', 'CGC', 'SGC', 'TAG', 'ACE', 'ARS', 'Other'];
export const FINISHES = ['Normal', 'Holo', 'Unlimited holo', 'Double holo', 'Reverse holo', '1st edition'];
/** Stamps to choose from for any card. The card database adds the ones it knows for a linked card. */
export const STAMPED = 'Stamped', STAMPS = [STAMPED, 'Prerelease', 'Staff', 'Pokémon Center'];
/** English cards have no language saved, so cards from before languages were added count as English. */
export const LANGUAGES = ['Japanese', 'Indonesian', 'Chinese', 'Korean'];
/** The card database has no prices of its own for these, and can repeat the Japanese card's price on them. */
export const UNPRICED_LANGUAGES = ['Indonesian', 'Chinese', 'Korean'];
/** From best to worst. Blank means it was not entered. */
export const CONDITIONS = { NM: 'Near mint', LP: 'Lightly played', MP: 'Moderately played', HP: 'Heavily played', DMG: 'Damaged' };
export const MARKET = 'Market', MANUAL = 'Manual';
const MAX_CENTS = 100_000_000_00;
const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Parse "S$1,800.50" to cents. Blank is null; anything unreadable or negative is NaN. */
export function toCents(value) {
  const raw = String(value ?? '').replace(/^\s*(?:S\$|SGD|\$)\s*/i, '').replace(/,/g, '').trim();
  if (!raw) return null;
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return NaN;
  const cents = Math.round(Number(raw) * 100);
  return cents <= MAX_CENTS ? cents : NaN;
}
export const fromCents = cents => cents === null ? '' : (cents / 100).toFixed(2);
const formatter = new Intl.NumberFormat('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = cents => `${cents < 0 ? '−' : ''}S$${formatter.format(Math.abs(cents) / 100)}`;
export const signedMoney = cents => cents > 0 ? `+${money(cents)}` : money(cents);
export const percent = ratio => `${ratio > 0 ? '+' : ratio < 0 ? '−' : ''}${Math.abs(ratio * 100).toFixed(1)}%`;

export function today(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
/** Accept YYYY-MM-DD, or the day number Google Sheets returns for a date typed by hand. */
export function toDate(value) {
  if (typeof value === 'number' && value > 20000 && value < 100000) return new Date(Math.round((value - 25569) * 86400000)).toISOString().slice(0, 10);
  const raw = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const date = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(raw) ? raw : '';
}

export const isPhoto = image => /^drive:[A-Za-z0-9_-]{10,200}$/.test(image || '');
const cents = value => value === null || (Number.isInteger(value) && value >= 0 && value <= MAX_CENTS) ? value : null;

/** Amounts are integer cents and cover every copy in the entry. Null means "not entered". */
export function normalizeCard(raw) {
  const name = text(raw?.name, 160);
  if (!name) return null;
  const quantity = Number(raw.quantity);
  const cardId = /^[A-Za-z0-9._-]{1,60}$/.test(raw.cardId || '') ? raw.cardId : '';
  return {
    id: String(raw.id || ''), name,
    quantity: Number.isInteger(quantity) && quantity >= 1 && quantity <= 9999 ? quantity : 1,
    purchase: cents(raw.purchase ?? null) ?? 0, grading: cents(raw.grading ?? null) ?? 0, other: cents(raw.other ?? null) ?? 0,
    value: cents(raw.value ?? null), sold: cents(raw.sold ?? null), fees: cents(raw.fees ?? null) ?? 0,
    status: STATUSES.find(status => status.toLowerCase() === text(raw.status, 20).toLowerCase()) || 'Holding',
    notes: text(raw.notes, 1000),
    grader: GRADERS.find(grader => grader.toLowerCase() === text(raw.grader, 20).toLowerCase()) || (text(raw.grader, 20) ? 'Other' : ''),
    grade: text(raw.grade, 20), set: text(raw.set, 120), number: text(raw.number, 30),
    finish: FINISHES.find(finish => finish.toLowerCase() === text(raw.finish, 20).toLowerCase()) || 'Normal',
    stamp: text(String(raw.stamp ?? '').replaceAll('·', ' '), 60),
    language: LANGUAGES.find(language => language.toLowerCase() === text(raw.language, 20).toLowerCase()) || '',
    condition: Object.keys(CONDITIONS).find(key => [key, CONDITIONS[key]].some(name => name.toLowerCase() === text(raw.condition, 20).toLowerCase())) || '',
    boughtOn: toDate(raw.boughtOn), soldOn: toDate(raw.soldOn),
    valueSource: raw.valueSource === MARKET && cardId ? MARKET : MANUAL,
    valuedOn: toDate(raw.valuedOn), cardId,
    // A picture from TCGdex, or the person's own photo in their Drive.
    image: isPhoto(raw.image) || /^https:\/\/assets\.tcgdex\.net\/[A-Za-z0-9/._-]+$/.test(raw.image || '') ? raw.image : '',
  };
}
export function validateCard(card) {
  if (!card) return ['Enter a card or item name.'];
  const errors = [];
  if (isSold(card) && card.sold === null) errors.push('Enter the sold price, or change the status.');
  if (isPending(card) && card.sold === null) errors.push('Enter the agreed price, or change the status.');
  if (card.soldOn && card.boughtOn && card.soldOn < card.boughtOn) errors.push('The sold date is before the bought date.');
  return errors;
}

export const isSold = card => card.status === 'Sold';
/** Sold but not paid for yet. It still counts as held, and is worth what the buyer agreed to pay. */
export const isPending = card => card.status === 'Pending sale';
const afterFees = card => card.sold === null ? null : card.sold - card.fees;
export const holdingValue = card => isPending(card) ? afterFees(card) : card.value;
export const stampLabel = card => !card.stamp || card.stamp === STAMPED ? card.stamp : `${card.stamp} stamp`;
export const isGraded = card => !!card.grader;
export const totalCost = card => card.purchase + card.grading + card.other;
/** Sold: money made after costs and fees. Held: paper gain. Null when the price is unknown. */
export function profit(card) {
  const worth = isSold(card) ? afterFees(card) : holdingValue(card);
  return worth === null ? null : worth - totalCost(card);
}
export function roi(card) {
  const gain = profit(card), cost = totalCost(card);
  return gain === null || !cost ? null : gain / cost;
}
export const gradeLabel = card => [card.grader === 'Other' ? '' : card.grader, card.grade].filter(Boolean).join(' ') || (card.grader ? 'Graded' : '');

/** `refunds` are refunds and cashback received. They lower the current investment but never count as card profit. */
export function summarize(cards, refunds = []) {
  const total = { held: 0, sold: 0, pending: 0, heldCost: 0, value: 0, valuedCost: 0, unvalued: 0, proceeds: 0, realized: 0, soldCost: 0, pendingSales: 0, purchase: 0, grading: 0, other: 0, spent: 0 };
  for (const card of cards) {
    const cost = totalCost(card);
    total.spent += cost;
    if (isSold(card)) {
      total.sold += card.quantity;
      if (card.sold !== null) { total.proceeds += afterFees(card); total.realized += profit(card); total.soldCost += cost; }
      continue;
    }
    total.held += card.quantity; total.heldCost += cost;
    total.purchase += card.purchase; total.grading += card.grading; total.other += card.other;
    if (isPending(card) && card.sold !== null) { total.pending += card.quantity; total.pendingSales += afterFees(card); }
    // A card with no value is left out of the gain, so it never looks like a loss.
    const value = holdingValue(card);
    if (value === null) total.unvalued++;
    else { total.value += value; total.valuedCost += cost; }
  }
  total.unrealized = total.value - total.valuedCost;
  total.refunds = refunds.reduce((sum, refund) => sum + refund.amount, 0);
  total.investment = total.spent - total.proceeds - total.refunds;
  return total;
}
/** A refund or cashback received, in integer cents. */
export function normalizeRefund(raw) {
  const amount = cents(raw?.amount ?? null);
  return amount ? { id: String(raw.id || ''), date: toDate(raw.date), amount, note: text(raw.note, 200) } : null;
}
export const sameRefund = (a, b) => a.date === b.date && a.amount === b.amount && a.note === b.note;
export function snapshot(cards, date = today()) {
  const total = summarize(cards);
  return { date, held: total.held, cost: total.valuedCost, value: total.value, realized: total.realized };
}
export function upsertHistory(history, entry) {
  return [...history.filter(item => item.date !== entry.date), entry].sort((a, b) => a.date.localeCompare(b.date));
}
/** Compare contents, ignoring the ID. Used to notice edits made in the Sheet or on another device. */
export const sameCard = (a, b) => JSON.stringify({ ...normalizeCard(a), id: '' }) === JSON.stringify({ ...normalizeCard(b), id: '' });

const searchable = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function contains(card, words) {
  const all = searchable(`${card.name} ${card.set} ${card.number} ${gradeLabel(card)} ${card.finish} ${stampLabel(card)} ${card.language} ${card.condition} ${card.notes}`);
  return words.every(word => all.includes(word));
}
/** What each filter can match on a card. A graded card matches both "Graded" and its own grade. */
export const FILTERS = {
  language: card => [card.language || 'English'],
  grade: card => isGraded(card) ? ['Graded', gradeLabel(card)] : ['Not graded'],
  condition: card => [card.condition || 'No condition'],
};
// These come first, in this order. Exact grades follow.
const FIRST = ['English', 'Graded', 'Not graded', 'No condition', ...Object.keys(CONDITIONS)];
/** The choices worth offering for a filter: only what these cards have. */
export function filterChoices(cards, key) {
  const place = value => { const at = FIRST.indexOf(value); return at < 0 ? FIRST.length : at; };
  return [...new Set(cards.flatMap(FILTERS[key]))].sort((a, b) => place(a) - place(b) || a.localeCompare(b, 'en', { numeric: true }));
}
export function filterCards(cards, { query = '', status = 'All', sort = 'recent', filters = {} } = {}) {
  const words = searchable(query).split(/\s+/).map(word => word.replace(/^#(?=.)/, '')).filter(Boolean);
  const wanted = Object.entries(filters).filter(([, value]) => value);
  const found = cards.filter(card => (status === 'All' || card.status === status) && wanted.every(([key, value]) => FILTERS[key](card).includes(value)) &&
    (!words.length || contains(card, words)));
  const low = -Infinity;
  const worth = card => (isSold(card) ? card.sold : holdingValue(card)) ?? low;
  if (sort === 'recent') return found.reverse();
  return found.sort({ name: (a, b) => a.name.localeCompare(b.name), value: (a, b) => worth(b) - worth(a) || 0, gain: (a, b) => (profit(b) ?? low) - (profit(a) ?? low) || 0 }[sort]);
}
