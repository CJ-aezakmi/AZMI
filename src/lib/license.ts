// Лицензии: ключ проверяет сервер aezakmi.app, приложение хранит токен устройства
// и снимок состояния для работы без сети в пределах льготного периода.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentVersion } from './updater';

export interface ServerLicense {
  key: string;
  plan: { id: string; name: string } | null;
  state: 'active' | 'expired' | 'revoked' | 'pending';
  lifetime: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  secondsLeft: number | null;
  /** 0 — без лимита */
  deviceLimit: number;
  devices: number;
  /** Коды возможностей тарифа (см. lib/caps.ts); нет поля — без ограничений */
  caps?: string[];
  /** Сообщение от администратора владельцу ключа */
  message?: string;
}

export interface LicenseInfo extends ServerLicense {
  isValid: boolean;
  /** Сервер недоступен, работаем по сохранённому снимку */
  offline: boolean;
  lastCheckedAt: string;
  activatedAt: string;
}

interface StoredLicense {
  key: string;
  token: string;
  license: ServerLicense;
  activatedAt: string;
  lastCheckedAt: string;
  offlineGraceDays: number;
  deviceId: string;
}

interface LegacyLicense {
  key: string;
  activatedAt: string;
  expiresAt: string;
}

export interface DeviceIdentity {
  id: string;
  name: string;
  os: string;
}

export class LicenseError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

const STORAGE_KEY = 'aezakmi_license_v2';
const LEGACY_KEY = 'aezakmi_license';
export const LICENSE_CHANGED_EVENT = 'aezakmi-license-changed';
export const SITE_URL = 'https://aezakmi.app';

let lastError: string | null = null;
let deviceCache: DeviceIdentity | null = null;

/** Причина, по которой лицензия перестала действовать — для окна активации */
export function getLastLicenseError(): string | null {
  return lastError;
}

// ─── Транспорт ────────────────────────────────────────────────────────────

interface ApiResponse {
  status: number;
  body: any;
}

export async function licenseApi(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, token?: string | null): Promise<ApiResponse> {
  try {
    return await invoke<ApiResponse>('aezakmi_api_request', {
      method,
      path,
      token: token ?? null,
      jsonBody: body ?? null,
      appVersion: getCurrentVersion(),
    });
  } catch (err) {
    const message = typeof err === 'string' ? err : (err as Error)?.message || 'Нет связи с сервером';
    throw new LicenseError('network', message);
  }
}

function errorFrom(response: ApiResponse): LicenseError {
  const code = response.body?.error || `http_${response.status}`;
  const message = response.body?.message || `Ошибка сервера (HTTP ${response.status})`;
  return new LicenseError(code, message, response.status);
}

export async function getDeviceIdentity(): Promise<DeviceIdentity> {
  if (deviceCache) return deviceCache;
  try {
    deviceCache = await invoke<DeviceIdentity>('get_device_identity');
  } catch {
    // Dev в браузере без Tauri: стабильный id в localStorage
    let id = localStorage.getItem('aezakmi_device_id');
    if (!id) {
      id = `web-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      localStorage.setItem('aezakmi_device_id', id);
    }
    deviceCache = { id, name: 'Browser', os: navigator.platform || 'web' };
  }
  return deviceCache;
}

// ─── Хранилище ────────────────────────────────────────────────────────────

export function getStoredLicense(): StoredLicense | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredLicense) : null;
  } catch {
    return null;
  }
}

export function getAppToken(): string | null {
  return getStoredLicense()?.token ?? null;
}

function store(data: StoredLicense | null): void {
  if (data) localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  else localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new CustomEvent(LICENSE_CHANGED_EVENT));
}

function readLegacy(): LegacyLicense | null {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LegacyLicense>;
    return parsed.key && parsed.expiresAt ? (parsed as LegacyLicense) : null;
  } catch {
    return null;
  }
}

function toInfo(stored: StoredLicense, offline: boolean): LicenseInfo {
  const lic = stored.license;
  // Остаток считаем от даты окончания, а не от сохранённого secondsLeft
  const secondsLeft = lic.lifetime || !lic.expiresAt ? null : Math.max(0, Math.floor((Date.parse(lic.expiresAt) - Date.now()) / 1000));
  const expiredLocally = secondsLeft === 0;
  return {
    ...lic,
    secondsLeft,
    state: expiredLocally && lic.state === 'active' ? 'expired' : lic.state,
    isValid: lic.state === 'active' && !expiredLocally,
    offline,
    lastCheckedAt: stored.lastCheckedAt,
    activatedAt: stored.activatedAt,
  };
}

function saveServerState(stored: StoredLicense, body: any): StoredLicense {
  const next: StoredLicense = {
    ...stored,
    token: body.token || stored.token,
    license: body.license,
    lastCheckedAt: new Date().toISOString(),
    offlineGraceDays: body.offlineGraceDays ?? stored.offlineGraceDays ?? 3,
  };
  store(next);
  return next;
}

// ─── Основные операции ────────────────────────────────────────────────────

/**
 * Активация ключа на этом устройстве. `legacy` — данные старой локальной лицензии
 * (версии до 3.5.0), чтобы сервер принял ключ, выпущенный до появления сервера.
 */
export async function activateLicense(
  key: string,
  legacy?: { activatedAt?: string; expiresAt?: string },
): Promise<{ success: boolean; message: string; license?: LicenseInfo; code?: string }> {
  const device = await getDeviceIdentity();
  let response: ApiResponse;
  try {
    response = await licenseApi('POST', '/api/app/activate', {
      key: key.trim(),
      device: { id: device.id, name: device.name, os: device.os, appVersion: getCurrentVersion() },
      legacy,
    });
  } catch (err) {
    return { success: false, message: (err as Error).message, code: 'network' };
  }
  // Парковочная страница, captive portal или прокси могут ответить 200 без JSON — это не успех
  if (response.status !== 200 || !response.body?.license?.key || !response.body?.token) {
    const error = response.status === 200 ? new LicenseError('bad_response', 'Сервер лицензий ответил неожиданно. Проверьте подключение и попробуйте позже.') : errorFrom(response);
    return { success: false, message: error.message, code: error.code };
  }
  const now = new Date().toISOString();
  const stored = saveServerState(
    { key: response.body.license.key, token: response.body.token, license: response.body.license, activatedAt: now, lastCheckedAt: now, offlineGraceDays: 3, deviceId: device.id },
    response.body,
  );
  localStorage.removeItem(LEGACY_KEY);
  lastError = null;
  const info = toInfo(stored, false);
  const until = info.lifetime ? 'бессрочно' : info.expiresAt ? `до ${new Date(info.expiresAt).toLocaleDateString('ru-RU')}` : '';
  return { success: true, message: `Лицензия ${info.plan?.name || ''} активирована ${until}`.replace(/\s+/g, ' ').trim(), license: info };
}

/**
 * Проверка при запуске. Спрашивает сервер; без сети работает по снимку,
 * пока не вышел льготный период и не истёк срок самого ключа.
 */
export async function checkLicense(): Promise<LicenseInfo | null> {
  const stored = getStoredLicense();

  if (!stored) {
    // Перенос лицензии из версий до 3.5.0
    const legacy = readLegacy();
    if (!legacy) return null;
    if (Date.parse(legacy.expiresAt) <= Date.now()) {
      localStorage.removeItem(LEGACY_KEY);
      lastError = 'Срок действия прежней лицензии истёк';
      return null;
    }
    const result = await activateLicense(legacy.key, { activatedAt: legacy.activatedAt, expiresAt: legacy.expiresAt });
    if (result.success && result.license) return result.license;
    if (result.code === 'network' || result.code === 'bad_response') {
      // Нет сети в момент обновления — не запираем пользователя, ключ у него ещё действует локально
      return {
        key: legacy.key, plan: null, state: 'active', lifetime: false, startsAt: legacy.activatedAt, expiresAt: legacy.expiresAt,
        secondsLeft: Math.floor((Date.parse(legacy.expiresAt) - Date.now()) / 1000), deviceLimit: 1, devices: 1,
        isValid: true, offline: true, lastCheckedAt: legacy.activatedAt, activatedAt: legacy.activatedAt,
      };
    }
    localStorage.removeItem(LEGACY_KEY);
    lastError = result.message;
    return null;
  }

  let response: ApiResponse;
  try {
    response = await licenseApi('GET', '/api/app/license', undefined, stored.token);
  } catch {
    // Офлайн: льготный период от последней успешной проверки
    const graceMs = (stored.offlineGraceDays || 3) * 86_400_000;
    const info = toInfo(stored, true);
    if (Date.now() - Date.parse(stored.lastCheckedAt) > graceMs) {
      lastError = 'Нет связи с сервером лицензий дольше льготного периода. Подключитесь к интернету.';
      return { ...info, isValid: false };
    }
    if (!info.isValid) lastError = 'Срок действия ключа истёк';
    return info;
  }

  if (response.status === 200) {
    if (!response.body?.license?.key) {
      // 200, но не наш ответ (парковка домена, captive portal) — считаем временным сбоем
      return toInfo(stored, true);
    }
    lastError = null;
    return toInfo(saveServerState(stored, response.body), false);
  }

  // Сервер ответил отказом: ключ истёк/отозван, устройство отключено или токен протух
  const error = errorFrom(response);
  if (response.status === 401 || response.status === 403) {
    lastError = error.message;
    store(null);
    return null;
  }
  // 5xx и прочее — считаем временным сбоем, работаем по снимку
  return toInfo(stored, true);
}

/** Отвязать это устройство от ключа (освобождает слот) и забыть лицензию локально */
export async function deactivateLicense(): Promise<void> {
  const stored = getStoredLicense();
  if (stored) {
    try {
      await licenseApi('POST', '/api/app/deactivate', {}, stored.token);
    } catch {
      /* без сети слот останется занятым — его можно отключить в кабинете */
    }
  }
  lastError = null;
  store(null);
}

/** Просто забыть лицензию локально (например, при ошибке сервера) */
export function clearLicense(): void {
  store(null);
}

export function getRemainingTime(license: Pick<LicenseInfo, 'expiresAt' | 'lifetime'>): string {
  if (license.lifetime || !license.expiresAt) return 'бессрочно';
  const diff = Date.parse(license.expiresAt) - Date.now();
  if (diff <= 0) return 'Истекла';
  const days = Math.floor(diff / 86_400_000);
  const hours = Math.floor((diff % 86_400_000) / 3_600_000);
  return days > 0 ? `${days} дн. ${hours} ч.` : `${hours} ч.`;
}
