// Проверка прокси ЧЕРЕЗ сам прокси (Rust-команда check_proxy).
// Страна, город и часовой пояс берутся по выходному IP, а не по адресу шлюза:
// у многих провайдеров шлюз стоит в NL/DE, хотя выходной IP — в нужной стране.
import { invoke } from '@tauri-apps/api/core';

export interface ProxyCheckInput {
  type?: string;
  host: string;
  port: string | number;
  username?: string;
  login?: string;
  password?: string;
}

export interface ProxyCheckResult {
  ok: boolean;
  ip?: string;
  country?: string;
  countryCode?: string;
  region?: string;
  city?: string;
  timezone?: string;
  lat?: number;
  lon?: number;
  latencyMs?: number;
  source?: string;
  error?: string;
}

const cache = new Map<string, { at: number; result: ProxyCheckResult }>();
/** Выходной IP у статичных прокси не меняется часами, у ротационных — проверяем заново перед запуском */
const CACHE_TTL_MS = 10 * 60_000;

export function proxyCacheKey(p: ProxyCheckInput): string {
  return `${(p.type || 'http').toLowerCase()}://${p.username || p.login || ''}@${p.host}:${p.port}`;
}

/** Проверяет прокси и возвращает гео выходного IP. Ошибки сети не бросает — смотрите `ok`/`error`. */
export async function checkProxy(proxy: ProxyCheckInput, opts: { force?: boolean } = {}): Promise<ProxyCheckResult> {
  const key = proxyCacheKey(proxy);
  const cached = cache.get(key);
  if (!opts.force && cached && Date.now() - cached.at < CACHE_TTL_MS && cached.result.ok) {
    return cached.result;
  }
  let result: ProxyCheckResult;
  try {
    result = await invoke<ProxyCheckResult>('check_proxy', {
      proxy: {
        type: proxy.type || 'http',
        host: proxy.host,
        port: proxy.port,
        username: proxy.username || proxy.login || undefined,
        password: proxy.password || undefined,
      },
    });
  } catch (err: any) {
    result = { ok: false, error: err?.message || String(err) };
  }
  if (result.countryCode) result.countryCode = String(result.countryCode).toLowerCase();
  cache.set(key, { at: Date.now(), result });
  return result;
}

/** Разбирает строку вида `socks5://host:port` в параметры проверки */
export function parseProxyServer(server: string, username?: string, password?: string): ProxyCheckInput | null {
  try {
    const url = new URL(server.includes('://') ? server : `http://${server}`);
    return {
      type: url.protocol.replace(':', ''),
      host: url.hostname,
      port: url.port || (url.protocol.startsWith('socks') ? '1080' : '8080'),
      username: username || decodeURIComponent(url.username) || undefined,
      password: password || decodeURIComponent(url.password) || undefined,
    };
  } catch {
    return null;
  }
}

/** Подбирает язык браузера по стране выходного IP */
export function localeForCountry(countryCode: string | undefined, fallback: string): string {
  const cc = (countryCode || '').toUpperCase();
  const map: Record<string, string> = {
    RU: 'ru-RU', BY: 'ru-RU', KZ: 'ru-RU', UA: 'uk-UA', US: 'en-US', GB: 'en-GB', CA: 'en-CA', AU: 'en-AU',
    NZ: 'en-NZ', IE: 'en-IE', DE: 'de-DE', AT: 'de-AT', CH: 'de-CH', FR: 'fr-FR', BE: 'fr-BE', ES: 'es-ES',
    MX: 'es-MX', AR: 'es-AR', CL: 'es-CL', CO: 'es-CO', PE: 'es-PE', IT: 'it-IT', PT: 'pt-PT', BR: 'pt-BR',
    NL: 'nl-NL', PL: 'pl-PL', CZ: 'cs-CZ', SK: 'sk-SK', HU: 'hu-HU', RO: 'ro-RO', BG: 'bg-BG', GR: 'el-GR',
    TR: 'tr-TR', SE: 'sv-SE', NO: 'nb-NO', DK: 'da-DK', FI: 'fi-FI', LT: 'lt-LT', LV: 'lv-LV', EE: 'et-EE',
    IL: 'he-IL', AE: 'ar-AE', SA: 'ar-SA', EG: 'ar-EG', IN: 'en-IN', PK: 'en-PK', ID: 'id-ID', MY: 'ms-MY',
    SG: 'en-SG', PH: 'en-PH', TH: 'th-TH', VN: 'vi-VN', JP: 'ja-JP', KR: 'ko-KR', CN: 'zh-CN', TW: 'zh-TW',
    HK: 'zh-HK', ZA: 'en-ZA', NG: 'en-NG', KE: 'en-KE', GE: 'ka-GE', AM: 'hy-AM', AZ: 'az-AZ', UZ: 'uz-UZ',
    KG: 'ky-KG', MD: 'ro-MD', RS: 'sr-RS', HR: 'hr-HR', SI: 'sl-SI',
  };
  return map[cc] || fallback;
}
