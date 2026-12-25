import { normalizeCard, normalizeRefund } from './cards.mjs';

const KEY = 'chasecard-device-v1';
const SESSION_KEY = 'chasecard-google-tab-v1';
const MAX_SESSION_MS = 60 * 60 * 1000;
const account = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value);
const fileId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{10,200}$/.test(value);

function validSession(value, clientId) {
  const now = Date.now();
  return value?.version === 1 && !!clientId && value.clientId === clientId && account(value.accountId) &&
    typeof value.token === 'string' && /^[a-zA-Z0-9._~+/-]{1,8192}={0,2}$/.test(value.token) &&
    Number.isFinite(value.expiresAt) && value.expiresAt > now && value.expiresAt <= now + MAX_SESSION_MS;
}
export function loadSession(clientId, storage = globalThis.sessionStorage) {
  try {
    const value = JSON.parse(storage.getItem(SESSION_KEY));
    if (validSession(value, clientId)) return { token: value.token, expiresAt: value.expiresAt, accountId: value.accountId };
  } catch { /* Fall through and remove it. */ }
  clearSession(storage);
  return null;
}
export function saveSession({ token, expiresAt, accountId }, clientId, storage = globalThis.sessionStorage) {
  try {
    const value = { version: 1, clientId, accountId, token, expiresAt: Math.min(expiresAt, Date.now() + MAX_SESSION_MS) };
    if (!validSession(value, clientId)) return false;
    storage.setItem(SESSION_KEY, JSON.stringify(value));
    return true;
  } catch { return false; }
}
export function clearSession(storage = globalThis.sessionStorage) { try { storage.removeItem(SESSION_KEY); } catch { /* Storage is blocked. */ } }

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
