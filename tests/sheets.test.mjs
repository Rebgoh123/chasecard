import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCard } from '../src/lib/cards.mjs';
import { requirePrivateFile } from 'sheet-connect';
import { CardSheets } from '../src/lib/sheets.mjs';
import { loadDevice, loadSession, saveDevice, saveSession } from '../src/lib/storage.mjs';
import { FakeGoogle } from './fake-google.mjs';

const card = (values = {}) => normalizeCard({ id: crypto.randomUUID(), name: 'Pikachu', ...values });
async function setup() {
  const google = new FakeGoogle(), sheets = new CardSheets({ token: 'token', expiresAt: Date.now() + 60000, fetcher: google.fetch });
  return { google, sheets, book: await sheets.create('My cards') };
}
const names = book => book.cards.map(item => item.name);

test('creates a Sheet and saves every field', async () => {
  const { google, sheets, book } = await setup();
  assert.ok(google.marked); assert.deepEqual(book.cards, []);
  const full = card({ quantity: 2, purchase: 40050, grading: 10000, other: 725, value: 90000, status: 'At grading', notes: '=1+1', grader: 'PSA', grade: '10', set: 'Base', number: '058', finish: 'Holo', boughtOn: '2026-01-02', valuedOn: '2026-12-26' });
  const next = await sheets.save(book.id, [{ base: null, card: full }]);
  assert.deepEqual(next.cards, [full]); assert.equal(next.history.length, 1); assert.equal(next.history[0].value, 90000);
  assert.deepEqual(google.tab('Cards').rows[1][12], { stringValue: '=1+1' });
});
test('the Sheet shows total cost, profit and ROI', async () => {
  const { google, sheets, book } = await setup();
  await sheets.save(book.id, [{ base: null, card: card({ purchase: 40000, grading: 10000, status: 'Sold', sold: 80000, fees: 5000 }) }]);
  const row = google.evaluate(google.tab('Cards'), 1);
  assert.deepEqual([row[5], row[10], row[11]], [500, 250, 0.5]);
});
test('edits and deletes the right rows, and keeps one history entry a day', async () => {
  const { sheets, book } = await setup(), list = ['A', 'B', 'C', 'D'].map(name => card({ name, value: 100 }));
  let next = await sheets.save(book.id, list.map(item => ({ base: null, card: item })));
  next = await sheets.save(book.id, [{ base: list[0], card: null }, { base: list[3], card: { ...list[3], name: 'D2' } }, { base: list[1], card: null }]);
  assert.deepEqual(names(next), ['C', 'D2']); assert.equal(next.history.length, 1); assert.equal(next.history[0].value, 200);
});
test('refuses to overwrite a change made elsewhere', async () => {
  const { google, sheets, book } = await setup(), base = card({ purchase: 100 });
  await sheets.save(book.id, [{ base: null, card: base }]);
  google.tab('Cards').rows[1][2] = { numberValue: 7 };
  const writes = google.writes;
  await assert.rejects(sheets.save(book.id, [{ base, card: { ...base, name: 'New' } }]), { code: 'conflict' });
  await assert.rejects(sheets.save(book.id, [{ base, card: null }]), { code: 'conflict' });
  assert.equal(google.writes, writes);
});
test('repeating a save after a lost reply changes nothing', async () => {
  const { google, sheets, book } = await setup(), first = card(), change = [{ base: null, card: first }];
  await sheets.save(book.id, change); const writes = google.writes;
  assert.equal((await sheets.save(book.id, change)).cards.length, 1);
  const edit = [{ base: first, card: { ...first, name: 'Raichu' } }];
  await sheets.save(book.id, edit); await sheets.save(book.id, edit);
  await sheets.save(book.id, [{ base: edit[0].card, card: null }]); await sheets.save(book.id, [{ base: edit[0].card, card: null }]);
  assert.equal(google.writes, writes + 2);
});
test('reads rows typed or copied in Google Sheets and gives them an ID when saved', async () => {
  const { google, sheets, book } = await setup(), original = card({ name: 'Original' });
  await sheets.save(book.id, [{ base: null, card: original }]);
  const rows = google.tab('Cards').rows;
  rows.push([], [{ stringValue: 'Typed' }, , { numberValue: 12.5 }], structuredClone(rows[1]));
  let next = await sheets.load(book.id);
  assert.deepEqual(names(next), ['Original', 'Typed', 'Original']); assert.deepEqual(next.cards.map(item => item.id), [original.id, 'row-4', 'row-5']);
  const typed = next.cards[1], change = [{ base: typed, card: { ...typed, id: crypto.randomUUID(), value: 2000 } }];
  next = await sheets.save(book.id, change); next = await sheets.save(book.id, change);
  assert.equal(next.cards.length, 3); assert.equal(next.cards[1].id, change[0].card.id); assert.equal(next.cards[1].purchase, 1250);
});
test('adds refunds to an existing Sheet without touching its cards', async () => {
  const { google, sheets, book } = await setup(), saved = card({ purchase: 180000, value: 450000 });
  await sheets.save(book.id, [{ base: null, card: saved }]);
  google.tabs = google.tabs.filter(tab => tab.title !== 'Refunds');
  const before = structuredClone(google.tabs), writes = google.writes;
  const next = await sheets.load(book.id);
  assert.deepEqual(next.cards, [saved]); assert.deepEqual(next.refunds, []); assert.deepEqual(google.tabs.slice(0, 3), before); assert.equal(google.tabs.length, 4);
  await sheets.load(book.id); assert.equal(google.writes, writes + 1);
});
test('saves and deletes refunds once, and leaves history alone', async () => {
  const { google, sheets, book } = await setup(), list = [['2026-12-01', 1250, 'Cashback'], ['', 500, '']].map(([date, amount, note]) => ({ id: crypto.randomUUID(), date, amount, note }));
  const add = list.map(refund => ({ base: null, refund }));
  await sheets.save(book.id, add); const writes = google.writes;
  let next = await sheets.save(book.id, add);
  assert.deepEqual(next.refunds, list); assert.equal(google.writes, writes); assert.equal(next.history.length, 0);
  google.tab('Refunds').rows.push([, { numberValue: 7 }], [, { stringValue: 'ten' }]);
  next = await sheets.load(book.id); assert.equal(next.refunds[2].id, 'row-4'); assert.match(next.warning, /Refunds row 5 /);
  await assert.rejects(sheets.save(book.id, [{ base: { ...list[0], amount: 1 }, refund: null }]), { code: 'conflict' });
  next = await sheets.save(book.id, [{ base: list[0], refund: null }, { base: next.refunds[2], refund: null }]);
  assert.deepEqual(next.refunds, [list[1]]);
});
test('points out amounts it cannot read', async () => {
  const { google, sheets, book } = await setup();
  google.tab('Cards').rows.push([{ stringValue: 'Mew' }, , { stringValue: 'about 50' }]);
  assert.match((await sheets.load(book.id)).warning, /row 2 /);
});
test('refuses shared Sheets and other spreadsheets', async () => {
  const { google, sheets, book } = await setup();
  google.permissions.push({ type: 'anyone', role: 'reader' });
  await assert.rejects(sheets.load(book.id), { code: 'privacy' });
  google.permissions.pop(); google.tab('Cards').rows[0][0] = { stringValue: 'Name' };
  await assert.rejects(sheets.load(book.id), { code: 'schema' });
  assert.throws(() => requirePrivateFile({ mimeType: 'application/pdf' }, []), { code: 'file' });
});
test('device storage round trip, and sessions expire', () => {
  const data = new Map(), storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) }, saved = card({ value: 500 });
  saveDevice({ cards: [saved], history: [], accountId: '123', workbookId: 'sheet-1234567890', workbookName: 'My cards' }, storage);
  assert.deepEqual(loadDevice(storage).cards, [saved]); assert.equal(loadDevice(storage).workbookId, 'sheet-1234567890');
  assert.ok(saveSession({ token: 'abc', expiresAt: Date.now() + 1000, accountId: '123' }, 'client', storage));
  assert.equal(loadSession('client', storage).token, 'abc'); assert.equal(loadSession('other', storage), null); assert.equal(data.has('chasecard-google-tab-v1'), false);
});
test('saves a photo in its own folder, and a failed photo never drops the Sheet', async () => {
  const { google, sheets, book } = await setup(), bytes = new Uint8Array([255, 216, 0, 13, 10, 200, 217]);
  const image = await sheets.addPhoto(new Blob([bytes]), 'Pikachu / 1');
  assert.deepEqual([...google.photos.values()].map(({ name, parents }) => [name, parents]), [['Pikachu   1.jpg', [google.folder]]]);
  assert.deepEqual(new Uint8Array(await (await sheets.photo(image)).arrayBuffer()), bytes);
  const saved = card({ image }), next = await sheets.save(book.id, [{ base: null, card: saved }]);
  assert.equal(next.cards[0].image, image);
  await assert.rejects(sheets.photo('drive:missing-1234567890'), { code: 'permission' });
  assert.equal((await sheets.load(book.id)).cards.length, 1);
});
test('keeps one saved message without disturbing the Sheet version', async () => {
  const { google, sheets, book } = await setup();
  assert.equal(book.message, '');
  await sheets.saveMessage(book.id, '=Selling {name}');
  assert.equal((await sheets.saveMessage(book.id, 'Hi {name}\nThanks')).message, 'Hi {name}\nThanks');
  assert.equal(google.tab('Settings').rows.length, 3);
});
test('reads another Sheet without writing to it', async () => {
  const { google, sheets, book } = await setup(), writes = google.writes;
  assert.deepEqual((await sheets.readOther(book.id)).map(tab => tab.title), ['Cards', 'Value history', 'Settings', 'Refunds']);
  assert.equal(google.writes, writes);
});
test('picking an unsuitable Sheet does not count as losing the current one', async () => {
  const { google, sheets, book } = await setup();
  google.permissions = [{ type: 'anyone', role: 'reader' }];
  await assert.rejects(sheets.pick(book.id), { code: 'file' }); await assert.rejects(sheets.load(book.id), { code: 'privacy' });
  google.permissions = [{ type: 'user', role: 'owner' }]; google.tab('Cards').rows[0][0] = { stringValue: 'Something else' };
  await assert.rejects(sheets.pick(book.id), { code: 'schema', message: /Copy cards from another Sheet/ });
});

test('a save takes three trips to Google, and still checks sharing before writing', async () => {
  const google = new FakeGoogle(), trips = [];
  let waiting = [];
  // Requests made together are answered together, so each trip lists what ran at the same time.
  const fetcher = (href, options) => new Promise((resolve, reject) => {
    waiting.push(() => google.fetch(href, options).then(resolve, reject));
    if (waiting.length === 1) setTimeout(() => { const batch = waiting; waiting = []; trips.push(batch.length); batch.forEach(go => go()); }, 5);
  });
  const sheets = new CardSheets({ token: 'x', expiresAt: Date.now() + 60000, fetcher });
  const opened = await sheets.create('Cards');
  trips.length = 0;
  const id = crypto.randomUUID(), card = normalizeCard({ name: 'Pikachu', quantity: 1, purchase: 6500, status: 'Holding', id });
  const saved = await sheets.save(opened.id, [{ base: null, card }]);
  assert.deepEqual(trips, [4, 1, 2]);
  assert.equal(saved.cards[0].name, 'Pikachu');

  const writes = google.writes;
  google.permissions = [{ type: 'user', role: 'owner' }, { type: 'anyone', role: 'reader' }];
  await assert.rejects(sheets.save(opened.id, [{ base: saved.cards[0], card: null }]), { code: 'privacy' });
  assert.equal(google.writes, writes);

  google.permissions = [{ type: 'user', role: 'owner' }];
  google.tab('Settings').title = 'Renamed';
  const missing = google.fetch;
  google.fetch = async (href, options) => href.includes('values:batchGet') && href.includes('Settings') ? new Response('{}', { status: 400 }) : missing(href, options);
  await assert.rejects(sheets.load(opened.id), { code: 'schema' });
});

test('changes several cards in one save, including a delete and a retry', async () => {
  const { google, sheets, book } = await setup();
  const list = ['A', 'B', 'C', 'D'].map(name => card({ name }));
  const start = await sheets.save(book.id, list.map(item => ({ base: null, card: item })));
  const [a, b, c] = start.cards, changes = [{ base: a, card: { ...a, value: 100 } }, { base: b, card: null }, { base: c, card: { ...c, name: 'C2' } }, { base: null, card: card({ name: 'E' }) }];
  const saved = await sheets.save(book.id, changes);
  assert.deepEqual(names(saved), ['A', 'C2', 'D', 'E']);
  assert.equal(saved.cards[0].value, 100);
  assert.equal(saved.history.at(-1).held, 4);
  const writes = google.writes;
  assert.deepEqual(names(await sheets.save(book.id, changes)), ['A', 'C2', 'D', 'E']);
  assert.equal(google.writes, writes);
});
test('keeps the stamp in the Finish column, and reads older rows without one', async () => {
  const { google, sheets, book } = await setup(), stamped = card({ finish: 'Holo', stamp: 'Pokémon Center' }), plain = card({ finish: 'Double holo' });
  const next = await sheets.save(book.id, [stamped, plain].map(item => ({ base: null, card: item })));
  assert.deepEqual(next.cards, [stamped, plain]);
  assert.deepEqual(google.tab('Cards').rows.slice(1).map(row => row[17].stringValue), ['Holo · Pokémon Center', 'Double holo']);
  const edited = await sheets.save(book.id, [{ base: next.cards[0], card: { ...stamped, stamp: '' } }]);
  assert.equal(edited.cards[0].stamp, ''); assert.equal(edited.cards[0].finish, 'Holo');
});

test('adds the later columns to an older Sheet, keeping its cards and any columns of your own', async () => {
  // As ChaseCard made it before languages (25 columns) and before conditions (26), perhaps with columns the person added at the end.
  for (const width of [25, 26]) for (const own of [0, 1, 2]) {
    const { google, sheets, book } = await setup(), saved = card({ purchase: 100, value: 500, language: width === 26 ? 'Japanese' : '' });
    await sheets.save(book.id, [{ base: null, card: saved }]);
    const tab = google.tab('Cards'), added = 27 - width;
    tab.columns = width + own;
    tab.rows = tab.rows.map((row, index) => [...Array.from({ length: width }, (_, at) => row[at]), ...Array.from({ length: own }, () => ({ stringValue: index ? 'NM' : 'My binder' }))]);
    const before = structuredClone(tab.rows), reopened = new CardSheets({ token: 'token', expiresAt: Date.now() + 60000, fetcher: google.fetch }), writes = google.writes;
    let next = await reopened.load(book.id);
    assert.deepEqual(next.cards, [saved]); assert.equal(google.writes, writes + 1); assert.equal(tab.columns, 27 + own);
    assert.deepEqual(tab.rows[0].slice(24, 27).map(cell => cell.stringValue), ['Record ID', 'Language', 'Condition']);
    assert.deepEqual(tab.rows.map(row => row.slice(0, width)), before.map(row => row.slice(0, width)));
    if (own) assert.deepEqual(tab.rows.map(row => row.slice(width + added)), before.map(row => row.slice(width)));
    const played = card({ language: 'Indonesian', condition: 'LP' });
    next = await reopened.save(book.id, [{ base: null, card: played }]);
    assert.deepEqual(next.cards, [saved, played]); assert.equal(google.writes, writes + 2);
    assert.deepEqual(tab.rows[2].slice(25, 27), [{ stringValue: 'Indonesian' }, { stringValue: 'LP' }]);
  }
});
