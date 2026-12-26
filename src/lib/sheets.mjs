import { STATUSES, normalizeCard, normalizeRefund, sameCard, sameRefund, snapshot, toCents, toDate, validateCard } from './cards.mjs';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const WORKBOOK_VERSION = 'chasecard-v1';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const MAX_ROWS = 5000;
const idPattern = /^[a-zA-Z0-9_-]{10,200}$/;
const uuidPattern = /^[a-f0-9-]{36}$/i;

// Each formula finds its own row, so rows can be sorted, moved or deleted in Google Sheets.
const at = column => `INDEX($${column}:$${column},ROW())`;
const FORMULAS = {
  total: `=${at('C')}+${at('D')}+${at('E')}`,
  profit: `=IF(AND(${at('J')}="Sold",${at('H')}<>""),${at('H')}-${at('I')}-${at('F')},"")`,
  roi: `=IF(AND(${at('J')}="Sold",${at('H')}<>"",${at('F')}>0),${at('K')}/${at('F')},"")`,
};
// Column order is part of the workbook format: the formulas above refer to it.
const COLUMNS = [
  ['name', 'Card / Item', 260], ['quantity', 'Qty', 50], ['purchase', 'Purchase cost (S$)', 120], ['grading', 'Grading cost (S$)', 120], ['other', 'Other costs (S$)', 120],
  ['total', 'Total cost (S$)', 110], ['value', 'Est. current value (S$)', 150], ['sold', 'Sold price (S$)', 110], ['fees', 'Selling fees (S$)', 110], ['status', 'Status', 95],
  ['profit', 'Realized profit / (loss) (S$)', 180], ['roi', 'ROI %', 70], ['notes', 'Notes', 260], ['grader', 'Grader', 70], ['grade', 'Grade', 60],
  ['set', 'Set', 160], ['number', 'Number', 70], ['finish', 'Finish', 100], ['boughtOn', 'Bought on', 95], ['soldOn', 'Sold on', 95],
  ['valueSource', 'Value source', 100], ['valuedOn', 'Value updated', 110], ['cardId', 'TCGdex ID', 110], ['image', 'Image', 100], ['id', 'Record ID', 100],
];
const MONEY = ['purchase', 'grading', 'other', 'value', 'sold', 'fees'];
const LAST_COLUMN = 'Y';
export const TABLES = {
  Cards: COLUMNS.map(([, label]) => label),
  'Value history': ['Date', 'Cards held', 'Cost of valued cards (S$)', 'Est. value (S$)', 'Realized profit (S$)'],
  Settings: ['Key', 'Value'],
  Refunds: ['Date', 'Amount (S$)', 'Note', 'Record ID'],
};
const RANGES = { Cards: LAST_COLUMN, 'Value history': 'E', Settings: 'B', Refunds: 'D' };

const refundRow = refund => row([refund.date, refund.amount / 100, refund.note, refund.id]);
const cell = value => value === null || value === '' ? {} : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: String(value) } };
const row = values => ({ values: values.map(cell) });
function cardRow(card) {
  // The stamp shares the Finish column, so Sheets made before stamps keep the same layout.
  card = { ...card, finish: [card.finish, card.stamp].filter(Boolean).join(' · ') };
  return { values: COLUMNS.map(([key]) => FORMULAS[key] ? { userEnteredValue: { formulaValue: FORMULAS[key] } } : cell(MONEY.includes(key) && card[key] !== null ? card[key] / 100 : card[key])) };
}
const writeRow = (sheetId, data, index = null) => index === null
  ? { appendCells: { sheetId, rows: [data], fields: 'userEnteredValue' } }
  : { updateCells: { start: { sheetId, rowIndex: index, columnIndex: 0 }, rows: [data], fields: 'userEnteredValue' } };

export class SheetsError extends Error {
  constructor(message, code = 'google') { super(message); this.name = 'SheetsError'; this.code = code; }
}

export function requirePrivateFile(file, permissions) {
  if (file.mimeType !== 'application/vnd.google-apps.spreadsheet' || file.trashed) throw new SheetsError('Choose a Google Sheet.', 'file');
  if (!file.capabilities?.canEdit) throw new SheetsError('This Google account needs Editor access to the Sheet.', 'permission');
  if (!Array.isArray(permissions) || !permissions.length) throw new SheetsError('Google could not verify the Sheet’s sharing settings. Ask its owner to check sharing.', 'privacy');
  if (permissions.some(permission => permission.view === 'published' || permission.role === 'publishedReader')) {
    throw new SheetsError('This Sheet is published to the web. Stop publishing it in Google Sheets before using it here.', 'privacy');
  }
  if (permissions.some(permission => permission.type !== 'user')) {
    throw new SheetsError('Keep this Sheet restricted to individual people. Remove public links, domain or group access in Google Sheets, then try again.', 'privacy');
  }
  return file;
}

export function parseWorkbook(metadata, ranges) {
  const tabs = Object.fromEntries((metadata.sheets || []).map(sheet => [sheet.properties.title, sheet.properties.sheetId]));
  const tables = {};
  // Sheets made before refunds were added have no Refunds tab until `load` adds it.
  const missingRefunds = !Number.isInteger(tabs.Refunds);
  for (const [index, [title, header]] of Object.entries(TABLES).entries()) {
    if (title === 'Refunds' && missingRefunds) { tables.Refunds = []; continue; }
    const values = ranges[index]?.values || [];
    if (!Number.isInteger(tabs[title]) || JSON.stringify(values[0]) !== JSON.stringify(header)) {
      throw new SheetsError('This is not a ChaseCard Sheet, or its tabs or column headings were changed. Choose a Sheet created by ChaseCard.', 'schema');
    }
    if (values.length > MAX_ROWS) throw new SheetsError('This Sheet has too many rows for ChaseCard. Start a new one.', 'limit');
    tables[title] = values.slice(1);
  }
  const message = tables.Settings.findIndex(([key]) => key === 'message');
  if (Object.fromEntries(tables.Settings).schema !== WORKBOOK_VERSION) throw new SheetsError('This Sheet uses an unsupported ChaseCard format.', 'schema');
  const cards = [], rows = new Map(), unreadable = [];
  for (const [index, values] of tables.Cards.entries()) {
    const raw = Object.fromEntries(COLUMNS.map(([key], column) => [key, values[column]]));
    if (!String(raw.name ?? '').trim()) continue;
    [raw.finish, raw.stamp = ''] = String(raw.finish ?? '').split('·');
    let readable = true;
    for (const key of MONEY) { raw[key] = toCents(raw[key]); if (Number.isNaN(raw[key])) { raw[key] = null; readable = false; } }
    if (raw.quantity !== undefined && raw.quantity !== '' && !(Number.isInteger(Number(raw.quantity)) && Number(raw.quantity) > 0)) readable = false;
    if (!readable) unreadable.push(index + 2);
    // Rows typed or copied in Google Sheets have no ID of their own. They get one when first saved here.
    if (!uuidPattern.test(raw.id || '') || rows.has(raw.id)) raw.id = `row-${index + 2}`;
    const card = normalizeCard(raw);
    cards.push(card); rows.set(card.id, index + 1);
  }
  const history = [], historyRows = new Map();
  for (const [index, values] of tables['Value history'].entries()) {
    const date = toDate(values[0]), numbers = values.slice(1, 5).map(Number);
    if (!date || numbers.length < 4 || !numbers.every(Number.isFinite)) continue;
    history.push({ date, held: numbers[0], cost: Math.round(numbers[1] * 100), value: Math.round(numbers[2] * 100), realized: Math.round(numbers[3] * 100) });
    historyRows.set(date, index + 1);
  }
  const refunds = [], refundRows = new Map(), badRefunds = [];
  for (const [index, values] of tables.Refunds.entries()) {
    if (!values.some(value => String(value ?? '').trim())) continue;
    const refund = normalizeRefund({ date: values[0], amount: toCents(values[1]), note: values[2], id: uuidPattern.test(values[3] || '') && !refundRows.has(values[3]) ? values[3] : `row-${index + 2}` });
    if (!refund) { badRefunds.push(index + 2); continue; }
    refunds.push(refund); refundRows.set(refund.id, index + 1);
  }
  const cardWarning = unreadable.length ? `Some amounts or quantities on Cards row${unreadable.length > 1 ? 's' : ''} ${unreadable.slice(0, 8).join(', ')}${unreadable.length > 8 ? '…' : ''} are not valid numbers, so they are not counted. Fix them in Google Sheets, then refresh.` : '';
  const refundWarning = badRefunds.length ? `Refunds row${badRefunds.length > 1 ? 's' : ''} ${badRefunds.slice(0, 8).join(', ')} ${badRefunds.length > 1 ? 'have' : 'has'} no valid amount, so ${badRefunds.length > 1 ? 'they are' : 'it is'} not counted.` : '';
  const warning = [cardWarning, refundWarning].filter(Boolean).join(' ');
  return { id: metadata.spreadsheetId, name: metadata.properties.title, tabs, message: String(tables.Settings[message]?.[1] ?? ''), messageRow: message < 0 ? null : message + 1, missingRefunds, refunds, refundRows, refundCount: tables.Refunds.length, cards, rows, rowCount: tables.Cards.length, history: history.sort((a, b) => a.date.localeCompare(b.date)), historyRows, warning };
}

/**
 * Plan changes against a freshly loaded workbook. Each change is { base, card }:
 * no base adds a card, no card deletes it. `base` is the version the person was looking at.
 * Changes to refunds are { base, refund } and work the same way, but are only added or deleted.
 */
export function planChanges(workbook, changes, date) {
  const refundRequests = planRefunds(workbook, changes.filter(change => 'refund' in change));
  changes = changes.filter(change => !('refund' in change));
  const sheetId = workbook.tabs.Cards, updates = [], added = [], deleted = [];
  let cards = [...workbook.cards];
  // Where each card is in the list, so changing thousands at once stays quick.
  const places = new Map(cards.map((card, index) => [card.id, index])), find = id => cards[places.get(id)];
  const conflict = name => new SheetsError(`“${name}” changed in the Sheet or on another device. Refresh your cards and try again.`, 'conflict');
  for (const { base, card } of changes) {
    if (card) {
      const errors = validateCard(card);
      if (errors.length) throw new SheetsError(errors.join(' '), 'validation');
    }
    const id = base?.id || card.id, current = find(id);
    if (!current) {
      // Already deleted by an earlier attempt whose reply was lost.
      if (!card) continue;
      // A row typed in the Sheet gets its permanent ID on first save, so a retry finds it there.
      if (find(card.id) && sameCard(find(card.id), card)) continue;
      if (base) throw conflict(base.name);
      if (!uuidPattern.test(card.id)) throw new SheetsError('Invalid card record.', 'validation');
      added.push(cardRow(card)); places.set(card.id, cards.push(card) - 1);
      continue;
    }
    if (card && current.id === card.id && sameCard(current, card)) continue;
    if (!base || !sameCard(current, base)) throw conflict(current.name);
    const index = workbook.rows.get(id);
    if (!card) { deleted.push(index); cards[places.get(id)] = null; places.delete(id); continue; }
    if (!uuidPattern.test(card.id)) throw new SheetsError('Invalid card record.', 'validation');
    updates.push(writeRow(sheetId, cardRow(card), index));
    const place = places.get(id);
    cards[place] = card; places.delete(id); places.set(card.id, place);
  }
  if (workbook.rowCount + added.length >= MAX_ROWS) throw new SheetsError('This Sheet is full. Start a new one.', 'limit');
  if (!updates.length && !added.length && !deleted.length) return refundRequests;
  cards = cards.filter(Boolean);
  const today = snapshot(cards, date);
  return [
    ...updates,
    ...(added.length ? [{ appendCells: { sheetId, rows: added, fields: 'userEnteredValue' } }] : []),
    writeRow(workbook.tabs['Value history'], row([today.date, today.held, today.cost / 100, today.value / 100, today.realized / 100]), workbook.historyRows.get(today.date) ?? null),
    // Bottom to top, so earlier deletions never shift the rows still to be deleted.
    ...deleted.sort((a, b) => b - a).map(index => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: index, endIndex: index + 1 } } })),
    ...refundRequests,
  ];
}
function planRefunds(workbook, changes) {
  const sheetId = workbook.tabs.Refunds, added = [], deleted = [];
  for (const { base, refund } of changes) {
    const id = (refund || base).id, current = workbook.refunds.find(item => item.id === id);
    if (refund) {
      if (current) continue;
      if (!normalizeRefund(refund) || !uuidPattern.test(id)) throw new SheetsError('Enter the refund amount.', 'validation');
      added.push(refundRow(refund));
    } else if (current) {
      if (!sameRefund(current, base)) throw new SheetsError('That refund changed in the Sheet or on another device. Refresh your cards and try again.', 'conflict');
      deleted.push(workbook.refundRows.get(id));
    }
  }
  if (workbook.refundCount + added.length >= MAX_ROWS) throw new SheetsError('The Refunds tab is full.', 'limit');
  return [
    ...(added.length ? [{ appendCells: { sheetId, rows: added, fields: 'userEnteredValue' } }] : []),
    ...deleted.sort((a, b) => b - a).map(index => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: index, endIndex: index + 1 } } })),
  ];
}

export class CardSheets {
  constructor({ token, expiresAt, fetcher = globalThis.fetch }) { this.token = token; this.expiresAt = expiresAt; this.fetcher = fetcher.bind(globalThis); this.controller = new AbortController(); }
  disconnect() { this.token = null; this.controller.abort(); }
  async request(url, options) {
    const response = await this.send(url, options);
    return response.status === 204 ? {} : response.json();
  }
  async send(url, options = {}) {
    if (!this.token || Date.now() >= this.expiresAt) throw new SheetsError('Your Google connection expired. Reconnect to continue.', 'expired');
    const target = new URL(url);
    if (!['https://sheets.googleapis.com', 'https://www.googleapis.com', 'https://openidconnect.googleapis.com'].includes(target.origin)) throw new SheetsError('Invalid Google API address.', 'validation');
    let response;
    try {
      response = await this.fetcher(target.href, { ...options, signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(25000)]), cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers, Authorization: `Bearer ${this.token}` } });
    } catch {
      if (this.controller.signal.aborted) throw new SheetsError('Google disconnected.', 'disconnected');
      throw new SheetsError('Google could not be reached. Check your connection and try again.', 'network');
    }
    if (!response.ok) {
      if (response.status === 401) { this.token = null; throw new SheetsError('Your Google connection expired. Reconnect to continue.', 'expired'); }
      if ([403, 404].includes(response.status)) throw new SheetsError('This account cannot access that Sheet. Check its sharing permissions and choose it through Google again.', 'permission');
      if (response.status === 429) throw new SheetsError('Google is busy. Wait a moment, then try again.', 'busy');
      throw new SheetsError('Google could not finish this action. Please try again.', 'google');
    }
    return response;
  }
  async user() {
    const user = await this.request('https://openidconnect.googleapis.com/v1/userinfo');
    if (!user.sub || user.email_verified !== true) throw new SheetsError('Google could not verify this account.', 'permission');
    return { id: user.sub, email: user.email };
  }
  async privateFile(id) {
    if (!idPattern.test(id)) throw new SheetsError('Invalid Sheet ID.', 'validation');
    const [file, permissions] = await Promise.all([this.request(`${DRIVE}/${id}?fields=id,name,mimeType,trashed,capabilities(canEdit)`), this.sharing(id)]);
    return requirePrivateFile(file, permissions);
  }
  async sharing(id) {
    const permissions = [];
    let pageToken;
    do {
      const query = new URLSearchParams({ fields: 'permissions(type,role,view),nextPageToken', includePermissionsForView: 'published', pageSize: '100', ...(pageToken ? { pageToken } : {}) });
      const page = await this.request(`${DRIVE}/${id}/permissions?${query}`);
      permissions.push(...(page.permissions || [])); pageToken = page.nextPageToken;
    } while (pageToken);
    return permissions;
  }
  async list() {
    const query = new URLSearchParams({ q: `trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet' and appProperties has { key='chaseCard' and value='${WORKBOOK_VERSION}' }`, fields: 'files(id,name),nextPageToken', pageSize: '100' });
    const files = [];
    let page;
    do {
      page = await this.request(`${DRIVE}?${query}`);
      files.push(...(page.files || []));
      if (page.nextPageToken) query.set('pageToken', page.nextPageToken);
    } while (page.nextPageToken);
    return files;
  }
  async load(id) {
    // A Sheet already opened here is read while its sharing is checked. Nothing read is used unless the check passes.
    const early = this.known === id ? this.read(id) : null;
    early?.catch(() => {});
    await this.privateFile(id);
    const workbook = await (early || this.read(id));
    if (!workbook.missingRefunds) return workbook;
    // Adds a tab and a status choice. Existing rows are not touched.
    try { await this.batch(id, upgradeRequests(workbook.tabs)); }
    catch (error) {
      // Another tab or device may have added it first.
      const latest = await this.read(id);
      if (latest.missingRefunds) throw error;
      return latest;
    }
    return this.read(id);
  }
  /** Open a Sheet the person just picked. If it cannot be used, the Sheet already open is left alone. */
  async pick(id) {
    try { return await this.load(id); }
    catch (error) {
      if (error.code === 'schema') throw new SheetsError('That Sheet was not made by ChaseCard. To bring its cards in, open your ChaseCard Sheet, then use Sheet → Manage connection → Copy cards from another Sheet.', 'schema');
      throw ['permission', 'privacy'].includes(error.code) ? new SheetsError(error.message, 'file') : error;
    }
  }
  async read(id) {
    const about = this.request(`${SHEETS}/${id}?fields=spreadsheetId,properties(title),sheets(properties(sheetId,title))`);
    const values = titles => {
      const query = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
      for (const title of titles) query.append('ranges', `'${title}'!A1:${RANGES[title]}`);
      return this.request(`${SHEETS}/${id}/values:batchGet?${query}`);
    };
    const titles = Object.keys(TABLES);
    // The tabs of a Sheet already opened here are known, so both requests can go at once. If a tab has since gone, the check below says so.
    const early = this.known === id ? values(titles) : null;
    early?.catch(() => {});
    const metadata = await about, has = title => metadata.sheets.some(sheet => sheet.properties.title === title);
    if (titles.some(title => title !== 'Refunds' && !has(title))) throw new SheetsError('This is not a ChaseCard Sheet. Choose a Sheet created by ChaseCard.', 'schema');
    const workbook = parseWorkbook(metadata, (await (has('Refunds') && early || values(titles.filter(has)))).valueRanges || []);
    if (!workbook.missingRefunds) this.known = id;
    return workbook;
  }
  async create(name) {
    if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new SheetsError('Enter a Sheet name (up to 100 characters).', 'validation');
    // Drive creates the file in My Drive, outside any shared folder. No sharing permission is added.
    const file = await this.request(`${DRIVE}?fields=id`, { method: 'POST', body: JSON.stringify({ name: name.trim(), mimeType: 'application/vnd.google-apps.spreadsheet' }) });
    await this.privateFile(file.id);
    const metadata = await this.request(`${SHEETS}/${file.id}?fields=sheets(properties(sheetId,title))`);
    await this.batch(file.id, createRequests(metadata.sheets?.[0]?.properties.sheetId ?? 0));
    // Mark it only once complete, so a half-made Sheet is never offered later.
    await this.request(`${DRIVE}/${file.id}?fields=id`, { method: 'PATCH', body: JSON.stringify({ appProperties: { chaseCard: WORKBOOK_VERSION } }) });
    return this.load(file.id);
  }
  batch(id, requests) { return this.request(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) }); }
  /** Read every tab of another Sheet. It is only read, and a problem with it never affects this connection. */
  async readOther(id) {
    if (!idPattern.test(id)) throw new SheetsError('Invalid Sheet ID.', 'validation');
    try {
      const file = await this.request(`${DRIVE}/${id}?fields=mimeType`);
      if (file.mimeType !== 'application/vnd.google-apps.spreadsheet') throw new SheetsError('That is an Excel file. Open it in Google Sheets, choose File → Save as Google Sheets, then pick the new copy.', 'file');
      const { sheets } = await this.request(`${SHEETS}/${id}?fields=sheets(properties(title,sheetType))`);
      const titles = sheets.map(sheet => sheet.properties).filter(tab => !tab.sheetType || tab.sheetType === 'GRID').map(tab => tab.title);
      const query = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
      for (const title of titles) query.append('ranges', `'${title.replaceAll("'", "''")}'`);
      const { valueRanges = [] } = await this.request(`${SHEETS}/${id}/values:batchGet?${query}`);
      return titles.map((title, index) => ({ title, values: valueRanges[index]?.values || [] }));
    } catch (error) { throw error.code === 'permission' ? new SheetsError('That Sheet could not be opened. Choose it again.', 'file') : error; }
  }
  async saveMessage(id, message) {
    const workbook = await this.load(id);
    if (workbook.message !== message) await this.batch(id, [writeRow(workbook.tabs.Settings, row(['message', message]), workbook.messageRow)]);
    return this.read(id);
  }
  /** Photos are private files in the person's own Drive. A problem with one never affects the Sheet connection. */
  async photoFolder() {
    if (this.folder) return this.folder;
    const query = new URLSearchParams({ q: "trashed = false and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='chaseCard' and value='photos' }", fields: 'files(id)', pageSize: '1' });
    const found = (await this.request(`${DRIVE}?${query}`)).files?.[0];
    const folder = found || await this.request(`${DRIVE}?fields=id`, { method: 'POST', body: JSON.stringify({ name: 'ChaseCard photos', mimeType: 'application/vnd.google-apps.folder', appProperties: { chaseCard: 'photos' } }) });
    return this.folder = folder.id;
  }
  async addPhoto(blob, name) {
    try {
      const metadata = { name: `${name.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 100) || 'Card'}.jpg`, mimeType: 'image/jpeg', parents: [await this.photoFolder()] };
      const boundary = `chasecard-${crypto.randomUUID()}`;
      const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`, blob, `\r\n--${boundary}--`]);
      const file = await this.request(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', body, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` } });
      if (!idPattern.test(file.id || '')) throw new SheetsError('Google did not save the photo. Please try again.', 'photo');
      return `drive:${file.id}`;
    } catch (error) {
      this.folder = null;
      throw error.code === 'permission' ? new SheetsError('Google could not save the photo. Your Drive may be full. The card has not been saved yet.', 'photo') : error;
    }
  }
  async photo(image) { return (await this.send(`${DRIVE}/${image.slice(6)}?alt=media`)).blob(); }
  async save(id, changes) {
    const requests = planChanges(await this.load(id), changes);
    if (requests.length) await this.batch(id, requests);
    // Sharing was checked just before writing, so only the saved rows are read back.
    return this.read(id);
  }
}

const headerStyle = sheetId => ({ repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true }, wrapStrategy: 'WRAP', verticalAlignment: 'MIDDLE', backgroundColor: { red: 0.88, green: 0.94, blue: 0.91 } } }, fields: 'userEnteredFormat' } });
const column = (sheetId, index) => ({ sheetId, startRowIndex: 1, startColumnIndex: index, endColumnIndex: index + 1 });
const statusChoices = sheetId => ({ setDataValidation: { range: column(sheetId, COLUMNS.findIndex(([key]) => key === 'status')), rule: { condition: { type: 'ONE_OF_LIST', values: STATUSES.map(userEnteredValue => ({ userEnteredValue })) }, showCustomUi: true, strict: true } } });
const refundFormat = sheetId => [
  { repeatCell: { range: column(sheetId, 1), cell: { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0.00' } } }, fields: 'userEnteredFormat.numberFormat' } },
  { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 2, endIndex: 3 }, properties: { pixelSize: 260 }, fields: 'pixelSize' } },
  { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 3, endIndex: 4 }, properties: { hiddenByUser: true }, fields: 'hiddenByUser' } },
];
export function upgradeRequests(tabs) {
  const sheetId = Math.max(...Object.values(tabs)) + 1, header = TABLES.Refunds;
  return [{ addSheet: { properties: { sheetId, title: 'Refunds', gridProperties: { rowCount: 1000, columnCount: header.length, frozenRowCount: 1 } } } },
    writeRow(sheetId, row(header), 0), headerStyle(sheetId), ...refundFormat(sheetId), statusChoices(tabs.Cards)];
}

export function createRequests(firstSheetId) {
  const ids = Object.fromEntries(Object.keys(TABLES).map((title, index) => [title, index ? firstSheetId + 100 + index : firstSheetId]));
  const requests = [];
  for (const [title, header] of Object.entries(TABLES)) {
    const sheetId = ids[title], gridProperties = { rowCount: 1000, columnCount: header.length, frozenRowCount: 1, ...(title === 'Cards' ? { frozenColumnCount: 1 } : {}) };
    requests.push(title === 'Cards'
      ? { updateSheetProperties: { properties: { sheetId, title, gridProperties }, fields: 'title,gridProperties(rowCount,columnCount,frozenRowCount,frozenColumnCount)' } }
      : { addSheet: { properties: { sheetId, title, gridProperties } } });
    requests.push(writeRow(sheetId, row(header), 0));
    requests.push(headerStyle(sheetId));
  }
  requests.push(writeRow(ids.Settings, row(['schema', WORKBOOK_VERSION]), 1), ...refundFormat(ids.Refunds));
  const sheetId = ids.Cards;
  for (const [index, [key, , pixelSize]] of COLUMNS.entries()) {
    const hidden = ['cardId', 'image', 'id'].includes(key);
    requests.push({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: index, endIndex: index + 1 }, properties: { pixelSize, hiddenByUser: hidden }, fields: 'pixelSize,hiddenByUser' } });
    const pattern = MONEY.includes(key) || key === 'total' ? '#,##0.00' : key === 'profit' ? '#,##0.00;(#,##0.00)' : key === 'roi' ? '0.0%' : '';
    if (pattern) requests.push({ repeatCell: { range: column(sheetId, index), cell: { userEnteredFormat: { numberFormat: { type: key === 'roi' ? 'PERCENT' : 'NUMBER', pattern } } }, fields: 'userEnteredFormat.numberFormat' } });
  }
  requests.push(statusChoices(sheetId));
  return requests;
}
