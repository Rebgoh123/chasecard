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
const FINISH_WORDS = [['Double holo', 'double holo(?:foil)?'], ['Unlimited holo', 'unlimited(?: holo(?:foil)?)?'], ['Reverse holo', 'reverse(?: holo(?:foil)?)?'], ['1st edition', '(?:1st|first) ed(?:ition)?'], ['Holo', 'holo(?:foil)?']];
const STAMP_WORDS = [['', '(?:no|without)(?: a)? stamp'], ['Pokémon Center', 'pok[eé]mon cent(?:er|re)(?: stamp(?:ed)?)?'], ['Prerelease', 'pre-?release(?: stamp(?:ed)?)?'], ['Staff', 'staff(?: stamp(?:ed)?)?'], ['Stamped', '(?:with )?(?:a )?stamp(?:ed)?']];
/** Take finish and stamp words out of a search: "charmander 44 pokemon center" is Charmander 44 with that stamp. */
export function splitWords(query) {
  let rest = query;
  const take = words => {
    let found;
    for (const [value, pattern] of words) {
      const next = rest.replace(new RegExp(`(?<![\\p{L}\\d])${pattern}(?![\\p{L}\\d])`, 'giu'), ' ');
      if (next !== rest) { found ??= value; rest = next; }
    }
    return found;
  };
  const stamp = take(STAMP_WORDS), finish = take(FINISH_WORDS);
  return { rest: rest.replace(/\s+/g, ' ').trim(), finish, stamp };
}
/** Search for a card, understanding a finish or stamp too. A card really called that, such as "Pokémon Center Lady", comes first. */
export async function findCards(query, fetcher = fetch) {
  const { rest, finish, stamp } = splitWords(query);
  if (finish === undefined && stamp === undefined) return { results: await searchCards(query, fetcher) };
  const [exact, results] = await Promise.all([searchCards(query, fetcher), searchCards(rest, fetcher)]);
  if (exact.length) return { results: exact };
  if (!finish && !stamp) return { results, finish, stamp };
  // The search list does not say which versions a card has, so look. A card that cannot be loaded counts as not listed.
  const cards = await Promise.all(results.map(result => versionDetails(result.id, fetcher).catch(() => null)));
  const listed = results.filter((_, index) => cards[index] && hasVersion(cards[index], finish, stamp));
  return { results: listed.length ? listed : results, finish, stamp, listed: listed.length > 0, more: results.length === 24 };
}
/** Whether this finish and stamp are listed for the card. */
function hasVersion(card, finish, stamp) {
  const version = matchVersion(card, { finish, stamp });
  return (!finish || (!!version.finish && finishesOf(card).includes(version.finish))) && (!stamp || (stamp === 'Stamped' ? stampsOf(card).length > 0 : stampsOf(card).includes(stamp)));
}
/** The finish and stamp to fill in for what was searched, using what the database lists for the card. */
export function matchVersion(card, { finish, stamp } = {}) {
  const finishes = finishesOf(card), stamps = stampsOf(card);
  const same = { Holo: 'Unlimited holo', 'Unlimited holo': 'Holo' }[finish];
  return {
    finish: finishes.includes(finish) || finish === 'Double holo' ? finish : finishes.includes(same) ? same : undefined,
    stamp: stamp === 'Stamped' && stamps.length === 1 ? stamps[0] : stamp,
  };
}
/** Searches to try for a saved card, best first. Saved names often carry a grade or a nickname the card database does not know. */
export function lookupQueries(card) {
  const name = card.name.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\b(?:PSA|BGS|CGC|SGC|TAG|ACE|ARS)\s*\d+(?:\.\d)?\b/gi, ' ').replace(/#\s*(?=\d)/g, '').replace(/\s+/g, ' ').trim();
  const typed = splitSearch(name), number = card.number || (typed.number && typed.prefix + typed.number), plain = typed.name || name, first = plain.split(' ')[0];
  return [...new Set([number && `${plain} ${number}`, plain, number && `${first} ${number}`])].filter(query => query && query.length > 1);
}
export const getCard = (id, fetcher = fetch) => get(`${CARDS}/cards/${encodeURIComponent(id)}`, fetcher);
export async function getRates(fetcher = fetch) {
  const list = await get(RATES, fetcher);
  const rates = Object.fromEntries(list.map(item => [item.quote, item.rate]));
  if (!(rates.USD > 0) || !(rates.EUR > 0)) throw new Error('Exchange rates are unavailable right now. Try again later.');
  return rates;
}

const stampName = variant => (variant.stamp || []).filter(stamp => stamp !== '1st-edition').map(stamp => stamp.split('-').map(word => word === 'pokemon' ? 'Pokémon' : word.charAt(0).toUpperCase() + word.slice(1)).join(' ')).join(' & ');
/** Stamps the card database lists for this card, such as "Pokémon Center". The 1st edition stamp is a finish instead. */
export const stampsOf = card => [...new Set((card.variants_detailed || []).map(stampName).filter(Boolean))];
const TYPES = { Normal: 'normal', Holo: 'holo', 'Unlimited holo': 'holo', 'Reverse holo': 'reverse' };
/** A stamped version's own prices. The database can repeat the plain card's price on it, and that is left out. */
function stampedPricing(card, finish, stamp) {
  const variants = card.variants_detailed || [], found = variants.find(variant => stampName(variant) === stamp && variant.type === TYPES[finish]), own = {};
  for (const shop of ['tcgplayer', 'cardmarket']) {
    const id = found?.thirdParty?.[shop];
    if (id && !variants.some(variant => stampName(variant) !== stamp && variant.thirdParty?.[shop] === id)) own[shop] = found.pricing?.[shop];
  }
  return own;
}
// Printings graders recognise that the card database leaves out.
const EXTRA_FINISHES = { 'neo3-66': ['Double holo'] };
export function finishesOf(card) {
  const variants = card.variants || {};
  const list = [variants.normal && 'Normal', variants.holo && (variants.firstEdition ? 'Unlimited holo' : 'Holo'), variants.reverse && 'Reverse holo', variants.firstEdition && '1st edition'].filter(Boolean);
  return [...(list.length ? list : ['Normal']), ...(EXTRA_FINISHES[card.id] || [])];
}
/** Every version of a card to choose from: each finish, then each stamped one the database lists. */
export function versionsOf(card) {
  const holo = card.variants?.firstEdition ? 'Unlimited holo' : 'Holo', list = finishesOf(card).map(finish => ({ finish, stamp: '' }));
  for (const variant of card.variants_detailed || []) {
    const stamp = stampName(variant), finish = variant.stamp?.includes('1st-edition') ? '1st edition' : { normal: 'Normal', holo, reverse: 'Reverse holo' }[variant.type];
    if (stamp && finish && !list.some(item => item.finish === finish && item.stamp === stamp)) list.push({ finish, stamp });
  }
  return list;
}
const known = new Map();
/** Card details for showing versions, asked for once per visit. Prices always come from a fresh `getCard`. */
export function versionDetails(id, fetcher = fetch) {
  if (!known.has(id)) known.set(id, getCard(id, fetcher).catch(error => { known.delete(id); throw error; }));
  return known.get(id);
}
// Neither service prices these on their own, so their value is always typed in.
const UNPRICED = ['Double holo'], NOT_ON_CARDMARKET = ['1st edition'];
const TCGPLAYER = { Normal: ['normal', 'unlimited'], Holo: ['holofoil', 'unlimited-holofoil'], 'Unlimited holo': ['unlimited-holofoil', 'holofoil'], 'Reverse holo': ['reverse-holofoil'], '1st edition': ['1st-edition-holofoil', '1st-edition'] };
/** One ungraded copy, in SGD cents. A different finish or stamp is never used as a stand-in. */
export function marketPrice(card, finish, rates, stamp = '') {
  if (UNPRICED.includes(finish)) return null;
  const pricing = stamp ? stampedPricing(card, finish, stamp) : card.pricing || {};
  for (const key of TCGPLAYER[finish] || []) {
    const price = pricing.tcgplayer?.[key]?.marketPrice;
    if (price > 0) return { cents: Math.round(price / rates.USD * 100), source: 'TCGplayer' };
  }
  const price = finish === 'Reverse holo' ? pricing.cardmarket?.['trend-holo'] : NOT_ON_CARDMARKET.includes(finish) ? 0 : pricing.cardmarket?.trend;
  return price > 0 ? { cents: Math.round(price / rates.EUR * 100), source: 'Cardmarket' } : null;
}
