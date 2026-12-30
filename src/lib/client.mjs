import { CONDITIONS, MANUAL, MARKET, STAMPS, UNPRICED_LANGUAGES, filterCards, filterChoices, fromCents, gradeLabel, holdingValue, isGraded, isPending, isPhoto, isSold, money, normalizeCard, normalizeRefund, percent, profit, roi, signedMoney, snapshot, stampLabel, summarize, toCents, today, totalCost, upsertHistory, validateCard } from './cards.mjs';
import { cardKey, findCards, finishesOf, getCard, getRates, lookupQueries, marketPrice, matchVersion, setNames, stampsOf, versionDetails, versionsOf } from './prices.mjs';
import { clearSession, loadDevice, loadSession, saveDevice, saveSession } from './storage.mjs';
import { sheetDetails, sheetMenu, showSheetChoices } from 'sheet-connect';
import { CardSheets } from './sheets.mjs';
import { chooseSheet, prepareGoogle, preparePicker } from './google.mjs';
import { DEFAULT_TEMPLATE, cardMessage } from './message.mjs';
import { markCopies, readOldSheet } from './migrate.mjs';
import { capturePhoto, resizePhoto } from './photos.mjs';
import { drawChart } from './chart.mjs';

const $ = id => document.getElementById(id);
const config = JSON.parse($('google-config').textContent);
const PAGE = 50;
let device = loadDevice();
let sheets = null, workbook = null, user = null, tokenClient = null, epoch = 0, busy = false, expiryTimer;
let googleUnavailable = false, googleLoadFailed = false, checking = false;
let shown = PAGE, status = 'Holding';
// What the cards cost and gained starts hidden every time, so the screen can be shown to someone else.
let amounts = false;
// The card open in the form: `base` is the saved version being edited, `linked` holds its TCGdex details, `photo` the person's own picture.
let editing = null, deleting = null, sharing = null;

const remembered = () => !!device.workbookId;
const cards = () => workbook ? workbook.cards : remembered() ? [] : device.cards;
const refunds = () => workbook ? workbook.refunds : remembered() ? [] : device.refunds;
const history = () => workbook ? workbook.history : remembered() ? [] : device.history;
const canEdit = () => !busy && (workbook ? !!sheets : !remembered());
const persist = () => saveDevice(device);

/** Save to the Sheet when connected, otherwise to this browser. Each change is { base, card } or { base, refund }. */
async function commit(changes) {
  if (workbook) {
    if (!sheets) throw Object.assign(new Error('Reconnect Google to save. What you typed is still here.'), { code: 'expired' });
    const run = epoch, next = await sheets.save(workbook.id, changes);
    if (run === epoch) workbook = next;
    return;
  }
  const saved = loadDevice(), next = { ...device, cards: [...saved.cards], refunds: [...saved.refunds] };
  for (const change of changes) {
    const list = 'refund' in change ? next.refunds : next.cards, item = change.card || change.refund;
    const index = change.base ? list.findIndex(entry => entry.id === change.base.id) : -1;
    if (!item) { if (index >= 0) list.splice(index, 1); } else if (index >= 0) list[index] = item; else list.push(item);
  }
  if (changes.some(change => 'card' in change)) next.history = upsertHistory(saved.history, snapshot(next.cards));
  if (!saveDevice(next)) throw new Error('This browser could not save your cards. Its storage may be full or blocked. Connect a Google Sheet instead.');
  device = next;
}
async function working(action, onError = showError) {
  if (busy) return false;
  const run = epoch;
  busy = true; $('google-error').hidden = true; render();
  try { await action(); return true; }
  catch (error) { if (run === epoch || error.code === 'expired') onError(error); return false; }
  finally { if (run === epoch) busy = false; render(); }
}
function showError(error, { focus = true } = {}) {
  handleAccess(error);
  $('google-error').textContent = error.message || 'Something went wrong. Please try again.'; $('google-error').hidden = false;
  if (focus) { $('google-error').focus({ preventScroll: true }); window.scrollTo({ top: 0 }); }
}
// An expired connection keeps the cards on screen, read-only. Lost or unsafe access removes them.
function handleAccess(error) {
  if (!['expired', 'permission', 'privacy'].includes(error.code) || !sheets) return;
  dropConnection();
  if (error.code !== 'expired') { workbook = null; forgetSheet(); }
  $('google-status').textContent = error.code === 'expired' ? '' : 'Sheet access is unavailable. Check its sharing settings, then connect again.';
}
function dialogError(id) {
  return error => {
    handleAccess(error);
    const box = $(id);
    box.querySelector('span').textContent = error.message; box.hidden = false;
    box.querySelector('[data-reconnect]').hidden = error.code !== 'expired';
  };
}
let feedbackTimer;
/** Shown over the bottom of the page, so it is seen from anywhere in the list and never moves it. */
function feedback(message) {
  clearTimeout(feedbackTimer); $('feedback').hidden = !message; $('feedback-text').textContent = message;
  if (message) feedbackTimer = setTimeout(() => feedback(''), 8000);
}
$('feedback-close').addEventListener('click', () => { feedback(''); $('add-card').focus({ preventScroll: true }); });

/* ---------- Pictures ---------- */
// Photos already fetched from Drive, by their `drive:` reference: a local address, or '' while loading or if it failed.
const photos = new Map();
// A small copy of each for the list, so hundreds of cards do not fill the phone's memory.
const smallPhotos = new Map(), SMALL_SIDE = 480;
function forgetPhotos() { for (const kept of [photos, smallPhotos]) { for (const url of kept.values()) if (url) URL.revokeObjectURL(url); kept.clear(); } tiles.clear(); }
function photoUrl(image) {
  if (!photos.has(image) && sheets) {
    photos.set(image, '');
    sheets.photo(image).then(async blob => {
      const small = await resizePhoto(blob, 'image/jpeg', SMALL_SIDE).catch(() => blob);
      if (photos.get(image) !== '') return;
      photos.set(image, URL.createObjectURL(blob)); smallPhotos.set(image, URL.createObjectURL(small)); showLoaded(image);
    }).catch(() => { /* The placeholder stays. */ });
  }
  return photos.get(image) || '';
}
// Only the places showing this photo are updated, so the list is not redrawn for each one.
function showLoaded(image) {
  for (const art of $('card-list').querySelectorAll(`[data-photo="${image}"]`)) showPicture(art.querySelector('img'), image, true);
  if (editing?.photo?.image === image) updateForm();
}
// Photos are full size and never kept on the device, so each is fetched only once its card is about to be seen.
const nearby = new IntersectionObserver(seen => { for (const { target, isIntersecting } of seen) if (isIntersecting) { nearby.unobserve(target); photoUrl(target.dataset.photo); } }, { rootMargin: '300px' });
function showPicture(element, image, inList = false) {
  const own = isPhoto(image), url = own ? (inList ? smallPhotos.get(image) || photos.get(image) : photoUrl(image)) : image && `${image}/low.webp`;
  element.hidden = !url; element.onerror = () => { element.hidden = true; };
  if (!url) { element.removeAttribute('src'); return; }
  // An own photo is already downloaded by now, so there is nothing left to put off.
  if (own) element.loading = 'eager';
  if (element.getAttribute('src') !== url) element.src = url;
}

/* ---------- Collection ---------- */
const tone = (element, amount) => { element.dataset.tone = !amount ? '' : amount > 0 ? 'up' : 'down'; };
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const entries = count => `${count} ${count === 1 ? 'entry' : 'entries'}`;

function renderStats(total) {
  const ratio = total.valuedCost ? ` (${percent(total.unrealized / total.valuedCost)})` : '';
  $('stat-value').textContent = amounts ? money(total.value) : HIDDEN;
  $('stat-gain').textContent = `${signedMoney(total.unrealized)}${ratio}`; $('stat-gain').hidden = !amounts || !total.valuedCost; tone($('stat-gain'), total.unrealized);
  $('stat-cost').textContent = amounts ? money(total.heldCost) : HIDDEN;
}
// A steady colour for cards without a picture, so each keeps its own look.
const tint = name => [...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 997, 7) % 6;
/** Number, finish and stamp, each in its own colour, then a flag for a card that is not in English. */
const chips = (card, plain = false) => [['number', card.number && `#${card.number}`], ['finish', card.finish === 'Normal' && !plain ? '' : card.finish], ['stamp', stampLabel(card)], ['language', card.language]].filter(([, label]) => label).map(([kind, label]) => {
  const chip = document.createElement('span'); chip.dataset.kind = kind;
  // Drawn, because Windows shows flag emoji as letters.
  if (kind === 'language') { chip.className = 'cc-flag'; chip.dataset.language = chip.title = label; chip.setAttribute('role', 'img'); chip.setAttribute('aria-label', label); }
  else { chip.className = 'cc-chip'; chip.textContent = label; }
  return chip;
});
const HIDDEN = '••••••';
const chipText = chip => chip.textContent || chip.title;
function cardTile(card) {
  const item = $('card-row').content.firstElementChild.cloneNode(true), sold = isSold(card), pending = isPending(card), gain = profit(card), rate = roi(card);
  const find = selector => item.querySelector(selector), art = find('.cc-art'), image = find('img'), grade = find('.cc-grade'), tag = find('.cc-status-tag');
  art.dataset.tint = tint(card.name);
  if (isPhoto(card.image)) art.dataset.photo = card.image; else showPicture(image, card.image, true);
  // Built again next time, so a picture that did not load gets another try.
  image.addEventListener('error', () => tiles.delete(card.id));
  grade.textContent = gradeLabel(card); grade.hidden = !isGraded(card); grade.dataset.grade = Number(card.grade) === 10 ? 'top' : '';
  tag.textContent = card.status; tag.hidden = card.status === 'Holding'; tag.dataset.status = card.status;
  find('.cc-card-name').textContent = card.name;
  find('.cc-card-set').textContent = [card.set, card.quantity > 1 ? `×${card.quantity}` : ''].filter(Boolean).join(' · ');
  find('.cc-tags').replaceChildren(...chips(card));
  const amount = sold ? card.sold : holdingValue(card), value = find('[data-part=value]'), change = find('[data-part=gain]');
  value.textContent = amount === null ? 'No value yet' : money(amount); value.classList.toggle('cc-unknown', amount === null);
  change.textContent = gain === null ? '' : rate === null ? signedMoney(gain) : percent(rate); change.title = gain === null ? '' : signedMoney(gain); tone(change, gain);
  find('[data-part=cost]').textContent = `Cost ${money(totalCost(card))}`;
  const condition = find('.cc-condition'); condition.textContent = condition.dataset.condition = card.condition; condition.title = CONDITIONS[card.condition] || ''; condition.hidden = !card.condition;
  item.title = card.notes;
  // A linked card without a picture has none in the database either, so there is nothing to find.
  find('.cc-find-picture').hidden = !!card.image || !!card.cardId;
  for (const button of item.querySelectorAll('button')) {
    button.dataset.id = card.id;
    const label = { edit: 'Edit', find: 'Find picture', sell: 'Mark sold', share: 'Share' }[button.dataset.action];
    button.setAttribute('aria-label', button.dataset.action === 'edit' ? `Edit ${card.name}${isGraded(card) ? `, ${gradeLabel(card)}` : ''}, ${card.status}` : `${label}: ${card.name}`);
    if (button.dataset.action !== 'edit') button.title = label;
    if (button.dataset.action === 'sell' && sold) button.style.visibility = 'hidden';
  }
  return item;
}
$('show-amounts').addEventListener('click', event => {
  amounts = !amounts; render();
  event.currentTarget.setAttribute('aria-pressed', String(amounts)); event.currentTarget.title = amounts ? 'Hide amounts' : 'Show amounts';
});
$('filter-sort').addEventListener('change', event => { $('sort-text').textContent = event.target.selectedOptions[0].text; });
const filterBoxes = [...document.querySelectorAll('[data-filter]')];
const activeFilters = () => Object.fromEntries(filterBoxes.map(box => [box.dataset.filter, box.value]));
/** Offers only what the cards under this status have. A filter with nothing to choose between is hidden. */
function renderFilters(all) {
  const listed = all.filter(card => status === 'All' || card.status === status);
  for (const box of filterBoxes) {
    const chosen = box.value, choices = filterChoices(listed, box.dataset.filter);
    if (chosen && !choices.includes(chosen)) choices.push(chosen);
    if ([...box.options].slice(1).map(option => option.value).join('\n') !== choices.join('\n')) { box.replaceChildren(new Option('All', ''), ...choices.map(choice => new Option(choice))); box.value = chosen; }
    const pill = box.parentElement;
    pill.hidden = choices.length < 2 && !chosen; pill.toggleAttribute('data-active', !!chosen); pill.querySelector('span').textContent = chosen || box.dataset.label;
  }
  const count = filterBoxes.filter(box => box.value).length, button = $('show-filters');
  button.querySelector('span').textContent = count ? `Filters (${count})` : 'Filters';
  button.toggleAttribute('data-active', count > 0); $('clear-filters').hidden = !count;
  button.hidden = filterBoxes.every(box => box.parentElement.hidden);
  $('more-filters').hidden = button.hidden || button.getAttribute('aria-expanded') !== 'true';
}
// Tiles stay in place until their card changes, so its picture is not loaded and drawn again on every tap.
const tiles = new Map();
function tileFor(card) {
  const contents = JSON.stringify(card);
  if (tiles.get(card.id)?.contents !== contents) tiles.set(card.id, { contents, item: cardTile(card) });
  const { item } = tiles.get(card.id), art = item.querySelector('[data-photo]');
  for (const part of item.querySelectorAll('[data-part=gain],[data-part=cost]')) part.hidden = !amounts;
  if (art) { showPicture(art.querySelector('img'), card.image, true); if (!photos.get(card.image)) nearby.observe(art); }
  return item;
}
function renderTiles(all, found) {
  const list = $('card-list'), items = found.map(tileFor), wanted = new Set(items), known = new Set(all.map(card => card.id));
  for (const id of tiles.keys()) if (!known.has(id)) tiles.delete(id);
  for (const item of [...list.children]) if (!wanted.has(item)) item.remove();
  items.forEach((item, index) => { if (list.children[index] !== item) list.insertBefore(item, list.children[index] || null); });
}
function renderCards() {
  const all = cards();
  renderFilters(all);
  const found = filterCards(all, { query: $('filter-query').value, status, sort: $('filter-sort').value, filters: activeFilters() });
  const total = summarize(all, refunds());
  renderStats(total); if (!$('reports-panel').hidden) renderReports(total);
  $('card-count').textContent = total.held; $('card-count').hidden = !total.held; $('card-count').title = `${plural(total.held, 'card')} held`;
  nearby.disconnect();
  renderTiles(all, found.slice(0, shown));
  $('list-tools').hidden = !all.length; for (const part of document.querySelectorAll('#hero-figures p, #show-amounts')) part.hidden = !all.length;
  $('list-summary').textContent = entries(found.length);
  $('load-more').hidden = found.length <= shown; $('load-more').querySelector('span').textContent = `Showing ${Math.min(shown, found.length)} of ${found.length}`;
  $('update-prices').hidden = !all.some(refreshable);
  const locked = !workbook && remembered();
  $('empty').hidden = !!found.length;
  $('empty-title').textContent = all.length ? 'No cards match' : locked ? 'Reconnect to see your cards' : 'Add your first card';
  $('empty-text').textContent = all.length ? 'Try a different search, status or filter.' : locked ? `Your cards are safe in ${device.workbookName || 'your Google Sheet'}.` : 'Search for a card, or type in the details yourself.';
}
for (const [id, event] of [['filter-query', 'input'], ['filter-sort', 'change']]) $(id).addEventListener(event, () => { shown = PAGE; render(); });
for (const box of filterBoxes) box.addEventListener('change', () => { shown = PAGE; render(); });
$('show-filters').addEventListener('click', event => { const button = event.currentTarget; button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true')); render(); });
$('clear-filters').addEventListener('click', () => { for (const box of filterBoxes) box.value = ''; shown = PAGE; render(); $('show-filters').focus(); });
document.querySelectorAll('[data-status]').forEach(button => button.addEventListener('click', () => {
  status = button.dataset.status; shown = PAGE;
  document.querySelectorAll('.cc-status-filters button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  render();
}));
$('load-more').querySelector('button').addEventListener('click', () => { shown += PAGE; render(); });
$('card-list').addEventListener('click', event => {
  const button = event.target.closest('button'), card = button && cards().find(item => item.id === button.dataset.id);
  if (card && button.dataset.action === 'share') { openShare(card); return; }
  if (!card || !canEdit()) return;
  openForm(card, button.dataset.action === 'sell');
  if (button.dataset.action === 'find') void findPicture(card);
});

/* ---------- Reports ---------- */
function tableRows(target, rows) {
  target.replaceChildren(...rows.map(([label, value, amount, note]) => {
    const row = document.createElement('tr'), head = document.createElement('th'), cell = document.createElement('td');
    head.scope = 'row'; head.textContent = label; if (note) head.append(Object.assign(document.createElement('small'), { textContent: note })); cell.textContent = value; if (amount !== undefined) tone(cell, amount);
    row.append(head, cell); return row;
  }));
}
function renderReports(total) {
  const locked = !workbook && remembered();
  $('summary-locked').hidden = !locked; $('summary-content').hidden = locked;
  for (const [id, amount] of [['investment', total.investment], ['value', total.value]]) $(`sum-${id}`).textContent = money(amount);
  for (const [id, amount] of [['gain', total.unrealized], ['realized', total.realized]]) { $(`sum-${id}`).textContent = signedMoney(amount); tone($(`sum-${id}`), amount); }
  $('sum-value-note').textContent = total.unvalued ? `${entries(total.unvalued)} without a value` : 'All held cards';
  $('sum-gain-note').textContent = [total.unvalued ? 'Valued cards only' : 'If sold today', total.valuedCost ? percent(total.unrealized / total.valuedCost) : ''].filter(Boolean).join(' · ');
  $('sum-realized-note').textContent = total.sold ? `${plural(total.sold, 'card')} sold` : 'Nothing sold yet';
  tableRows($('summary-held'), [['Cards currently held', String(total.held)], ['Holding cost', money(total.heldCost)],
    ['Pending sales', money(total.pendingSales), undefined, total.pending ? `${plural(total.pending, 'card')} awaiting payment` : '']]);
  tableRows($('summary-sold'), [['Cards sold', String(total.sold)], ['Sales proceeds', money(total.proceeds)], ['Realized ROI', total.soldCost ? percent(total.realized / total.soldCost) : '—', total.realized]]);
  tableRows($('cost-rows'), [['Purchase', money(total.purchase)], ['Grading', money(total.grading)], ['Other costs', money(total.other)]]);
  $('refund-total').textContent = money(total.refunds); $('cost-total').textContent = money(total.heldCost);
  renderRefunds();
  const records = history();
  $('chart-empty').hidden = records.length > 1; $('chart').hidden = $('chart-legend').hidden = records.length < 2; $('history-details').hidden = !records.length;
  renderHistory();
  if (records.length > 1) drawChart($('chart'), records);
}
// One row a day adds up, so the table is only built while it is open.
function renderHistory() {
  $('history-rows').replaceChildren(...($('history-details').open ? [...history()].reverse() : []).map(entry => {
    const row = document.createElement('tr');
    row.append(...[entry.date, entry.held, money(entry.cost), money(entry.value), signedMoney(entry.value - entry.cost)].map(value => Object.assign(document.createElement('td'), { textContent: value })));
    return row;
  }));
}
$('history-details').addEventListener('toggle', renderHistory);
function renderRefunds() {
  const list = [...refunds()].sort((a, b) => b.date.localeCompare(a.date));
  $('refund-list').replaceChildren(...list.map(refund => {
    const item = $('refund-row').content.firstElementChild.cloneNode(true), button = item.querySelector('button');
    item.querySelector('strong').textContent = money(refund.amount); item.querySelector('small').textContent = [refund.date, refund.note].filter(Boolean).join(' · ');
    button.setAttribute('aria-label', `Delete refund of ${money(refund.amount)}`); button.title = 'Delete';
    button.addEventListener('click', () => { if (canEdit()) openDelete(refund, true); });
    return item;
  }));
}
$('refund-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!canEdit()) return;
  $('refund-error').hidden = true;
  const refund = normalizeRefund({ id: crypto.randomUUID(), amount: toCents($('r-amount').value), date: $('r-date').value, note: $('r-note').value });
  if (!refund) { dialogError('refund-error')(new Error('Enter an amount such as 12.50.')); return; }
  if (await working(() => commit([{ base: null, refund }]), dialogError('refund-error'))) { $('r-amount').value = $('r-note').value = ''; $('r-amount').focus(); }
});
const tabs = [$('collection-tab'), $('reports-tab')];
function showTab(tab) {
  for (const item of tabs) { item.setAttribute('aria-selected', String(item === tab)); item.tabIndex = item === tab ? 0 : -1; $(item.getAttribute('aria-controls')).hidden = item !== tab; }
  render();
}
for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => showTab(tab));
  tab.addEventListener('keydown', event => { if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { const next = tabs[1 - index]; showTab(next); next.focus(); } });
}
new ResizeObserver(() => { if (history().length > 1 && !$('reports-panel').hidden) drawChart($('chart'), history()); }).observe($('chart'));

/* ---------- Add and edit ---------- */
const AMOUNTS = ['purchase', 'grading', 'other', 'value', 'sold', 'fees'];
const TEXTS = ['name', 'quantity', 'set', 'number', 'finish', 'stamp', 'language', 'condition', 'status', 'grader', 'grade', 'boughtOn', 'soldOn', 'notes'];
const LABELS = { purchase: 'Purchase', grading: 'Grading', other: 'Other costs', value: 'Est. current value', sold: 'Sold price', fees: 'Selling fees' };

function showStamps(chosen, details) {
  $('f-stamp').replaceChildren(new Option('No stamp', ''), ...[...new Set([...(details ? stampsOf(details) : []), ...STAMPS, chosen])].filter(Boolean).map(stamp => new Option(stamp)));
  $('f-stamp').value = chosen;
}
function openForm(card = null, selling = false) {
  const source = card || normalizeCard({ name: 'new', boughtOn: today() });
  editing = { base: card, id: /^[a-f0-9-]{36}$/i.test(card?.id || '') ? card.id : crypto.randomUUID(), linked: { cardId: source.cardId, image: isPhoto(source.image) ? '' : source.image }, photo: isPhoto(source.image) ? { image: source.image } : null, photoNote: '', source: source.valueSource, valuedOn: source.valuedOn, valueText: '', details: null, token: 0, selling };
  showStamps(source.stamp);
  for (const key of TEXTS) $(`f-${key}`).value = source[key];
  for (const key of AMOUNTS) $(`f-${key}`).value = ['value', 'sold'].includes(key) || source[key] ? fromCents(source[key]) : '';
  if (!card) $('f-name').value = '';
  if (selling) { $('f-status').value = 'Sold'; $('f-soldOn').value ||= today(); }
  editing.valueText = $('f-value').value;
  $('card-heading').textContent = selling ? 'Mark as sold' : card ? 'Edit card' : 'Add card';
  $('card-search').value = ''; $('search-results').replaceChildren(); $('form-error').hidden = true; 
  // Marking a card sold only asks about the sale. Everything else is kept as it is.
  for (const id of ['lookup', 'photo-field', 'main-fields', 'cost-fields']) $(id).hidden = selling;
  $('selling-card').hidden = !selling; $('delete-card').hidden = !card || selling;
  if (selling) { const [name, detail] = $('selling-card').children; name.textContent = card.name; detail.textContent = [gradeLabel(card), card.quantity > 1 ? `All ${card.quantity} copies` : '', `Cost ${money(totalCost(card))}`].filter(Boolean).join(' · '); }
  $('search-status').textContent = SEARCH_HELP;
  updateForm(); place = window.scrollY; $('card-dialog').showModal(); if (!selling) void setNames();
  $(selling ? 'f-sold' : card ? 'f-name' : 'card-search').focus();
  // The database may know this card's own stamps. Without them the usual list still works.
  const session = editing;
  if (source.cardId && !selling) getCard({ id: source.cardId, language: source.language }).then(details => { if (session === editing && session.linked.cardId === details.id) { session.details = details; showStamps($('f-stamp').value, details); } }, () => {});
}
// Saving redraws the list and a phone keyboard can move the page behind the form, so go back to where the card was opened.
let place = 0;
$('card-dialog').addEventListener('close', () => {
  const back = () => window.scrollTo({ top: place, behavior: 'instant' });
  back(); requestAnimationFrame(back);
});
function readForm() {
  const raw = Object.fromEntries(TEXTS.map(key => [key, $(`f-${key}`).value])), errors = [];
  for (const key of AMOUNTS) {
    raw[key] = toCents($(`f-${key}`).value);
    if (Number.isNaN(raw[key])) { errors.push(`${LABELS[key]} must be an amount such as 12.50.`); raw[key] = null; }
  }
  if (!/^[1-9]\d{0,3}$/.test(raw.quantity)) errors.push('Quantity must be a whole number from 1 to 9999.');
  if (raw.status === 'Pending sale') raw.soldOn = '';
  else if (raw.status !== 'Sold') { raw.sold = null; raw.fees = null; raw.soldOn = ''; }
  if (!raw.grader) raw.grade = '';
  // A value typed over a market price, or on a graded card, is the person's own estimate.
  const changed = $('f-value').value !== editing.valueText;
  const source = changed || raw.grader || !editing.linked.cardId ? MANUAL : editing.source;
  const valuedOn = raw.value === null ? '' : changed ? today() : editing.valuedOn || today();
  const card = normalizeCard({ ...raw, ...editing.linked, ...(editing.photo ? { image: editing.photo.image } : {}), id: editing.id, valueSource: source, valuedOn });
  return { card, errors: [...errors, ...validateCard(card)] };
}
const noPriceFor = language => `There is no market price for ${language} cards. Type in what yours is worth.`;
function updateForm() {
  if (!editing) return;
  const { card } = readForm(), preview = card || normalizeCard({ ...Object.fromEntries(AMOUNTS.map(key => [key, toCents($(`f-${key}`).value) || null])), name: 'new', status: $('f-status').value });
  const pending = $('f-status').value === 'Pending sale', sold = pending || $('f-status').value === 'Sold', graded = !!$('f-grader').value, linked = !!editing.linked.cardId;
  $('grade-field').hidden = !graded; $('sold-fields').hidden = !sold; $('value-fields').hidden = sold;
  $('sold-label').textContent = pending ? 'Agreed price' : 'Sold price'; $('profit-label').textContent = pending ? 'Expected profit' : 'Profit';
  $('pending-help').hidden = !pending; $('f-soldOn').parentElement.hidden = pending;
  $('quantity-help').hidden = !(Number($('f-quantity').value) > 1);
  $('quantity-help').textContent = editing.selling ? 'Enter the total for all copies. To sell only some, close this, click the card and reduce its quantity and costs, then add the sold copies as their own entry.' : 'Enter totals for all copies. To sell only some, reduce the quantity and costs here, then add the sold copies as their own entry.';
  $('form-total').textContent = money(totalCost(preview));
  const gain = profit(preview), rate = roi(preview);
  $('form-profit').textContent = !sold || gain === null ? '—' : `${signedMoney(gain)}${rate === null ? '' : ` (${percent(rate)})`}`;
  const language = $('f-language').value, priced = !UNPRICED_LANGUAGES.includes(language);
  $('use-market').hidden = !linked || graded || !priced;
  $('value-help').textContent = graded ? 'Market prices are for ungraded cards, so enter your own estimate for this grade.'
    : !priced ? noPriceFor(language) : editing.priceNote || (linked ? 'Use the market price to keep this updated, or type your own estimate.' : 'Type your own estimate, or find the card above to use its market price.');
  $('linked-card').hidden = !linked || editing.selling;
  const picture = $('photo-image');
  if (editing.photo?.url) { picture.removeAttribute('srcset'); picture.src = editing.photo.url; picture.hidden = false; }
  else showPicture(picture, editing.photo?.image || editing.linked.image);
  $('photo-open').disabled = picture.hidden;
  $('take-photo').disabled = $('choose-photo').disabled = busy || !workbook; $('remove-photo').hidden = !editing.photo; $('remove-photo').disabled = busy;
  $('photo-help').textContent = editing.photoNote || (workbook ? 'Kept privately in your Google Drive.' : 'Connect your Google Sheet to add your own photo.');
  $('linked-text').textContent = 'Linked to the card database';
  for (const button of document.querySelectorAll('dialog button[type=submit], #confirm-delete, #delete-card')) button.disabled = busy;
  $('save-card').textContent = busy ? 'Saving…' : 'Save card';
}
$('card-form').addEventListener('input', event => {
  if (event.target.id === 'f-value') editing.priceNote = '';
  updateForm();
});
for (const id of ['f-finish', 'f-stamp', 'f-quantity']) $(id).addEventListener('change', () => { if (editing.source === MARKET && $('f-value').value === editing.valueText) void applyMarket(); });

const SEARCH_HELP = 'Fills in the picture, set and number. Covers English, Japanese and Indonesian cards.', SEARCH_DELAY = 400;
let searchTimer;
/** Looks a saved card up by what is already known, showing the first search that finds anything. */
async function findPicture(card) {
  const session = editing, box = $('card-search');
  box.focus();
  const queries = lookupQueries(card);
  for (const query of queries) {
    box.value = query;
    await runSearch();
    if (session !== editing || box.value !== query || $('search-results').childElementCount) return;
  }
  box.value = queries[0] || '';
  $('search-status').textContent = 'No matches for this name. Try the Pokémon name and number printed on the card, or add your own photo.';
}
async function runSearch() {
  clearTimeout(searchTimer);
  if (!editing) return;
  const query = $('card-search').value, session = editing, token = ++session.token;
  if (query.trim().length < 2) { $('search-status').textContent = SEARCH_HELP; $('search-results').replaceChildren(); return; }
  // Earlier results stay until the new ones arrive, so the list does not flicker while typing.
  $('search-status').textContent = 'Searching…';
  try {
    const wanted = await findCards(query), { results } = wanted;
    if (session !== editing || token !== session.token) return;
    const version = [wanted.finish?.toLowerCase(), wanted.stamp && (wanted.stamp === 'Stamped' ? 'stamped' : stampLabel(wanted))].filter(Boolean).join(', ');
    const found = new Map(), message = results.length ? version ? `${wanted.listed ? `Showing cards listed as ${version}${wanted.more ? ', from the first 150 matches. Add the card number to narrow it down' : ''}.` : `The database lists none of these as ${version}, so check your card.`}` : `${plural(results.length, 'card')} found. Choose your exact version to fill in the details.` : 'No matches. Check the spelling, or type the card in below.';
    // The first few arrive with their versions, so nothing moves under a tap. The rest open out as they are scrolled to.
    await Promise.race([Promise.all(results.slice(0, FIRST).map(result => versionDetails(result).then(card => found.set(result, card), () => {}))), new Promise(done => setTimeout(done, 3000))]);
    if (session !== editing || token !== session.token) return;
    $('search-status').textContent = message;
    inView.disconnect();
    const draw = result => {
      const card = found.get(result);
      if (card) return versionItems(result, card, wanted);
      const item = resultItem(result, wanted);
      showing.set(item, async () => { try { item.replaceWith(...versionItems(result, await versionDetails(result), wanted)); } catch { /* The card can still be chosen. */ } });
      inView.observe(item); return item;
    };
    // Every match is listed. A long list grows as it is scrolled, so it never slows the page down.
    const grow = from => {
      const end = document.createElement('li'); end.className = 'cc-results-end';
      $('search-results').append(...results.slice(from, from + PAGE).flatMap(draw));
      if (results.length <= from + PAGE) return;
      showing.set(end, () => { end.remove(); grow(from + PAGE); }); $('search-results').append(end); inView.observe(end);
    };
    $('search-results').replaceChildren(); $('search-results').scrollTop = 0; grow(0);
  } catch (error) { if (session === editing && token === session.token) { $('search-status').textContent = error.message; $('search-results').replaceChildren(); } }
}
/** One search result: a card, or one version of it. */
function resultItem(result, version, exact = false) {
  const item = document.createElement('li'), button = document.createElement('button'), zoom = document.createElement('button'), image = document.createElement('img'), name = document.createElement('strong'), detail = document.createElement('small'), marks = document.createElement('span');
  const labels = chips({ number: result.number, finish: exact ? version.finish : 'Normal', stamp: exact ? version.stamp : '', language: result.language }, exact);
  const label = [result.name, ...labels.map(chipText)].join(' ');
  button.type = zoom.type = 'button'; button.className = 'cc-result-pick'; zoom.className = 'cc-result-picture'; zoom.setAttribute('aria-label', `Show a bigger picture of ${label}`);
  image.alt = ''; image.width = 64; image.height = 89; image.loading = 'lazy'; image.referrerPolicy = 'no-referrer';
  if (result.image) image.src = `${result.image}/low.webp`; else zoom.hidden = true;
  zoom.append(image); zoom.addEventListener('click', () => showLarge(result.name, [detail.textContent, ...labels.map(chipText)].filter(Boolean).join(' · '), image.src, `${result.image}/high.webp`, () => pick(result, version)));
  name.textContent = result.name; marks.className = 'cc-tags'; marks.append(...labels);
  // Japanese set names are hard to look up, so the code printed on the card is shown too.
  void setNames(result.language).then(names => { if (names.has(result.setId)) detail.textContent = [names.get(result.setId), result.language === 'Japanese' ? result.setId : ''].filter(Boolean).join(' · '); });
  button.append(name, detail, marks); button.addEventListener('click', () => pick(result, version)); item.append(zoom, button); return item;
}
/** Each version as its own result. A search for one finish or stamp shows only the versions that match it. */
function versionItems(result, card, wanted) {
  const all = versionsOf(card), match = wanted.listed && matchVersion(card, wanted);
  const some = match ? all.filter(version => (!wanted.finish || version.finish === match.finish) && (!wanted.stamp || (wanted.stamp === 'Stamped' ? version.stamp : version.stamp === match.stamp))) : [];
  return (some.length ? some : all).map(version => resultItem(result, version, true));
}
// Versions need a request per card, so later results ask only once they are about to be seen.
const FIRST = 6, showing = new WeakMap(), inView = new IntersectionObserver(seen => { for (const { target, isIntersecting } of seen) if (isIntersecting) { inView.unobserve(target); void showing.get(target)?.(); } }, { root: $('search-results'), rootMargin: '250px' });
/** A card's picture, big enough to tell versions apart. The small one shows until the large one arrives. */
function showLarge(name, detail, small, large, choose = null) {
  const image = $('picture-large'); image.src = small;
  if (large) { const next = new Image(); next.referrerPolicy = 'no-referrer'; next.onload = () => { if (image.src === small) image.src = large; }; next.src = large; }
  $('picture-name').textContent = name; $('picture-detail').textContent = detail;
  $('picture-choose').hidden = !choose; $('picture-choose').onclick = () => { $('picture-dialog').close(); choose(); };
  $('picture-dialog').showModal();
}
$('photo-open').addEventListener('click', () => {
  const image = $('photo-image'); if (image.hidden || !editing) return;
  const own = editing.photo || !editing.linked.image;
  showLarge($('f-name').value || 'Card picture', [$('f-set').value, $('f-number').value && `#${$('f-number').value}`].filter(Boolean).join(' · '), own ? image.src : `${editing.linked.image}/low.webp`, own ? '' : `${editing.linked.image}/high.webp`);
});
$('picture-dialog').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
async function pick(result, wanted) {
  clearTimeout(searchTimer);
  const session = editing, token = ++session.token;
  $('search-status').textContent = 'Loading card…';
  try {
    const details = await getCard(result);
    if (session !== editing || token !== session.token) return;
    session.details = details; session.linked = { cardId: details.id, image: details.image || '' };
    // Keep the name already chosen for a saved card.
    if (!session.base) $('f-name').value = result.name;
    $('f-language').value = result.language;
    $('f-set').value = details.set?.name || ''; $('f-number').value = details.localId;
    const version = matchVersion(details, wanted);
    showStamps(version.stamp ?? $('f-stamp').value, details);
    const finishes = finishesOf(details); const finish = $('f-finish').value;
    // A finish saved earlier, or one the database does not list, is the person's own choice.
    if (version.finish) $('f-finish').value = version.finish;
    else if (!finishes.includes(finish) && finish !== 'Double holo' && !(session.base && finish !== 'Normal')) $('f-finish').value = finishes[0];
    $('search-results').replaceChildren(); $('search-status').textContent = `Filled in ${result.name} from ${details.set?.name || 'the card database'}.${details.image ? '' : ' It has no picture there, so add your own photo.'}${wanted.finish && !version.finish ? ` The database lists no ${wanted.finish.toLowerCase()} version, so check the finish.` : ''}`;
    updateForm();
    if (!$('f-grader').value && !$('value-fields').hidden && (!$('f-value').value || session.source === MARKET)) await applyMarket();
    $('f-purchase').focus();
  } catch (error) { if (session === editing && token === session.token) $('search-status').textContent = error.message; }
}
async function applyMarket() {
  const session = editing, finish = $('f-finish').value, stamp = $('f-stamp').value, quantity = Number($('f-quantity').value) || 1;
  if (!session.linked.cardId || $('f-grader').value) return;
  $('use-market').disabled = true; session.priceNote = 'Getting the market price…'; updateForm();
  try {
    if (session.details?.id !== session.linked.cardId) session.details = await getCard({ id: session.linked.cardId, language: $('f-language').value });
    const price = marketPrice(session.details, finish, await getRates(), stamp);
    // A finish, stamp or quantity changed meanwhile has its own lookup.
    if (session !== editing || finish !== $('f-finish').value || stamp !== $('f-stamp').value || quantity !== (Number($('f-quantity').value) || 1)) return;
    if (price) {
      $('f-value').value = session.valueText = fromCents(price.cents * quantity); session.source = MARKET; session.valuedOn = today();
      session.priceNote = `${price.source} market price${quantity > 1 ? ` for ${quantity} copies` : ''}, converted to S$. This is for an ungraded card in near mint condition.${price.source === 'Cardmarket' && session.details.variants?.firstEdition ? ' Cardmarket mixes 1st edition and unlimited sales, so check it.' : ''}`;
    } else {
      // Never leave another finish's market price behind. An amount the person typed stays.
      if (session.source === MARKET && $('f-value').value === session.valueText) $('f-value').value = session.valueText = '';
      session.priceNote = UNPRICED_LANGUAGES.includes(session.details.language) ? noPriceFor(session.details.language) : `No market price for the ${stamp ? 'stamped ' : ''}${finish.toLowerCase()} version. Type your own estimate.`;
    }
  } catch (error) { session.priceNote = error.message; }
  finally { if (session === editing) { $('use-market').disabled = false; updateForm(); } }
}
$('use-market').addEventListener('click', applyMarket);
$('card-search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, SEARCH_DELAY); });
$('card-search').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void runSearch(); } });
function unlink(note = '') { editing.linked = { cardId: '', image: '' }; editing.source = MANUAL; editing.details = null; editing.priceNote = note; updateForm(); }
$('unlink-card').addEventListener('click', () => unlink());
// The linked card, with its picture and price, is only right for the language it was found in.
$('f-language').addEventListener('change', () => { if (editing.linked.cardId) unlink('The language changed, so the picture and price link was removed. Search above to find this version.'); });
$('card-form').addEventListener('submit', async event => {
  event.preventDefault();
  const session = editing, { card, errors } = readForm(), base = session.base;
  $('form-error').hidden = true;
  if (errors.length) { dialogError('form-error')(new Error(errors.join(' '))); return; }
  if (await working(async () => {
    const { photo } = session;
    if (photo && !photo.image) {
      if (!sheets) throw Object.assign(new Error('Reconnect Google to save the photo. What you typed is still here.'), { code: 'expired' });
      // Remember where it was saved, so trying again after an error does not upload it twice.
      photo.image = await sheets.addPhoto(photo.blob, card.name); photos.set(photo.image, URL.createObjectURL(photo.blob));
    }
    if (photo) card.image = photo.image;
    await commit([{ base, card }]);
  }, dialogError('form-error'))) { $('card-dialog').close(); feedback(`Saved ${card.name}.${['All', card.status].includes(status) ? '' : ` It is under ${isPending(card) ? 'Pending' : card.status}.`}`); }
});

/* ---------- Photos ---------- */
async function addPhoto(session, source) {
  if (session !== editing) return;
  session.photoNote = 'Preparing photo…'; updateForm();
  try {
    const blob = await source;
    if (session !== editing) return;
    if (session.photo?.url) URL.revokeObjectURL(session.photo.url);
    session.photo = { blob, url: URL.createObjectURL(blob), image: '' }; session.photoNote = 'Save the card to keep this photo.';
  } catch (error) { session.photoNote = error.message; }
  if (session === editing) updateForm();
}
for (const id of ['photo-file', 'photo-camera']) $(id).addEventListener('change', event => {
  const [file] = event.target.files; event.target.value = '';
  if (file && editing) void addPhoto(editing, resizePhoto(file));
});
$('choose-photo').addEventListener('click', () => $('photo-file').click());
$('remove-photo').addEventListener('click', async () => {
  const session = editing;
  if (session.photo?.url) URL.revokeObjectURL(session.photo.url);
  session.photo = null; session.photoNote = ''; updateForm();
  // Go back to the card database's picture, if there is one.
  if (!session.linked.cardId || session.linked.image) return;
  try { const details = await getCard({ id: session.linked.cardId, language: $('f-language').value }); if (session === editing && session.linked.cardId === details.id) { session.linked.image = details.image || ''; updateForm(); } } catch { /* It stays without a picture. */ }
});
let camera = null;
$('take-photo').addEventListener('click', async () => {
  // Phones have a better camera screen of their own.
  if (matchMedia('(pointer:coarse)').matches || !navigator.mediaDevices?.getUserMedia) { $('photo-camera').click(); return; }
  const dialog = $('camera-dialog'), video = $('camera-video');
  $('camera-status').textContent = 'Allow the camera when your browser asks.'; $('camera-capture').disabled = true; dialog.showModal();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (!dialog.open || camera) { stream.getTracks().forEach(track => track.stop()); return; }
    camera = stream; video.srcObject = stream; await video.play();
    $('camera-status').textContent = 'Fill the frame with your card.'; $('camera-capture').disabled = false; $('camera-capture').focus();
  } catch (error) {
    if (dialog.open) $('camera-status').textContent = error.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in your browser’s site settings, or use Choose photo.' : 'No camera could be opened. Use Choose photo instead.';
  }
});
$('camera-capture').addEventListener('click', () => { const shot = capturePhoto($('camera-video')), session = editing; void addPhoto(session, shot).then(() => $('camera-dialog').close()); });
$('camera-dialog').addEventListener('close', () => { camera?.getTracks().forEach(track => track.stop()); camera = null; $('camera-video').srcObject = null; });

/* ---------- Sharing ---------- */
const savedTemplate = () => (workbook ? workbook.message : device.message) || DEFAULT_TEMPLATE;
const shareStatus = message => { $('share-status').textContent = message; };
const canShareFiles = files => { try { return !!navigator.canShare?.({ files }); } catch { return false; } };
function openShare(card) {
  const session = sharing = { card, file: null, png: null };
  $('template-text').value = savedTemplate(); $('share-message').value = cardMessage(card, savedTemplate());
  $('share-template').open = false; $('share-error').hidden = true; $('share-picture').hidden = true; $('share-image').hidden = true;
  $('share-native').hidden = !!card.image || !navigator.share;
  $('share-help').textContent = holdingValue(card) === null && !isSold(card) ? 'This card has no value yet, so type a price if you want one. What you paid and your notes are not included.' : 'Check the price before you send: it uses the value you saved. What you paid and your notes are not included.';
  shareStatus(card.image ? 'Getting the picture ready…' : 'This card has no picture, so only the message is shared. Click the card to add a photo.');
  $('share-dialog').showModal(); render();
  if (card.image) void preparePicture(session);
}
/** Get the picture ready ahead of the click, because browsers only allow sharing straight after one. */
async function preparePicture(session) {
  const { image, name } = session.card;
  try {
    const source = !isPhoto(image) ? `${image}/high.webp` : photos.get(image);
    const blob = source ? await (await fetch(source, { referrerPolicy: 'no-referrer' })).blob() : await sheets.photo(image);
    const [jpg, png] = await Promise.all([resizePhoto(blob), resizePhoto(blob, 'image/png')]);
    if (session !== sharing) return;
    session.file = new File([jpg], `${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'card'}.jpg`, { type: 'image/jpeg' }); session.png = png;
    session.url = URL.createObjectURL(jpg); $('share-image').src = session.url; $('share-image').hidden = false;
    const together = canShareFiles([session.file]);
    $('share-native').hidden = !together; $('share-picture').hidden = together;
    shareStatus(together ? 'Share… sends the picture and message together.' : 'Copy the message and picture, then paste them into your chat.');
  } catch { if (session === sharing) { $('share-native').hidden = !navigator.share; shareStatus('The picture could not be loaded, so only the message is shared.'); } }
}
$('share-dialog').addEventListener('close', () => { if (sharing?.url) URL.revokeObjectURL(sharing.url); sharing = null; });
$('share-picture').addEventListener('click', async () => {
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': sharing.png })]); shareStatus('Picture copied. Paste it into your chat.'); }
  catch { shareStatus('The picture could not be copied.'); }
});
$('share-native').addEventListener('click', async () => {
  const { file } = sharing;
  try { await navigator.share({ ...(file ? { files: [file] } : {}), text: $('share-message').value }); shareStatus('Share menu closed.'); }
  catch (error) { shareStatus(error.name === 'AbortError' ? 'Sharing cancelled.' : 'Sharing was not available. Use Copy message instead.'); }
});
$('share-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('share-message').value); shareStatus('Message copied.'); }
  catch { $('share-message').select(); shareStatus('Copy the selected message.'); }
});
const previewTemplate = () => { if (sharing) $('share-message').value = cardMessage(sharing.card, $('template-text').value); };
$('template-text').addEventListener('input', previewTemplate);
document.querySelectorAll('[data-field]').forEach(button => button.addEventListener('click', () => {
  const box = $('template-text'), text = `{${button.dataset.field}}`;
  if (box.value.length + text.length > box.maxLength) return;
  box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end'); box.focus(); previewTemplate();
}));
$('reset-template').addEventListener('click', () => { $('template-text').value = DEFAULT_TEMPLATE; previewTemplate(); });
$('save-template').addEventListener('click', async () => {
  const message = $('template-text').value.trim(); $('share-error').hidden = true;
  const saved = await working(async () => {
    if (!workbook) { const next = { ...device, message }; if (!saveDevice(next)) throw new Error('This browser could not save your message.'); device = next; return; }
    if (!sheets) throw Object.assign(new Error('Reconnect Google to save. What you typed is still here.'), { code: 'expired' });
    const run = epoch, next = await sheets.saveMessage(workbook.id, message); if (run === epoch) workbook = next;
  }, dialogError('share-error'));
  if (saved) { $('share-template').open = false; shareStatus('Saved as your usual message.'); }
});

/* ---------- Delete ---------- */
function openDelete(item, refund = false) {
  deleting = { item, refund, name: refund ? `the ${money(item.amount)} refund` : item.name }; $('delete-error').hidden = true;
  $('delete-heading').textContent = refund ? 'Delete refund?' : 'Delete card?';
  $('delete-text').textContent = `${refund ? `This ${money(item.amount)} refund` : `“${item.name}”`} will be removed ${workbook ? 'from your Sheet. You can get it back from the Sheet’s version history in Google Sheets.' : 'from this browser. This cannot be undone.'}`;
  $('delete-dialog').showModal();
}
$('delete-card').addEventListener('click', () => { if (canEdit()) openDelete(editing.base); });
$('confirm-delete').addEventListener('click', async () => {
  const { item, refund, name } = deleting; $('delete-error').hidden = true;
  if (await working(() => commit([refund ? { base: item, refund: null } : { base: item, card: null }]), dialogError('delete-error'))) { $('delete-dialog').close(); if (!refund) $('card-dialog').close(); feedback(`Deleted ${name}.`); }
});

$('add-card').addEventListener('click', () => { if (canEdit()) openForm(); });

/* ---------- Market prices ---------- */
const refreshable = card => card.valueSource === MARKET && !!card.cardId && !isSold(card) && !isPending(card) && !isGraded(card);
$('update-prices').addEventListener('click', () => working(async () => {
  const list = cards().filter(refreshable), rates = await getRates(), linked = card => cardKey({ id: card.cardId, language: card.language }), ids = [...new Map(list.map(card => [linked(card), { id: card.cardId, language: card.language }])).values()], details = new Map();
  let failed = 0;
  const queue = [...ids];
  await Promise.all(Array.from({ length: 5 }, async () => { for (let id; (id = queue.shift());) { try { details.set(cardKey(id), await getCard(id)); } catch { failed++; } const done = details.size + failed; if (ids.length > 20 && done % 10 === 0) feedback(`Checking prices: ${done} of ${ids.length}…`); } }));
  feedback('');
  if (!details.size) throw new Error('Card prices could not be reached. Your saved values are unchanged.');
  const changes = [];
  let missing = 0;
  for (const card of list) {
    if (!details.has(linked(card))) continue;
    const price = marketPrice(details.get(linked(card)), card.finish, rates, card.stamp);
    if (!price) { missing++; continue; }
    changes.push({ base: card, card: { ...card, id: /^row-/.test(card.id) ? crypto.randomUUID() : card.id, value: price.cents * card.quantity, valuedOn: today() } });
  }
  await commit(changes);
  feedback([`Updated ${plural(changes.length, 'market price')}.`, failed ? `${failed} could not be reached.` : '', missing ? `${missing} had no price, so ${missing === 1 ? 'its value is' : 'their values are'} unchanged.` : ''].filter(Boolean).join(' '));
}));

/* ---------- Copy from another Sheet ---------- */
let migrating = null;
$('migrate-sheet').addEventListener('click', () => working(async () => {
  const run = epoch;
  await preparePicker(config);
  const id = run === epoch && await chooseSheet(config, sheets.token, 'Choose your old Sheet');
  if (!id || run !== epoch) return;
  if (id === workbook.id) throw new Error('That is the Sheet ChaseCard already uses. Choose your old one.');
  const tabs = await sheets.readOther(id);
  if (run !== epoch) return;
  const found = readOldSheet(tabs);
  if (!found) throw new Error('No cards were found in that Sheet. It needs a heading row with “Card / Item” and “Purchase Cost”.');
  openMigrate(found);
}));
function openMigrate(found) {
  const items = markCopies(found.items, cards());
  if (found.refund) items.push({ refund: found.refund, copy: refunds().some(refund => refund.amount === found.refund.amount), remarks: [], problems: [] });
  const copies = items.filter(item => item.copy).length;
  $('migrate-summary').textContent = `Found ${entries(found.items.length)} in the “${found.title}” tab.${copies ? ` ${copies} already here, so left unticked.` : ''}${found.others.length ? ` Not included: ${found.others.map(title => `“${title}”`).join(', ')}.` : ''}`;
  migrating = items.map(item => {
    const { card, refund, copy, remarks, problems } = item, row = $('migrate-row').content.firstElementChild.cloneNode(true), box = row.querySelector('input'), [detail, cost] = row.querySelectorAll('small');
    row.querySelector('strong').textContent = refund ? 'WN refunds / cashback' : card.name;
    detail.textContent = refund ? 'Added as one refund' : [gradeLabel(card), card.status, card.quantity > 1 ? `×${card.quantity}` : ''].filter(Boolean).join(' · ');
    row.querySelector('em').textContent = [copy ? 'Looks like one you already have.' : '', ...problems, problems.length ? `Fix row ${item.line} in your old Sheet to copy it.` : '', ...remarks].filter(Boolean).join(' ');
    const worth = refund ? refund.amount : isSold(card) ? card.sold : holdingValue(card);
    row.querySelector('b').textContent = worth === null ? 'No value yet' : money(worth); cost.textContent = refund ? '' : `Cost ${money(totalCost(card))}`;
    box.disabled = !!problems.length; box.checked = !copy && !problems.length; box.addEventListener('change', updateMigrate);
    return { ...item, row, box };
  });
  $('migrate-list').replaceChildren(...migrating.map(item => item.row)); $('migrate-error').hidden = true;
  updateMigrate(); $('migrate-dialog').showModal();
}
function updateMigrate() {
  const count = migrating?.filter(item => item.box.checked).length || 0;
  $('confirm-migrate').disabled = busy || !count; $('confirm-migrate').textContent = busy ? 'Copying…' : `Copy ${entries(count)}`;
}
$('confirm-migrate').addEventListener('click', async () => {
  const chosen = migrating.filter(item => item.box.checked); $('migrate-error').hidden = true;
  // IDs were set when the list was read, so trying again after a lost reply never adds a card twice.
  if (await working(() => commit(chosen.map(({ card, refund }) => refund ? { base: null, refund } : { base: null, card })), dialogError('migrate-error'))) {
    $('migrate-dialog').close(); openPanel(false); feedback(`Copied ${entries(chosen.length)} from your old Sheet.`);
  }
});
$('migrate-dialog').addEventListener('close', () => { migrating = null; });

/* ---------- Google Sheet ---------- */
function dropConnection(keepSession = false) {
  epoch++; clearTimeout(expiryTimer); sheets?.disconnect(); sheets = null; renewing = null; busy = false; if (!keepSession) clearSession(); $('google-session-status').hidden = true; $('sheet-setup').hidden = true;
}
function forgetSheet() { forgetPhotos(); user = null; device = { ...device, accountId: null, workbookId: null, workbookName: '' }; persist(); }
function useWorkbook(next) {
  workbook = next; device = { ...device, accountId: user.id, workbookId: next.id, workbookName: next.name }; persist();
  $('google-status').textContent = ''; $('sheet-setup').hidden = $('google-access').hidden = true;
}
function finishConnection(next) { useWorkbook(next); choosing = false; openPanel(false); }
// Once a Sheet is open, its name in the header is the menu for it. The panel comes back only to choose another.
const menu = sheetMenu(), details = sheetDetails();
let choosing = false;
function openPanel(open) {
  $('sheet-connection-panel').hidden = !open;
}
async function showSetup() {
  const run = epoch, files = await sheets.list();
  if (run !== epoch) return;
  choosing = !!workbook; showSheetChoices({ files, current: workbook?.id }); openPanel(true);
}
function useToken(active, token) {
  $('google-session-status').hidden = saveSession({ ...token, accountId: user.id }, config.clientId);
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(() => { if (sheets === active) { handleAccess({ code: 'expired' }); render(); } }, Math.max(0, token.expiresAt - Date.now()));
}
// Google gives browser-only apps about an hour. Ask for more on a click near the end, because Google may open a brief window that browsers only allow after a click.
const RENEW_WITHIN = 10 * 60 * 1000;
let renewing = null, renewedFor = null;
document.addEventListener('click', event => {
  if (!sheets || !workbook || !tokenClient || busy || renewing || renewedFor === sheets.expiresAt || sheets.expiresAt - Date.now() > RENEW_WITHIN) return;
  if (event.target.closest('dialog, #disconnect-google, #change-sheet, #choose-sheet') || document.querySelector('dialog[open]')) return;
  // One try per connection. If it fails, the current connection carries on until it runs out.
  renewing = sheets; renewedFor = sheets.expiresAt;
  try { tokenClient.requestAccessToken({ prompt: '', login_hint: user.id }); } catch { renewing = null; }
  // Capture, so this runs before the clicked button starts its own work and marks the app busy.
}, { capture: true });
async function renewed(token) {
  const active = renewing; renewing = null;
  try {
    const next = await new CardSheets(token).user();
    if (sheets !== active || next.id !== user?.id) return;
    active.token = token.token; active.expiresAt = token.expiresAt; useToken(active, token);
  } catch { /* Keep the current connection. */ }
}
async function connected(token, restoring = false) {
  const active = new CardSheets(token), run = ++epoch;
  sheets?.disconnect(); sheets = active; busy = true; $('google-error').hidden = true; render();
  try {
    const next = await active.user();
    if (run !== epoch) return;
    if (device.accountId && device.accountId !== next.id) {
      if (restoring || !window.confirm('This is a different Google account. Switch to it? Cards in your current Sheet are unchanged.')) { dropConnection(); return; }
      workbook = null; forgetSheet();
    }
    user = next;
    useToken(active, token);
    for (const [image, url] of photos) if (!url) photos.delete(image);
    if (device.workbookId) { const loaded = await active.load(device.workbookId); if (run === epoch) finishConnection(loaded); }
    else await showSetup();
  } catch (error) {
    if (run !== epoch) return;
    if (!['expired', 'permission', 'privacy'].includes(error.code)) dropConnection(['network', 'busy', 'google'].includes(error.code));
    showError(error, { focus: !restoring });
  } finally { if (run === epoch) busy = false; render(); }
}
function connect() {
  if (sheets) { openPanel(true); return; }
  if (busy) return;
  const session = loadSession(config.clientId);
  if (session) { void connected(session, true); return; }
  if (!tokenClient) { if (googleLoadFailed) void initialize(); return; }
  busy = true; $('google-error').hidden = true; render();
  const account = user?.id || device.accountId;
  try { tokenClient.requestAccessToken(account ? { prompt: '', login_hint: account } : { prompt: 'select_account' }); }
  catch (error) { busy = false; showError(error); render(); }
}
async function initialize() {
  googleLoadFailed = false; $('google-status').textContent = '';
  try { tokenClient = await prepareGoogle(config, token => renewing ? renewed(token) : connected(token), error => { if (renewing) { renewing = null; return; } busy = false; showError(error, { focus: false }); render(); }); }
  catch (error) { googleUnavailable = error.code === 'configuration'; googleLoadFailed = !googleUnavailable; if (!user && !googleUnavailable) $('google-status').textContent = error.message; }
  render();
}
$('connect-google').addEventListener('click', connect);
document.querySelectorAll('[data-reconnect]').forEach(button => button.addEventListener('click', () => { button.parentElement.hidden = true; connect(); }));
$('cancel-change').addEventListener('click', () => { finishConnection(workbook); render(); $('sheet-menu-button').focus({ preventScroll: true }); });
$('sheet-connection-toggle').addEventListener('click', () => sheets && !busy ? working(showSetup) : details.open());
$('disconnect-google').addEventListener('click', () => {
  if (!window.confirm('Disconnect this Sheet from this browser? Your cards stay in the Sheet.')) return;
  dropConnection(); workbook = null; forgetSheet(); feedback(''); $('google-status').textContent = 'Disconnected. Your Sheet is unchanged. To remove access fully, see Connection details.'; $('google-access').hidden = false; openPanel(true); render();
});
$('change-sheet').addEventListener('click', async () => { await working(showSetup); if (choosing) $('google-heading').focus({ preventScroll: true }); });
$('refresh-sheet').addEventListener('click', () => working(async () => { const run = epoch, next = await sheets.load(workbook.id); if (run === epoch) useWorkbook(next); }));
$('existing-sheet').addEventListener('change', render);
const openSheet = id => working(async () => { const run = epoch, next = await sheets.pick(id); if (run === epoch) finishConnection(next); });
$('use-existing-sheet').addEventListener('click', () => openSheet($('existing-sheet').value));
$('choose-sheet').addEventListener('click', () => working(async () => {
  const run = epoch;
  await preparePicker(config);
  const id = run === epoch && await chooseSheet(config, sheets.token);
  if (!id || run !== epoch) return;
  const next = await sheets.pick(id); if (run === epoch) finishConnection(next);
}));
$('create-sheet-form').addEventListener('submit', event => { event.preventDefault(); void working(async () => {
  const run = epoch; $('sheet-setup-status').textContent = 'Creating your Sheet…';
  try { const next = await sheets.create($('sheet-name').value); if (run === epoch) finishConnection(next); }
  finally { $('sheet-setup-status').textContent = ''; }
}); });
$('move-button').addEventListener('click', () => working(async () => {
  // IDs are kept, so repeating this after a lost reply never adds a card twice.
  const count = device.cards.length + device.refunds.length;
  await commit([...device.cards.map(card => ({ base: null, card })), ...device.refunds.map(refund => ({ base: null, refund }))]);
  device = { ...device, cards: [], refunds: [], history: [] }; persist(); feedback(`Moved ${entries(count)} to your Sheet.`);
}));
// Pick up edits made in Google Sheets when returning to this tab.
window.addEventListener('focus', async () => {
  if (!sheets || !workbook || busy || checking || document.querySelector('dialog[open]')) return;
  const run = epoch, before = workbook; checking = true;
  try { const next = await sheets.load(before.id); if (run === epoch && workbook === before && !busy) { useWorkbook(next); render(); } }
  catch (error) { if (run === epoch) { showError(error, { focus: false }); render(); } }
  finally { checking = false; }
});
window.addEventListener('storage', event => { if (event.key === 'chasecard-device-v1' && !workbook && !sheets) { device = loadDevice(); render(); } });

document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); }));
$('card-dialog').addEventListener('close', () => { if (editing?.photo?.url) URL.revokeObjectURL(editing.photo.url); editing = null; });

function renderConnection() {
  const live = !!sheets && !!workbook;
  // Reopening the remembered Sheet shows the menu too, so a refresh does not make the page jump.
  const shown = live || (!!sheets && busy && !!device.workbookId);
  if (!live) choosing = false;
  // Signed in with no Sheet yet: the menu shows the account instead.
  const signedIn = !!sheets && !!user && !shown;
  menu.update({ shown: shown || signedIn, sheet: live ? workbook : null, account: user?.email || '', choosing: signedIn, busy });
  $('sheet-connector').hidden = shown && !choosing; $('sheet-bar').hidden = choosing; $('cancel-change').hidden = !choosing; $('cancel-change').disabled = busy;
  $('connect-google').hidden = !!sheets; $('connect-google').disabled = busy || (!tokenClient && !googleLoadFailed && !loadSession(config.clientId));
  $('connect-google').textContent = busy ? 'Connecting…' : remembered() ? 'Reconnect' : 'Connect Google Sheet';
  $('sheet-connection-toggle').textContent = sheets && !busy ? 'Choose a Sheet' : 'Connection details';
  $('disconnect-google').hidden = live || (!sheets && !remembered()); $('disconnect-google').disabled = busy;
  $('choose-sheet').disabled = !config.apiKey || !config.appId || !sheets || busy;
  $('use-existing-sheet').disabled = !sheets || !$('existing-sheet').value || busy; $('create-sheet').disabled = !sheets || busy;
  $('connection-label').textContent = busy ? 'Working…' : live ? 'Sheet connected' : sheets ? 'Choose a Sheet' : remembered() ? 'Reconnect Sheet' : 'Not connected';
  $('connection-status').dataset.connected = String(live);
  $('connection-summary').textContent = live ? workbook.name : googleUnavailable ? 'This device only · Google Sheet connection is not set up on this website.' : sheets ? 'Choose where to keep your cards.' : remembered() ? `${device.workbookName} · Reconnect to ${workbook ? 'make changes' : 'see your cards'}.` : 'Device only · Connect to keep your cards in your Google Sheet.';
  $('sheet-warning').textContent = workbook?.warning || ''; $('sheet-warning').hidden = !workbook?.warning;
  $('move-cards').hidden = !live || !(device.cards.length + device.refunds.length); $('move-button').disabled = busy;
  $('move-text').textContent = `${entries(device.cards.length + device.refunds.length)} saved only in this browser.`;
}
function render() {
  renderConnection(); renderCards(); updateForm();
  for (const button of document.querySelectorAll('[data-edit]')) button.disabled = !canEdit();
  $('confirm-delete').disabled = busy;
  $('migrate-sheet').disabled = !canEdit() || !config.apiKey || !config.appId; updateMigrate();
  $('save-template').disabled = !canEdit(); $('save-template').textContent = busy ? 'Saving…' : 'Save message';
}
$('app').hidden = false; render();
void initialize();
const session = loadSession(config.clientId);
if (session) void connected(session, true);
