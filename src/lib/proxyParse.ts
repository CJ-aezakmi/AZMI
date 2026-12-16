// Разбор строки прокси в любом ходовом формате экспорта провайдеров.
// Поддерживается ссылка смены IP (мобильные прокси): в квадратных скобках сразу после
// прокси, как выгружает SX.org — `http://host:port:user:pass[https://api.sx.org/.../refresh-ip]`,
// либо отдельным последним токеном через пробел, `|` или `;`.

export type ProxyProtocol = 'http' | 'https' | 'socks5' | 'socks4';

export interface ParsedProxy {
  type: ProxyProtocol;
  host: string;
  port: string;
  username?: string;
  password?: string;
  changeIpUrl?: string;
}

const PROTOCOLS = new Set(['http', 'https', 'socks5', 'socks4']);

function normalizeProtocol(raw: string | undefined): ProxyProtocol {
  const p = (raw || 'http').toLowerCase().replace(/:$/, '');
  if (p === 'socks' || p === 'socks5h') return 'socks5';
  if (p === 'socks4a') return 'socks4';
  return (PROTOCOLS.has(p) ? p : 'http') as ProxyProtocol;
}

/** Отделяет ссылку смены IP от строки прокси. Возвращает строку без ссылки и саму ссылку. */
export function splitChangeIpUrl(raw: string): { line: string; changeIpUrl?: string } {
  let line = raw.trim();
  let changeIpUrl: string | undefined;

  // [https://...] в любом месте строки (SX.org, некоторые панели)
  const bracket = line.match(/\[\s*(https?:\/\/[^\]\s]+)\s*\]/i);
  if (bracket) {
    changeIpUrl = bracket[1];
    line = (line.slice(0, bracket.index) + ' ' + line.slice((bracket.index || 0) + bracket[0].length)).trim();
  }

  // Последний отдельный токен-URL, если прокси перед ним тоже есть
  if (!changeIpUrl) {
    const tokens = line.split(/[\s|;]+/).filter(Boolean);
    if (tokens.length >= 2 && /^https?:\/\//i.test(tokens[tokens.length - 1])) {
      changeIpUrl = tokens.pop();
      line = tokens.join(' ').trim();
    }
  }
  return { line: line.replace(/[\s|;]+$/, '').trim(), changeIpUrl };
}

/** Разбирает одну строку прокси; null — формат не распознан */
export function parseProxyLine(raw: string): ParsedProxy | null {
  const { line, changeIpUrl } = splitChangeIpUrl(raw);
  const core = parseCore(line);
  if (!core) return null;
  return { ...core, changeIpUrl: changeIpUrl || core.changeIpUrl };
}

function parseCore(input: string): ParsedProxy | null {
  const line = input.trim();
  if (!line) return null;

  // scheme://host:port:user:pass (SX.org, Proxy-Seller и др.) — URL-парсер такое не принимает
  let m = line.match(/^([a-z0-9]+):\/\/([^:/@\s]+):(\d{1,5}):([^:\s@]+):([^\s]+)$/i);
  if (m) {
    return { type: normalizeProtocol(m[1]), host: m[2], port: m[3], username: m[4], password: m[5] };
  }

  // scheme://user:pass@host:port, scheme://host:port
  if (line.includes('://')) {
    try {
      const url = new URL(line);
      if (!url.hostname) return null;
      // У адреса прокси нет пути и параметров — это просто ссылка (например, на смену IP), а не прокси
      if ((url.pathname && url.pathname !== '/') || url.search) return null;
      const type = normalizeProtocol(url.protocol);
      return {
        type,
        host: url.hostname,
        port: url.port || (type === 'https' ? '443' : type.startsWith('socks') ? '1080' : '80'),
        username: url.username ? safeDecode(url.username) : undefined,
        password: url.password ? safeDecode(url.password) : undefined,
      };
    } catch {
      return null;
    }
  }

  // user:pass@host:port
  if (line.includes('@')) {
    const at = line.lastIndexOf('@');
    const auth = line.slice(0, at);
    const hostPort = line.slice(at + 1);
    const sep = auth.indexOf(':');
    const [host, port] = hostPort.split(':');
    if (!host || !port) return null;
    return {
      type: 'http',
      host,
      port,
      username: sep >= 0 ? auth.slice(0, sep) : auth,
      password: sep >= 0 ? auth.slice(sep + 1) : undefined,
    };
  }

  const parts = line.split(':');
  // host:port:user:pass
  if (parts.length === 4) {
    return { type: 'http', host: parts[0], port: parts[1], username: parts[2] || undefined, password: parts[3] || undefined };
  }
  // host:port
  if (parts.length === 2 && /^\d{1,5}$/.test(parts[1])) {
    return { type: 'http', host: parts[0], port: parts[1] };
  }
  // user:pass:host:port (пароль без двоеточий), если третья часть похожа на хост, а четвёртая — порт
  if (parts.length === 4 && /^\d{1,5}$/.test(parts[3])) {
    return { type: 'http', host: parts[2], port: parts[3], username: parts[0], password: parts[1] };
  }
  return null;
}

function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}
