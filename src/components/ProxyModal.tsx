import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Proxy } from '@/types';
import { getGeoIPInfo } from '@/lib/geoip';
import { checkProxy } from '@/lib/proxyCheck';
import { useTranslation } from '@/lib/i18n';

interface ProxyModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (proxies: Proxy[]) => void;
}

const ProxyModal = ({ open, onOpenChange, onAdd }: ProxyModalProps) => {
  const { t } = useTranslation();
  const [proxyText, setProxyText] = useState('');
  const [quickProxyInput, setQuickProxyInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  
  // Ручной ввод
  const [manualType, setManualType] = useState<Proxy['type']>('http');
  const [manualHost, setManualHost] = useState('');
  const [manualPort, setManualPort] = useState('');
  const [manualUsername, setManualUsername] = useState('');
  const [manualPassword, setManualPassword] = useState('');
  const [manualChangeIpUrl, setManualChangeIpUrl] = useState('');

  const parseProxyLine = (rawLine: string): Proxy | null => {
    // В конце строки может идти ссылка смены IP: `host:port:user:pass https://.../changeip?...`
    // (разделитель — пробел, | или ;). Сам прокси тоже может быть URL, поэтому ссылку ищем
    // только как ОТДЕЛЬНЫЙ последний токен.
    let changeIpUrl: string | undefined;
    let line = rawLine.trim();
    const tokens = line.split(/[\s|;]+/).filter(Boolean);
    if (tokens.length >= 2 && /^https?:\/\//i.test(tokens[tokens.length - 1])) {
      changeIpUrl = tokens.pop();
      line = tokens.join(' ').trim();
    }
    const parsed = parseProxyCore(line);
    return parsed ? { ...parsed, changeIpUrl } : null;
  };

  const parseProxyCore = (line: string): Proxy | null => {
    try {
      line = line.trim();
      
      // URL формат: protocol://username:password@host:port
      if (line.includes('://')) {
        const url = new URL(line);
        const proxyType = (url.protocol.replace(':', '') as any) || 'http';
        const proxyHost = url.hostname;
        const proxyPort = url.port || (url.protocol === 'https:' ? '443' : '80');
        return {
          name: `${proxyType.toUpperCase()} - ${proxyHost}:${proxyPort}`,
          type: proxyType,
          host: proxyHost,
          port: String(proxyPort),
          login: url.username || undefined,
          username: url.username || undefined,
          password: url.password || undefined,
          enabled: true,
        } as Proxy;
      }

      // Формат: type://host:port:username:password
      const parts = line.split(':');
      
      // host:port:username:password (4 части)
      if (parts.length === 4) {
        return {
          name: `HTTP - ${parts[0]}:${parts[1]}`,
          type: 'http',
          host: parts[0],
          port: String(parts[1] || '80'),
          login: parts[2] || undefined,
          username: parts[2] || undefined,
          password: parts[3] || undefined,
          enabled: true,
        } as Proxy;
      }
      
      // host:port (2 части)
      if (parts.length === 2) {
        return {
          name: `HTTP - ${parts[0]}:${parts[1]}`,
          type: 'http',
          host: parts[0],
          port: String(parts[1] || '80'),
          enabled: true,
        } as Proxy;
      }

      // username:password@host:port
      if (line.includes('@')) {
        const [auth, hostPort] = line.split('@');
        const [username, password] = auth.split(':');
        const [host, port] = hostPort.split(':');

        return {
          name: `HTTP - ${host}:${port}`,
          type: 'http',
          host,
          port: String(port || '80'),
          login: username || undefined,
          username: username || undefined,
          password: password || undefined,
          enabled: true,
        } as Proxy;
      }

      // type://host:port
      if (line.includes('//')) {
        const [type, rest] = line.split('//');
        const [host, port] = rest.split(':');
        const proxyType = (type.replace(':', '') as any) || 'http';
        const proxyPort = port || (type === 'https:' ? '443' : '80');
        return {
          name: `${proxyType.toUpperCase()} - ${host}:${proxyPort}`,
          type: proxyType,
          host,
          port: String(proxyPort),
          enabled: true,
        } as Proxy;
      }
    } catch (error) {
      // Failed to parse proxy line
    }
    return null;
  };

  // Обогащение прокси данными GeoIP (страна, город)
  // Приоритет: 1) country-XX в логине, 2) GeoIP по IP хоста
  const enrichWithGeoIP = async (proxies: Proxy[]): Promise<Proxy[]> => {
    const enriched = await Promise.all(proxies.map(async (proxy) => {
      try {
        // 1. Попытка извлечь страну из логина (формат многих провайдеров: country-XX-state-...-city-...)
        const login = proxy.username || proxy.login || '';
        const countryMatch = login.match(/country-([A-Z]{2})/i);
        const stateMatch = login.match(/state-(\d+)/i);
        const cityMatch = login.match(/city-(\d+)/i);

        if (countryMatch) {
          // Страна найдена в логине — доверяем ей больше чем GeoIP по gateway IP
          const cc = countryMatch[1].toLowerCase();
          const countryNames: Record<string, string> = {
            tr: 'Turkey', us: 'United States', de: 'Germany', gb: 'United Kingdom',
            fr: 'France', nl: 'Netherlands', ru: 'Russia', br: 'Brazil',
            ca: 'Canada', au: 'Australia', jp: 'Japan', kr: 'South Korea',
            in: 'India', it: 'Italy', es: 'Spain', pl: 'Poland', ua: 'Ukraine',
            cn: 'China', mx: 'Mexico', ar: 'Argentina', se: 'Sweden', no: 'Norway',
            fi: 'Finland', dk: 'Denmark', ch: 'Switzerland', at: 'Austria',
            be: 'Belgium', pt: 'Portugal', cz: 'Czech Republic', ro: 'Romania',
            hu: 'Hungary', bg: 'Bulgaria', hr: 'Croatia', sk: 'Slovakia',
            il: 'Israel', ae: 'UAE', sa: 'Saudi Arabia', eg: 'Egypt',
            za: 'South Africa', ng: 'Nigeria', ke: 'Kenya', th: 'Thailand',
            vn: 'Vietnam', id: 'Indonesia', ph: 'Philippines', sg: 'Singapore',
            my: 'Malaysia', hk: 'Hong Kong', tw: 'Taiwan', cl: 'Chile',
            co: 'Colombia', pe: 'Peru', ec: 'Ecuador', ve: 'Venezuela',
          };
          const country = countryNames[cc] || cc.toUpperCase();
          const displayName = country;
          return {
            ...proxy,
            name: `${displayName} - ${proxy.type}://${proxy.host}:${proxy.port}`,
            username: proxy.username || proxy.login || undefined,
            metadata: {
              ...proxy.metadata,
              country,
              countryCode: cc,
              state: stateMatch ? stateMatch[1] : undefined,
              city: cityMatch ? cityMatch[1] : undefined,
            },
          };
        }

        // 2. Проверка ЧЕРЕЗ прокси: страна/город по выходному IP (шлюз провайдера может стоять в другой стране)
        const live = await checkProxy(proxy, { force: true });
        if (live.ok) {
          const cc = (live.countryCode || '').toLowerCase();
          const displayName = live.city || cc.toUpperCase() || 'Proxy';
          return {
            ...proxy,
            name: `${displayName} - ${proxy.type}://${proxy.host}:${proxy.port}`,
            username: proxy.username || proxy.login || undefined,
            status: 'working' as const,
            metadata: {
              ...proxy.metadata,
              country: live.country,
              countryCode: cc || undefined,
              city: live.city,
              state: live.region,
              exitIp: live.ip,
              timezone: live.timezone,
              checkedAt: new Date().toISOString(),
            },
          };
        }

        // 3. Прокси не ответил: отмечаем как нерабочий, страну по IP шлюза показываем лишь как подсказку
        const geo = await getGeoIPInfo(proxy.host);
        if (geo) {
          const cc = (geo.countryCode || '').toLowerCase();
          const city = geo.city || '';
          const displayName = city || cc.toUpperCase() || 'Proxy';
          return {
            ...proxy,
            name: `${displayName} - ${proxy.type}://${proxy.host}:${proxy.port}`,
            username: proxy.username || proxy.login || undefined,
            status: 'failed' as const,
            metadata: {
              ...proxy.metadata,
              country: geo.country,
              countryCode: cc,
              city: geo.city,
              state: geo.region,
            },
          };
        }
        return { ...proxy, status: 'failed' as const, username: proxy.username || proxy.login || undefined };
      } catch (e) {
        // GeoIP lookup failed, keep proxy as is
      }
      return { ...proxy, username: proxy.username || proxy.login || undefined };
    }));
    return enriched;
  };

  const handleBulkSubmit = async () => {
    const lines = proxyText.split('\n').map(line => line.trim()).filter(line => line);
    const proxies: Proxy[] = [];

    for (const line of lines) {
      const proxy = parseProxyLine(line);
      if (proxy) {
        proxies.push(proxy);
      }
    }

    if (proxies.length === 0) {
      alert(t('proxyModal.noProxiesParsed'));
      return;
    }

    setIsLoading(true);
    try {
      const enriched = await enrichWithGeoIP(proxies);
      onAdd(enriched);
    } finally {
      setIsLoading(false);
    }
    setProxyText('');
  };

  const handleQuickSubmit = async () => {
    if (!quickProxyInput.trim()) {
      alert(t('profileModal.enterProxy'));
      return;
    }

    const proxy = parseProxyLine(quickProxyInput);
    if (!proxy) {
      alert(t('profileModal.proxyParseFailed'));
      return;
    }

    setIsLoading(true);
    try {
      const enriched = await enrichWithGeoIP([proxy]);
      onAdd(enriched);
    } finally {
      setIsLoading(false);
    }
    setQuickProxyInput('');
  };

  // Для предпросмотра распарсенного прокси в UI
  const quickPreview = parseProxyLine(quickProxyInput || '');

  const handleManualSubmit = async () => {
    if (!manualHost || !manualPort) {
      alert(t('proxyModal.fillHostPort'));
      return;
    }

    const proxy: Proxy = {
      name: `${manualType.toUpperCase()} - ${manualHost}:${manualPort}`,
      type: manualType,
      host: manualHost,
      port: String(manualPort),
      login: manualUsername || undefined,
      username: manualUsername || undefined,
      password: manualPassword || undefined,
      changeIpUrl: manualChangeIpUrl.trim() || undefined,
      enabled: true,
    };

    setIsLoading(true);
    try {
      const enriched = await enrichWithGeoIP([proxy]);
      onAdd(enriched);
    } finally {
      setIsLoading(false);
    }
    
    // Очистка формы
    setManualHost('');
    setManualPort('');
    setManualUsername('');
    setManualPassword('');
    setManualChangeIpUrl('');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('proxyModal.title')}</DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="quick" className="w-full">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="quick">{t('proxyModal.quickInput')}</TabsTrigger>
            <TabsTrigger value="bulk">{t('proxyModal.bulkInput')}</TabsTrigger>
            <TabsTrigger value="manual">{t('proxyModal.manualInput')}</TabsTrigger>
          </TabsList>

          <TabsContent value="quick" className="space-y-4">
            <div>
              <Label htmlFor="quickProxy">{t('proxyModal.pastePlaceholder')}</Label>
              <Input
                id="quickProxy"
                value={quickProxyInput}
                onChange={(e) => setQuickProxyInput(e.target.value)}
                placeholder="Например: socks5://user:pass@127.0.0.1:1080"
                className="font-mono"
              />
            </div>

            <div className="bg-blue-50 p-4 rounded-lg">
              <p className="font-semibold text-sm mb-2">{t('proxyModal.autoRecognition')}</p>
              <ul className="text-sm space-y-1 text-gray-700">
                <li>• <code>protocol://username:password@host:port</code></li>
                <li>• <code>username:password@host:port</code></li>
                <li>• <code>host:port:username:password</code></li>
                <li>• <code>protocol://host:port</code></li>
                <li>• <code>host:port</code></li>
              </ul>
              <p className="text-sm mt-2 text-gray-600">
                {t('proxyModal.supportedProtocols')} <strong>http, https, socks4, socks5</strong>
              </p>
            </div>

            <div className="bg-gray-50 p-4 rounded-lg">
              <p className="font-semibold text-sm mb-2">{t('proxyModal.examples')}</p>
              <ul className="text-sm space-y-1 font-mono text-gray-700">
                <li>socks5://user:pass@127.0.0.1:1080</li>
                <li>http://192.168.1.1:8080</li>
                <li>proxy.example.com:3128</li>
                <li>192.168.1.1:8080:admin:password</li>
              </ul>
            </div>

            {/* Preview parsed proxy for quick input */}
            <div className="mt-4">
              <Label>{t('proxyModal.previewLabel')}</Label>
              {quickPreview ? (
                <div className="mt-2 p-3 border rounded bg-white text-sm font-mono text-gray-800">
                  <div><strong>{t('proxyModal.previewType')}:</strong> {quickPreview.type}</div>
                  <div><strong>{t('proxyModal.previewHost')}:</strong> {quickPreview.host}</div>
                  <div><strong>{t('proxyModal.previewPort')}:</strong> {quickPreview.port}</div>
                  <div><strong>{t('proxyModal.previewLogin')}:</strong> {quickPreview.username ?? quickPreview.login ?? '-'}</div>
                  <div><strong>{t('proxyModal.previewPassword')}:</strong> {quickPreview.password ?? '-'}</div>
                </div>
              ) : (
                <div className="mt-2 text-sm text-gray-500">{t('proxyModal.noValidProxy')}</div>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t('common.cancel')}
              </Button>
              <Button onClick={handleQuickSubmit} disabled={isLoading}>
                {isLoading ? t('proxyModal.detectingCountry') : t('proxyModal.addProxy')}
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="bulk" className="space-y-4">
            <div>
              <Label htmlFor="proxyList">{t('proxyModal.proxyList')}</Label>
              <Textarea
                id="proxyList"
                value={proxyText}
                onChange={(e) => setProxyText(e.target.value)}
                placeholder={t('proxyModal.proxyListPlaceholder')}
                rows={12}
                className="font-mono text-sm"
              />
            </div>

            <div className="text-sm text-gray-600 space-y-1">
              <p className="font-semibold">{t('proxyModal.supportedFormatsLabel')}</p>
              <ul className="list-disc list-inside space-y-1">
                <li>protocol://username:password@host:port</li>
                <li>username:password@host:port</li>
                <li>host:port:username:password</li>
                <li>protocol://host:port</li>
                <li>host:port</li>
              </ul>
              <p className="mt-2">{t('proxyModal.supportedProtocols')} http, https, socks4, socks5</p>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t('common.cancel')}
              </Button>
              <Button onClick={handleBulkSubmit} disabled={isLoading}>
                {isLoading ? t('proxyModal.detectingCountries') : t('proxyModal.addAllProxies')}
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="manual" className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div>
                <Label htmlFor="manualType">{t('proxyModal.protocolType')}</Label>
                <Select value={manualType} onValueChange={(v) => setManualType(v as Proxy['type'])}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="http">HTTP</SelectItem>
                    <SelectItem value="https">HTTPS</SelectItem>
                    <SelectItem value="socks4">SOCKS4</SelectItem>
                    <SelectItem value="socks5">SOCKS5</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="manualHost">{t('proxyModal.hostIP')}</Label>
                <Input
                  id="manualHost"
                  value={manualHost}
                  onChange={(e) => setManualHost(e.target.value)}
                  placeholder="127.0.0.1"
                />
              </div>
              <div>
                <Label htmlFor="manualPort">{t('proxyModal.port')}</Label>
                <Input
                  id="manualPort"
                  value={manualPort}
                  onChange={(e) => setManualPort(e.target.value)}
                  placeholder="1080"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="manualUsername">{t('proxyModal.loginOptional')}</Label>
                <Input
                  id="manualUsername"
                  value={manualUsername}
                  onChange={(e) => setManualUsername(e.target.value)}
                  placeholder="username"
                />
              </div>
              <div>
                <Label htmlFor="manualPassword">{t('proxyModal.passwordOptional')}</Label>
                <Input
                  id="manualPassword"
                  type="password"
                  value={manualPassword}
                  onChange={(e) => setManualPassword(e.target.value)}
                  placeholder="password"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="manualChangeIpUrl">{t('proxyModal.changeIpUrl')}</Label>
              <Input
                id="manualChangeIpUrl"
                value={manualChangeIpUrl}
                onChange={(e) => setManualChangeIpUrl(e.target.value)}
                placeholder="https://sx.org/api/change-ip?key=…"
              />
              <p className="text-xs text-gray-500 mt-1">{t('proxyModal.changeIpUrlHint')}</p>
            </div>

            <div className="bg-gray-50 p-4 rounded-lg text-sm text-gray-600">
              <p>{t('proxyModal.manualHint')}</p>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t('common.cancel')}
              </Button>
              <Button onClick={handleManualSubmit} disabled={isLoading}>
                {isLoading ? t('proxyModal.detectingCountry') : t('proxyModal.addProxy')}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};

export default ProxyModal;