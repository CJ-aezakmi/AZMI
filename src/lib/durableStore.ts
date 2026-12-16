// Страховка данных пользователя. Профили, прокси, папки, карты, лицензия и настройки живут
// в localStorage WebView2 (%LOCALAPPDATA%\com.aezakmi.antidetect\EBWebView). Эту папку может
// снести установщик (галочка «удалить данные» при переустановке), антивирус или сбой WebView —
// и пользователь теряет всё. Поэтому все ключи aezakmi_* зеркалируются в файл
// %LOCALAPPDATA%\AEZAKMI Pro\data\storage-backup.json (туда же, где профили браузера),
// а при старте с пустым хранилищем восстанавливаются оттуда.
import { invoke } from '@tauri-apps/api/core';

const PREFIX_KEYS = ['aezakmi_', 'proxys_', 'psb_', 'camoufox_', 'auto_update_enabled', 'last_update_check'];
const SKIP_KEYS = new Set(['aezakmi_sync_state']); // очередь синхронизации восстанавливать не нужно

function isBackedKey(key: string): boolean {
  if (SKIP_KEYS.has(key)) return false;
  return PREFIX_KEYS.some(p => key === p || key.startsWith(p));
}

function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && isBackedKey(key)) out[key] = localStorage.getItem(key) ?? '';
  }
  return out;
}

let lastWritten = '';

/** Пишет снимок, если он изменился */
export async function backupNow(): Promise<void> {
  try {
    const data = snapshot();
    const body = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), data });
    if (body === lastWritten) return;
    await invoke('write_storage_backup', { contents: body });
    lastWritten = body;
  } catch (err) {
    console.warn('[backup] не удалось сохранить снимок:', err);
  }
}

/** Фоновое зеркалирование: раз в 15 секунд и при закрытии окна */
export function startBackupLoop(): () => void {
  const timer = setInterval(() => { backupNow(); }, 15_000);
  const onHide = () => { backupNow(); };
  window.addEventListener('beforeunload', onHide);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') backupNow(); });
  backupNow();
  return () => {
    clearInterval(timer);
    window.removeEventListener('beforeunload', onHide);
  };
}

/**
 * Восстановление при старте: если в localStorage нет ни профилей, ни лицензии, ни флага
 * настройки (хранилище пустое или новое), а в файле есть данные — возвращаем их.
 * Возвращает число восстановленных ключей.
 */
export async function restoreIfEmpty(): Promise<number> {
  const hasData = ['aezakmi_profiles', 'aezakmi_proxies', 'aezakmi_license', 'aezakmi_setup_done'].some(k => {
    const v = localStorage.getItem(k);
    return v !== null && v !== '[]' && v !== '';
  });
  if (hasData) return 0;
  try {
    const raw = await invoke<string | null>('read_storage_backup');
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { data?: Record<string, string> };
    const data = parsed?.data ?? {};
    let restored = 0;
    for (const [key, value] of Object.entries(data)) {
      if (!isBackedKey(key) || typeof value !== 'string') continue;
      localStorage.setItem(key, value);
      restored++;
    }
    if (restored) console.info(`[backup] восстановлено ключей из файла: ${restored}`);
    return restored;
  } catch (err) {
    console.warn('[backup] восстановление не удалось:', err);
    return 0;
  }
}
