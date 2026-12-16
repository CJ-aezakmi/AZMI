// Возможности тарифа. Сервер отдаёт список кодов в лицензии (license.caps);
// ключи без тарифа и старые серверы без поля caps ничем не ограничены.
import { toast } from 'sonner';
import { getStoredLicense } from './license';

export type Cap =
  | 'profiles_unlimited'
  | 'sync'
  | 'change_ip'
  | 'mobile'
  | 'cards'
  | 'cookie_robot'
  | 'priority_support'
  | 'folders'
  | 'bulk'
  | 'early_access'
  | 'manager';

/** В каком тарифе появляется возможность — для подсказки пользователю */
const CAP_PLAN: Record<Cap, string> = {
  profiles_unlimited: 'STARTER',
  sync: 'PROFESSIONAL',
  change_ip: 'PROFESSIONAL',
  mobile: 'PROFESSIONAL',
  cards: 'PROFESSIONAL',
  cookie_robot: 'PROFESSIONAL',
  priority_support: 'PROFESSIONAL',
  folders: 'EXTRA',
  bulk: 'EXTRA',
  early_access: 'EXTRA',
  manager: 'EXTRA',
};

export function currentCaps(): Cap[] | null {
  const lic = getStoredLicense()?.license as { caps?: unknown } | undefined;
  if (!lic || !Array.isArray(lic.caps)) return null; // не ограничиваем
  return lic.caps.filter((c): c is Cap => typeof c === 'string') as Cap[];
}

export function hasCap(cap: Cap): boolean {
  const caps = currentCaps();
  return caps === null || caps.includes(cap);
}

export function capPlan(cap: Cap): string {
  return CAP_PLAN[cap];
}

/** Проверка с подсказкой: false — возможность не входит в тариф, пользователю показан тост */
export function requireCap(cap: Cap, t: (key: string, vars?: Record<string, string>) => string): boolean {
  if (hasCap(cap)) return true;
  toast.warning(t('caps.lockedTitle'), { description: t('caps.lockedDesc', { plan: capPlan(cap) }) });
  return false;
}
