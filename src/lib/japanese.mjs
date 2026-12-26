import names from './species.mjs';
// Japanese cards are listed by their Japanese name, so English names are matched to those.
const plain = value => value.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('’', "'").toLowerCase();
const SPECIES = names.split('|').map(pair => pair.split('=')).map(([english, japanese]) => ({ english, japanese, key: plain(english) }));
const byLength = key => (a, b) => b[key].length - a[key].length;
const LONGEST = [...SPECIES].sort(byLength('key')), ENGLISH = new Map(SPECIES.map(item => [item.japanese, item.english]));
const PREFIXES = { dark: 'わるい', shining: 'ひかる', radiant: 'かがやく', mega: 'メガ', "team rocket's": 'ロケット団の', "rocket's": 'ロケット団の' };
const PREFIX_NAMES = { わるい: 'Dark', ひかる: 'Shining', かがやく: 'Radiant', メガ: 'Mega', ロケット団の: "Team Rocket's" };
const KNOWN = new RegExp([...SPECIES].sort(byLength('japanese')).map(item => item.japanese).join('|'), 'g');
const PREFIX = new RegExp(`(${Object.keys(PREFIX_NAMES).join('|')})(?=${KNOWN.source})`, 'g');
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

/** What to look up for a typed name: Japanese words, and what must follow the Pokémon's name, such as "ex". */
export function japaneseTerms(name) {
  const typed = plain(name).trim();
  if (JAPANESE.test(name)) return [{ term: name.trim(), after: '' }];
  for (const item of LONGEST) {
    const at = typed.indexOf(item.key), end = at + item.key.length;
    if (at < 0 || /[a-z]/.test(typed[at - 1] || '') || /[a-z]/.test(typed[end] || '')) continue;
    const before = typed.slice(0, at).trim();
    if (before && !Object.hasOwn(PREFIXES, before)) return [];
    return [{ term: (PREFIXES[before] || '') + item.japanese, after: typed.slice(end).replace(/[\s-]/g, '') }];
  }
  // Still typing: "chariz" is on its way to Charizard.
  return typed.length < 3 ? [] : SPECIES.filter(item => item.key.startsWith(typed)).slice(0, 6).map(item => ({ term: item.japanese, after: '' }));
}
/** Whether a Japanese card name really has that Pokémon in it. ミュウ (Mew) is also the start of ミュウツー (Mewtwo). */
export function hasTerm(name, { term, after }) {
  const species = [...term.matchAll(KNOWN)].at(-1)?.[0];
  if (!species) return name.includes(term);
  return [...name.matchAll(KNOWN)].some(match => match[0] === species && name.slice(0, match.index + species.length).endsWith(term) && plain(name.slice(match.index + species.length)).replace(/[\s-]/g, '').startsWith(after));
}
/** "リザードンex" is Charizard ex. A name that is only partly known keeps the Japanese beside it. */
export function englishName(name) {
  let first = '';
  const text = name.replace(PREFIX, match => `${PREFIX_NAMES[match]} `).replace(KNOWN, match => { first ||= ENGLISH.get(match); return `${ENGLISH.get(match)} `; })
    .replace(/&/g, '& ').replace(/([XY])(ex)/gi, '$1 $2').replace(/\s+/g, ' ').trim();
  return !first ? name : JAPANESE.test(text) ? `${first} (${name})` : text;
}
