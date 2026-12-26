/** An in-memory stand-in for the parts of Google Drive and Sheets that ChaseCard calls. */
export class FakeGoogle {
  constructor() { this.tabs = []; this.title = ''; this.marked = false; this.permissions = [{ type: 'user', role: 'owner' }]; this.writes = 0; this.id = 'sheet-1234567890'; this.folder = null; this.photos = new Map(); }
  tab(title) { return this.tabs.find(tab => tab.title === title); }
  evaluate(tab, index) {
    const value = (tab.rows[index] || []).map(cell => cell?.formulaValue ? this.formula(cell.formulaValue, tab.rows[index]) : cell?.numberValue ?? cell?.stringValue ?? '');
    while (value.length && value.at(-1) === '') value.pop();
    return value;
  }
  // Works out the three row formulas from the same columns they name.
  formula(source, row) {
    const n = letter => row[letter.charCodeAt(0) - 65]?.numberValue ?? 0, total = n('C') + n('D') + n('E'), sold = row[9]?.stringValue === 'Sold' && row[7];
    if (source.startsWith('=INDEX($C')) return total;
    const gain = n('H') - n('I') - total;
    return !sold ? '' : source.includes('/') ? gain / total : gain;
  }
  apply(request) {
    const [[kind, body]] = Object.entries(request), by = id => this.tabs.find(tab => tab.id === id);
    if (kind === 'updateSheetProperties') Object.assign(by(body.properties.sheetId), { title: body.properties.title, columns: body.properties.gridProperties.columnCount });
    if (kind === 'appendDimension') by(body.sheetId).columns += body.length;
    if (kind === 'insertDimension') {
      const tab = by(body.range.sheetId), { startIndex } = body.range;
      if (startIndex >= tab.columns) throw new Error('Column is past the edge of the grid.');
      tab.columns++; for (const row of tab.rows) if (row.length > startIndex) row.splice(startIndex, 0, undefined);
    }
    if (kind === 'addSheet') this.tabs.push({ id: body.properties.sheetId, title: body.properties.title, columns: body.properties.gridProperties.columnCount, rows: [] });
    if (kind === 'updateCells') body.rows.forEach((row, offset) => { const { rows } = by(body.start.sheetId), index = body.start.rowIndex + offset, cells = rows[index] ||= []; row.values.forEach((cell, at) => { cells[body.start.columnIndex + at] = cell.userEnteredValue; }); });
    if (kind === 'appendCells') by(body.sheetId).rows.push(...body.rows.map(row => row.values.map(cell => cell.userEnteredValue)));
    if (kind === 'deleteDimension') by(body.range.sheetId).rows.splice(body.range.startIndex, body.range.endIndex - body.range.startIndex);
  }
  fetch = async (href, options = {}) => {
    const url = new URL(href), body = typeof options.body === 'string' && JSON.parse(options.body), json = value => new Response(JSON.stringify(value));
    if (url.host === 'openidconnect.googleapis.com') return json({ sub: '1234567890', email: 'sample@example.com', email_verified: true });
    if (url.pathname.endsWith('/permissions')) return json({ permissions: this.permissions });
    if (url.host === 'www.googleapis.com') {
      if (url.pathname.startsWith('/upload/')) {
        const id = `photo-${String(this.photos.size + 1).padStart(10, '0')}`, boundary = /boundary=(.+)/.exec(options.headers['Content-Type'])[1];
        const bytes = new Uint8Array(await options.body.arrayBuffer()), raw = new TextDecoder('latin1').decode(bytes), [, head] = raw.split(`--${boundary}`);
        const start = raw.indexOf('\r\n\r\n', raw.indexOf('Content-Type: image/jpeg')) + 4;
        this.photos.set(id, { ...JSON.parse(head.split('\r\n\r\n')[1]), blob: new Blob([bytes.slice(start, raw.lastIndexOf(`\r\n--${boundary}--`))], { type: 'image/jpeg' }) });
        return json({ id });
      }
      if (url.searchParams.get('alt') === 'media') { const photo = this.photos.get(url.pathname.split('/').pop()); return photo ? new Response(photo.blob) : new Response('', { status: 404 }); }
      if (body?.mimeType?.endsWith('.folder')) { this.folder = 'folder-1234567890'; return json({ id: this.folder }); }
      if (url.searchParams.get('q')?.includes('.folder')) return json({ files: this.folder ? [{ id: this.folder }] : [] });
      if (options.method === 'POST') { this.title = body.name; this.tabs = [{ id: 0, title: 'Sheet1', columns: 26, rows: [] }]; return json({ id: this.id }); }
      if (options.method === 'PATCH') { this.marked = true; return json({ id: this.id }); }
      if (url.searchParams.has('q')) return json({ files: this.marked ? [{ id: this.id, name: this.title }] : [] });
      return json({ id: this.id, name: this.title, mimeType: 'application/vnd.google-apps.spreadsheet', trashed: false, capabilities: { canEdit: true } });
    }
    if (url.pathname.endsWith(':batchUpdate')) { this.writes++; body.requests.forEach(request => this.apply(request)); return json({}); }
    if (url.pathname.endsWith('/values:batchGet')) return json({ valueRanges: url.searchParams.getAll('ranges').map(range => { const tab = this.tab(/'(.+)'/.exec(range)[1]), last = /:([A-Z]+)$/.exec(range)?.[1], width = last ? [...last].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) : tab.columns; if (width > tab.columns) throw new Error('Range exceeds grid limits.'); return { values: tab.rows.map((_, index) => this.evaluate(tab, index).slice(0, width)) }; }) });
    return json({ spreadsheetId: this.id, properties: { title: this.title }, sheets: this.tabs.map(tab => ({ properties: { sheetId: tab.id, title: tab.title, gridProperties: { rowCount: 1000, columnCount: tab.columns } } })) });
  };
}
