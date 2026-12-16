// Синхронизация данных между устройствами одного ключа.
//
// Локальные изменения собираются в очередь (diff по id), раз в пару секунд
// отправляются на сервер вместе с курсором; в ответ приходят изменения с других
// устройств. Конфликты решает сервер: побеждает более позднее updatedAt.
import { getAppToken, licenseApi, LICENSE_CHANGED_EVENT, clearLicense } from './license';

export type SyncCollection = 'profiles' | 'proxies' | 'folders' | 'cards';

export interface SyncChange {
  collection: SyncCollection;
  id: string;
  data?: unknown;
  updatedAt: string;
  deleted?: boolean;
}

export interface IncomingItem {
  collection: SyncCollection;
  id: string;
  data: any;
  updatedAt: string;
  deleted: boolean;
  seq: number;
}

interface SyncState {
  cursor: number;
  pending: Record<string, SyncChange>;
  lastSyncAt: string | null;
  lastError: string | null;
  /** Снимок карт (id → отпечаток), чтобы находить их изменения без React-состояния */
  cardsSnapshot: Record<string, string>;
}

export type ApplyIncoming = (collection: SyncCollection, items: IncomingItem[]) => void;

const STATE_KEY = 'aezakmi_sync_state';
const ENABLED_KEY = 'aezakmi_sync_enabled';
const CARDS_KEY = 'aezakmi_saved_cards';
export const SYNC_EVENT = 'aezakmi-sync';

/** Поля профиля, которые не стоит ни сравнивать, ни отправлять: меняются при каждом запуске */
const VOLATILE_PROFILE_FIELDS = new Set(['status', 'lastUsed', 'usageCount', 'cookieBotLastRun', 'updatedAt']);

let state: SyncState = loadState();
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<void> | null = null;

function loadState(): SyncState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) return { cursor: 0, pending: {}, lastSyncAt: null, lastError: null, cardsSnapshot: {}, ...JSON.parse(raw) };
  } catch {
    /* повреждённое состояние — начинаем заново */
  }
  return { cursor: 0, pending: {}, lastSyncAt: null, lastError: null, cardsSnapshot: {} };
}

function saveState(): void {
  localStorage.setItem(STATE_KEY, JSON.stringify(state));
  window.dispatchEvent(new CustomEvent(SYNC_EVENT));
}

export function isSyncEnabled(): boolean {
  return localStorage.getItem(ENABLED_KEY) !== 'false';
}

export function setSyncEnabled(enabled: boolean): void {
  localStorage.setItem(ENABLED_KEY, enabled ? 'true' : 'false');
  window.dispatchEvent(new CustomEvent(SYNC_EVENT));
}

export function getSyncStatus(): { lastSyncAt: string | null; pending: number; lastError: string | null; enabled: boolean; cursor: number } {
  return { lastSyncAt: state.lastSyncAt, pending: Object.keys(state.pending).length, lastError: state.lastError, enabled: isSyncEnabled(), cursor: state.cursor };
}

/** Сброс локального состояния синхронизации (при смене ключа) — данные остаются */
export function resetSyncState(): void {
  state = { cursor: 0, pending: {}, lastSyncAt: null, lastError: null, cardsSnapshot: {} };
  saveState();
}

// ─── Сбор изменений ──────────────────────────────────────────────────────

export function stripVolatile<T extends Record<string, any>>(item: T): Record<string, any> {
  const copy: Record<string, any> = {};
  for (const [key, value] of Object.entries(item)) {
    if (!VOLATILE_PROFILE_FIELDS.has(key)) copy[key] = value;
  }
  return copy;
}

function fingerprint(value: unknown): string {
  return JSON.stringify(value, Object.keys(value as object).sort());
}

/**
 * Сравнивает прошлое и новое состояние коллекции и ставит изменения в очередь.
 * Возвращает true, если что-то изменилось.
 */
export function recordChanges<T>(
  collection: SyncCollection,
  prev: T[],
  next: T[],
  idOf: (item: T) => string,
  toData: (item: T) => unknown = item => item,
): boolean {
  const prevMap = new Map(prev.map(item => [idOf(item), item]));
  const nextMap = new Map(next.map(item => [idOf(item), item]));
  const now = new Date().toISOString();
  let changed = false;

  for (const [id, item] of nextMap) {
    const before = prevMap.get(id);
    const data = toData(item);
    if (!before || fingerprint(toData(before)) !== fingerprint(data)) {
      state.pending[`${collection}:${id}`] = { collection, id, data, updatedAt: now };
      changed = true;
    }
  }
  for (const id of prevMap.keys()) {
    if (!nextMap.has(id)) {
      state.pending[`${collection}:${id}`] = { collection, id, updatedAt: now, deleted: true };
      changed = true;
    }
  }
  if (changed) saveState();
  return changed;
}

/** Карты автозаполнения живут только в localStorage — сравниваем со снимком прошлого цикла */
function collectCardChanges(): void {
  let cards: any[] = [];
  try {
    cards = JSON.parse(localStorage.getItem(CARDS_KEY) || '[]');
  } catch {
    return;
  }
  const now = new Date().toISOString();
  const seen: Record<string, string> = {};
  for (const card of cards) {
    const id = String(card?.['cc-number'] || '').replace(/\s+/g, '');
    if (!id) continue;
    const fp = fingerprint(card);
    seen[id] = fp;
    if (state.cardsSnapshot[id] !== fp) state.pending[`cards:${id}`] = { collection: 'cards', id, data: card, updatedAt: now };
  }
  for (const id of Object.keys(state.cardsSnapshot)) {
    if (!seen[id]) state.pending[`cards:${id}`] = { collection: 'cards', id, updatedAt: now, deleted: true };
  }
  state.cardsSnapshot = seen;
}

function applyIncomingCards(items: IncomingItem[]): void {
  let cards: any[] = [];
  try {
    cards = JSON.parse(localStorage.getItem(CARDS_KEY) || '[]');
  } catch {
    cards = [];
  }
  const byId = new Map<string, any>(cards.map(c => [String(c?.['cc-number'] || '').replace(/\s+/g, ''), c]));
  for (const item of items) {
    if (item.deleted) byId.delete(item.id);
    else byId.set(item.id, item.data);
  }
  const next = [...byId.values()];
  localStorage.setItem(CARDS_KEY, JSON.stringify(next));
  state.cardsSnapshot = Object.fromEntries(next.map(c => [String(c?.['cc-number'] || '').replace(/\s+/g, ''), fingerprint(c)]));
}

// ─── Обмен с сервером ────────────────────────────────────────────────────

/** Отложенная синхронизация: несколько быстрых правок уезжают одним запросом */
export function scheduleSync(apply: ApplyIncoming, delayMs = 2000): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    syncNow(apply).catch(() => {});
  }, delayMs);
}

export async function syncNow(apply: ApplyIncoming): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = doSync(apply).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function doSync(apply: ApplyIncoming): Promise<void> {
  const token = getAppToken();
  if (!token || !isSyncEnabled()) return;

  collectCardChanges();
  const changes = Object.values(state.pending);

  let response;
  try {
    response = await licenseApi('POST', '/api/app/sync', { since: state.cursor, changes: changes.slice(0, 500) }, token);
  } catch (err) {
    state.lastError = (err as Error).message;
    saveState();
    return;
  }

  if (response.status === 401 || response.status === 403) {
    // Ключ истёк, устройство отключили или токен протух — пусть проверка лицензии разберётся
    state.lastError = response.body?.message || 'Доступ к синхронизации закрыт';
    saveState();
    if (response.body?.error && ['key_expired', 'key_revoked', 'device_revoked', 'session_invalid'].includes(response.body.error)) {
      clearLicense();
    } else {
      window.dispatchEvent(new CustomEvent(LICENSE_CHANGED_EVENT));
    }
    return;
  }
  if (response.status !== 200) {
    state.lastError = response.body?.message || `Ошибка синхронизации (HTTP ${response.status})`;
    saveState();
    return;
  }

  // Отправленные изменения из очереди убираем: принятые записаны, отклонённые заменит серверная версия
  for (const change of changes.slice(0, 500)) delete state.pending[`${change.collection}:${change.id}`];

  const incoming = response.body.incoming as { items: IncomingItem[]; cursor: number; hasMore: boolean };
  let items = incoming.items;
  let cursor = incoming.cursor;
  let hasMore = incoming.hasMore;
  // Первая синхронизация на устройстве может быть большой — добираем страницами
  while (hasMore) {
    const page = await licenseApi('GET', `/api/app/sync?since=${cursor}&limit=1000`, undefined, token);
    if (page.status !== 200) break;
    items = items.concat(page.body.items);
    cursor = page.body.cursor;
    hasMore = page.body.hasMore;
  }

  const grouped: Record<SyncCollection, IncomingItem[]> = { profiles: [], proxies: [], folders: [], cards: [] };
  for (const item of items) {
    if (grouped[item.collection]) grouped[item.collection].push(item);
  }
  for (const collection of ['profiles', 'proxies', 'folders'] as const) {
    if (grouped[collection].length) apply(collection, grouped[collection]);
  }
  if (grouped.cards.length) applyIncomingCards(grouped.cards);

  state.cursor = cursor;
  state.lastSyncAt = new Date().toISOString();
  state.lastError = null;
  saveState();

  // Пока отправляли, могли появиться новые правки или осталась вторая порция
  if (Object.keys(state.pending).length > 0) scheduleSync(apply, 500);
}

/** Периодическая фоновая синхронизация, пока приложение открыто */
export function startSyncLoop(apply: ApplyIncoming, intervalMs = 60_000): () => void {
  const tick = () => {
    if (document.visibilityState === 'visible') syncNow(apply).catch(() => {});
  };
  const interval = setInterval(tick, intervalMs);
  const onFocus = () => tick();
  window.addEventListener('focus', onFocus);
  syncNow(apply).catch(() => {});
  return () => {
    clearInterval(interval);
    window.removeEventListener('focus', onFocus);
  };
}

/**
 * Слияние входящих элементов с локальным массивом: удалённые убираем,
 * новые добавляем, существующие заменяем, если серверная версия новее.
 */
export function mergeIncoming<T extends Record<string, any>>(
  local: T[],
  items: IncomingItem[],
  idOf: (item: T) => string,
  fromData: (data: any, existing: T | undefined) => T,
): T[] {
  const byId = new Map<string, T>(local.map(item => [idOf(item), item]));
  for (const item of items) {
    if (item.deleted) {
      byId.delete(item.id);
      continue;
    }
    const existing = byId.get(item.id);
    const localUpdated = existing ? String(existing.updatedAt || existing.createdAt || '') : '';
    if (!existing || localUpdated <= item.updatedAt) {
      byId.set(item.id, fromData(item.data, existing));
    }
  }
  return [...byId.values()];
}
