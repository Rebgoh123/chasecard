import { sessionStore } from 'sheet-connect';
import { normalizeCard, normalizeRefund } from './cards.mjs';

const KEY = 'chasecard-device-v1';
const session = sessionStore('chasecard-google-tab-v1');
const account = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value);
const fileId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{10,200}$/.test(value);

export const loadSession = (clientId, storage) => session.load(clientId, { storage });
export const saveSession = (value, clientId, storage) => session.save(value, clientId, { storage });
export const clearSession = storage => session.clear(storage);

const historyEntry = entry => /^\d{4}-\d{2}-\d{2}$/.test(entry?.date || '') && ['held', 'cost', 'value', 'realized'].every(key => Number.isFinite(entry[key]));
/** Cards kept only in this browser, plus which Sheet to reopen. Cards from a Sheet are never copied here. */
export function loadDevice(storage) {
  const empty = { cards: [], refunds: [], history: [], message: '', accountId: null, workbookId: null, workbookName: '' };
  try {
    storage ??= globalThis.localStorage;
    const saved = JSON.parse(storage.getItem(KEY));
    if (saved?.version !== 1) return empty;
    const workbookId = account(saved.accountId) && fileId(saved.workbookId) ? saved.workbookId : null;
    return { cards: (saved.cards || []).map(normalizeCard).filter(card => card?.id), refunds: (saved.refunds || []).map(normalizeRefund).filter(refund => refund?.id), history: (saved.history || []).filter(historyEntry), message: typeof saved.message === 'string' ? saved.message.slice(0, 1000) : '',
      accountId: workbookId ? saved.accountId : null, workbookId, workbookName: workbookId ? String(saved.workbookName || '').slice(0, 500) : '' };
  } catch { return empty; }
}
export function saveDevice(value, storage) {
  try { (storage ?? globalThis.localStorage).setItem(KEY, JSON.stringify({ ...value, version: 1 })); return true; } catch { return false; }
}
