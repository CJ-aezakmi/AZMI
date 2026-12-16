// Смена IP у мобильных прокси по ссылке провайдера (SX.org, iProxy.online,
// MobileProxy.space, Proxy-Seller и т.п.): GET-запрос по URL ротирует IP.
// После смены прокси проверяется заново, чтобы показать новый IP и страну.
import { invoke } from '@tauri-apps/api/core';
import type { Profile, Proxy } from '@/types';
import { checkProxy, type ProxyCheckInput, type ProxyCheckResult } from './proxyCheck';

export interface ChangeIpResult {
  ok: boolean;
  /** Текст от провайдера или описание ошибки */
  message: string;
  /** Повторная проверка через прокси после смены */
  check?: ProxyCheckResult;
}

/** Ссылка смены IP: из профиля, либо из совпадающего прокси в общем списке (если её дописали позже) */
export function findChangeIpUrl(profile: Profile, proxies: Proxy[]): string | undefined {
  const p = profile.proxy;
  if (!p?.enabled || !p.host) return undefined;
  if (p.changeIpUrl) return p.changeIpUrl;
  const login = p.username || p.login || '';
  const match = proxies.find(
    (x) => x.host === p.host && String(x.port) === String(p.port) && (x.username || x.login || '') === login && x.changeIpUrl,
  );
  return match?.changeIpUrl;
}

/** Разбирает ответ провайдера: большинство отдают JSON со status/success/new_ip, некоторые — текст */
function interpretResponse(status: number, body: string): { ok: boolean; message: string } {
  const text = (body || '').trim();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* не JSON */ }

  if (json && typeof json === 'object') {
    const okField = json.success ?? json.ok ?? json.result;
    const statusField = typeof json.status === 'string' ? json.status.toLowerCase() : json.status;
    const explicitFail = okField === false || statusField === 'error' || statusField === 'fail' || statusField === false
      || (typeof json.error === 'string' && json.error.length > 0 && okField !== true);
    const newIp = json.new_ip || json.newIp || json.ip || json.data?.new_ip || json.data?.ip;
    const message = json.message || json.msg || json.error || json.description
      || (newIp ? `Новый IP: ${newIp}` : text.slice(0, 200));
    return { ok: status < 400 && !explicitFail, message: String(message) };
  }

  const lower = text.toLowerCase();
  const failWords = ['error', 'fail', 'ошибка', 'wait', 'подожд', 'too many', 'limit', 'denied', 'invalid'];
  const looksFailed = failWords.some((w) => lower.includes(w)) && !lower.includes('success');
  return { ok: status < 400 && !looksFailed, message: text ? text.slice(0, 200) : `HTTP ${status}` };
}

export async function changeProxyIp(url: string, proxy: ProxyCheckInput): Promise<ChangeIpResult> {
  let status = 0;
  let body = '';
  try {
    const res = await invoke<{ status: number; body: string }>('fetch_url', { url });
    status = res.status;
    body = res.body;
  } catch (err: any) {
    return { ok: false, message: err?.message || String(err) };
  }
  const parsed = interpretResponse(status, body);
  if (!parsed.ok) return { ok: false, message: parsed.message };

  // Новому IP нужно несколько секунд, чтобы подняться на модеме; проверяем с небольшими паузами
  let check: ProxyCheckResult | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    await new Promise((r) => setTimeout(r, attempt === 0 ? 2500 : 4000));
    check = await checkProxy(proxy, { force: true });
    if (check.ok) break;
  }
  return { ok: true, message: parsed.message, check };
}
