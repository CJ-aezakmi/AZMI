// Удалённая конфигурация приложения: объявления, флаги функций, минимальная версия.
// Меняется в админке на aezakmi.app и применяется без выпуска новой версии.
import { licenseApi } from './license';
import { getCurrentVersion } from './updater';

export interface RemoteConfig {
  announcement: { enabled: boolean; text: string; level: 'info' | 'warning' | 'danger'; url: string };
  supportTelegram: string;
  siteUrl: string;
  features: { cookieBot: boolean; proxyTest: boolean; psb: boolean; proxys: boolean; checklist: boolean };
  minAppVersion: string;
  updateMessage: string;
  maintenance: { enabled: boolean; text: string };
  updatedAt: string | null;
}

export const DEFAULT_REMOTE_CONFIG: RemoteConfig = {
  announcement: { enabled: false, text: '', level: 'info', url: '' },
  supportTelegram: 'Aezakmi_antidetect',
  siteUrl: 'https://aezakmi.app',
  features: { cookieBot: true, proxyTest: true, psb: true, proxys: true, checklist: true },
  minAppVersion: '',
  updateMessage: '',
  maintenance: { enabled: false, text: '' },
  updatedAt: null,
};

const STORAGE_KEY = 'aezakmi_remote_config';
export const REMOTE_CONFIG_EVENT = 'aezakmi-remote-config';

function merge(base: RemoteConfig, patch: Partial<RemoteConfig> | null | undefined): RemoteConfig {
  if (!patch) return base;
  return {
    ...base,
    ...patch,
    announcement: { ...base.announcement, ...(patch.announcement || {}) },
    features: { ...base.features, ...(patch.features || {}) },
    maintenance: { ...base.maintenance, ...(patch.maintenance || {}) },
  };
}

/** Последняя полученная конфигурация (или дефолт, если сервер ещё не отвечал) */
export function getRemoteConfig(): RemoteConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return merge(DEFAULT_REMOTE_CONFIG, raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_REMOTE_CONFIG;
  }
}

export async function refreshRemoteConfig(): Promise<RemoteConfig> {
  try {
    const response = await licenseApi('GET', '/api/public/config');
    if (response.status === 200 && response.body?.config) {
      const next = merge(DEFAULT_REMOTE_CONFIG, response.body.config);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(REMOTE_CONFIG_EVENT));
      return next;
    }
  } catch {
    /* без сети остаёмся на сохранённой копии */
  }
  return getRemoteConfig();
}

/** Запуск: сразу и затем раз в час, пока окно открыто */
export function startRemoteConfigLoop(intervalMs = 60 * 60_000): () => void {
  refreshRemoteConfig();
  const interval = setInterval(refreshRemoteConfig, intervalMs);
  return () => clearInterval(interval);
}

function versionParts(v: string): number[] {
  return v.replace(/^v/, '').split('.').map(x => parseInt(x, 10) || 0);
}

/** true, если текущая версия приложения ниже минимально допустимой */
export function isBelowMinVersion(cfg: RemoteConfig): boolean {
  if (!cfg.minAppVersion) return false;
  const cur = versionParts(getCurrentVersion());
  const min = versionParts(cfg.minAppVersion);
  for (let i = 0; i < Math.max(cur.length, min.length); i++) {
    const a = cur[i] ?? 0;
    const b = min[i] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}
