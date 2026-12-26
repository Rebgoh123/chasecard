// TCGdex supplies card details and daily market prices; Frankfurter supplies exchange rates. Neither needs a key.
const CARDS = 'https://api.tcgdex.net/v2/en';
const RATES = 'https://api.frankfurter.dev/v2/rates?base=SGD&quotes=USD,EUR';

async function get(url, fetcher) {
  let response;
  try { response = await fetcher(url, { signal: AbortSignal.timeout(20000), credentials: 'omit', referrerPolicy: 'no-referrer' }); }
  catch { throw new Error('Card prices could not be reached. Check your connection and try again.'); }
  if (!response.ok) throw new Error('The card price service is unavailable right now. Try again later.');
  return response.json();
}

let sets;
/** Set names by ID. This list is slow to load, so searches never wait for it. */
export async function setNames(fetcher = fetch) {
  sets ??= get(`${CARDS}/sets`, fetcher).then(list => new Map(list.map(set => [set.id, set.name])));
  try { return await sets; } catch { sets = undefined; return new Map(); }
}
const PREFIX = 'xy|sm|swsh|svp|sv|bw|hgss|dp|mep|tg|gg|rc';
/** "charizard 199", "charizard 199/165", "magikarp XY143" and "magikarp xy 143" search by name and card number; "XY143" by number alone. */
export function splitSearch(query) {
  const alone = new RegExp(`^#?(${PREFIX})?\\s*0*(\\d+)(?:/\\w+)?$`, 'i').exec(query.trim());
  if (alone) return { name: '', prefix: (alone[1] || '').toLowerCase(), number: alone[2] };
  const match = new RegExp(`^(.+?)\\s+#?((?:${PREFIX})\\s*|[a-z]{1,4})?0*(\\d+)(?:/\\w+)?$`, 'i').exec(query.trim());
  return match ? { name: match[1].trim(), prefix: (match[2] || '').trim().toLowerCase(), number: match[3] } : { name: query.trim(), prefix: '', number: '' };
}
/** Letters may be part of the card number (XY143) or name the set (svp 085). Without letters, any set's number matches. */
function hasNumber(card, prefix, number) {
  const [, letters, digits] = /^([a-z]*)0*(.*)$/i.exec(card.localId);
  if (digits !== number) return false;
  return !prefix || letters.toLowerCase() === prefix || (!letters && card.id.toLowerCase().startsWith(`${prefix}-`));
}
export async function searchCards(query, fetcher = fetch) {
  const { name, prefix, number } = splitSearch(query);
  if (name.length < 2 && !(number && !name)) return [];
  // Without a name, letters may be in the card number (SWSH039) or name the set (svp 085), so look for both.
  const lookups = name ? [{ name }] : [{ localId: number }, ...(prefix ? [{ localId: prefix }] : [])];
  const found = await Promise.all(lookups.map(lookup => get(`${CARDS}/cards?${new URLSearchParams(lookup)}`, fetcher)));
  const list = [...new Map(found.flat().map(card => [card.id, card])).values()];
  return list
    .filter(card => !card.image?.includes('/tcgp/') && (!number || hasNumber(card, prefix, number)))
    // Pocket (digital only) cards without a picture still belong to sets such as A1 or B2a.
    .filter(card => !/^(?:[AB]\d+[ab]?|P-[AB])-/.test(card.id))
    .sort((a, b) => !!b.image - !!a.image)
    .slice(0, 24)
    .map(card => ({ id: card.id, name: card.name, number: card.localId, setId: card.id.slice(0, -card.localId.length - 1), image: card.image || '' }));
}
export const getCard = (id, fetcher = fetch) => get(`${CARDS}/cards/${encodeURIComponent(id)}`, fetcher);
export async function getRates(fetcher = fetch) {
  const list = await get(RATES, fetcher);
  const rates = Object.fromEntries(list.map(item => [item.quote, item.rate]));
  if (!(rates.USD > 0) || !(rates.EUR > 0)) throw new Error('Exchange rates are unavailable right now. Try again later.');
  return rates;
}

export function finishesOf(card) {
  const variants = card.variants || {};
  const list = [variants.normal && 'Normal', variants.holo && 'Holo', variants.reverse && 'Reverse holo', variants.firstEdition && '1st edition'].filter(Boolean);
  return list.length ? list : ['Normal'];
}
const TCGPLAYER = { Normal: ['normal', 'unlimited'], Holo: ['holofoil', 'unlimited-holofoil'], 'Reverse holo': ['reverse-holofoil'], '1st edition': ['1st-edition-holofoil', '1st-edition'] };
/** One ungraded copy, in SGD cents. A different finish is never used as a stand-in. */
export function marketPrice(card, finish, rates) {
  const pricing = card.pricing || {};
  for (const key of TCGPLAYER[finish] || []) {
    const price = pricing.tcgplayer?.[key]?.marketPrice;
    if (price > 0) return { cents: Math.round(price / rates.USD * 100), source: 'TCGplayer' };
  }
  const price = finish === 'Reverse holo' ? pricing.cardmarket?.['trend-holo'] : finish === '1st edition' ? 0 : pricing.cardmarket?.trend;
  return price > 0 ? { cents: Math.round(price / rates.EUR * 100), source: 'Cardmarket' } : null;
}
