// Шлюз обязательных обновлений: пока Camoufox или само приложение не обновлены
// до актуальной версии, запуск профилей запрещён. Состояние общее для
// AppStatusBar (обновление приложения) и Dashboard (Camoufox).

export type GateKey = 'camoufox' | 'app';

export interface GateEntry {
  blocked: boolean;
  /** Текст для пользователя: что именно мешает запуску */
  reason: string;
  /** Прогресс скачивания 0–100, если идёт загрузка */
  progress?: number;
  /** Можно повторить попытку (скачивание упало) */
  retryable?: boolean;
}

export const UPDATE_GATE_EVENT = 'aezakmi-update-gate';

const state: Record<GateKey, GateEntry> = {
  camoufox: { blocked: false, reason: '' },
  app: { blocked: false, reason: '' },
};

/** Хэндлеры повторной попытки регистрируют компоненты, владеющие загрузкой */
const retryHandlers: Partial<Record<GateKey, () => void>> = {};

export function setGate(key: GateKey, entry: Partial<GateEntry> & { blocked: boolean }): void {
  state[key] = { reason: '', ...entry };
  window.dispatchEvent(new CustomEvent(UPDATE_GATE_EVENT));
}

export function registerGateRetry(key: GateKey, handler: (() => void) | null): void {
  if (handler) retryHandlers[key] = handler;
  else delete retryHandlers[key];
}

export function retryGate(key: GateKey): void {
  retryHandlers[key]?.();
}

export function getGate(): { blocked: boolean; reasons: string[]; entries: Record<GateKey, GateEntry> } {
  const entries = { camoufox: { ...state.camoufox }, app: { ...state.app } };
  const reasons = (Object.keys(entries) as GateKey[])
    .filter((k) => entries[k].blocked && entries[k].reason)
    .map((k) => entries[k].reason);
  return { blocked: entries.camoufox.blocked || entries.app.blocked, reasons, entries };
}
