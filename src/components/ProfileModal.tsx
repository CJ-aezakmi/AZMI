import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import { Profile, Proxy, BrowserEngine, MobileEmulation, MOBILE_DEVICES, CookieEntry } from '@/types';
import { Zap, Globe, Smartphone, Monitor, Upload, Trash2, Check } from 'lucide-react';
import { toast } from 'sonner';
import { ProxysLogo } from '@/components/ProxysLogo';
import { PsbLogo } from '@/components/PsbLogo';
import { useTranslation } from '@/lib/i18n';
import { loadChecklistProgress } from '@/lib/checklistData';

interface ProfileModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (profile: Omit<Profile, 'id' | 'createdAt' | 'status'>) => void;
  profile: Profile | null;
  proxies: Proxy[];
  folders?: string[]; // Список доступных папок
  onOpenProxys?: () => void; // Callback для открытия интеграции Proxys.io
  onOpenPsb?: () => void; // Callback для открытия интеграции PSB Proxy
}

const ProfileModal = ({ open, onOpenChange, onSave, profile, proxies, folders = [], onOpenProxys, onOpenPsb }: ProfileModalProps) => {
  const { t, locale } = useTranslation();
  const [formData, setFormData] = useState({
    name: '',
    notes: '',
    folder: '', // Папка профиля
    browserEngine: (localStorage.getItem('aezakmi_default_engine') as BrowserEngine) || 'camoufox' as BrowserEngine,
    mobileEnabled: false,
    mobileDevice: '' as string,
    userAgent: 'auto',
    screenWidth: 1920,
    screenHeight: 1080,
    language: 'ru-RU',
    timezone: 'Europe/Moscow',
    proxyEnabled: false,
    proxyType: 'http',
    proxyHost: '',
    proxyPort: '',
    proxyUsername: '',
    proxyPassword: '',
    proxyChangeIpUrl: '',
    canvasNoise: true,
    webglNoise: true,
    audioNoise: true,
    blockWebRTC: true,
    spoofGeolocation: false,
    latitude: 0,
    longitude: 0,
  });

  const [quickProxyInput, setQuickProxyInput] = useState('');
  const [proxyInputMode, setProxyInputMode] = useState<'select' | 'quick' | 'manual'>('select');
  const [cookies, setCookies] = useState<CookieEntry[]>([]);

  useEffect(() => {
    if (profile) {
      setCookies(profile.cookies || []);
      setFormData({
        name: profile.name,
        notes: profile.notes || '',
        folder: profile.folder || '',
        browserEngine: profile.browserEngine || (localStorage.getItem('aezakmi_default_engine') as BrowserEngine) || 'camoufox',
        mobileEnabled: profile.mobileEmulation?.enabled || false,
        mobileDevice: profile.mobileEmulation?.deviceName || '',
        userAgent: profile.userAgent,
        screenWidth: profile.screenWidth,
        screenHeight: profile.screenHeight,
        language: profile.language,
        timezone: profile.timezone,
        proxyEnabled: profile.proxy?.enabled || false,
        proxyType: profile.proxy?.type || 'http',
        proxyHost: profile.proxy?.host || '',
        proxyPort: String(profile.proxy?.port || ''),
        proxyUsername: profile.proxy?.username || profile.proxy?.login || '',
        proxyPassword: profile.proxy?.password || '',
        proxyChangeIpUrl: profile.proxy?.changeIpUrl || '',
        canvasNoise: profile.antidetect.canvasNoise,
        webglNoise: profile.antidetect.webglNoise,
        audioNoise: profile.antidetect.audioNoise,
        blockWebRTC: profile.antidetect.blockWebRTC,
        spoofGeolocation: profile.antidetect.spoofGeolocation,
        latitude: profile.antidetect.geolocation?.latitude || 0,
        longitude: profile.antidetect.geolocation?.longitude || 0,
      });
    } else {
      setCookies([]);
      setFormData({
        name: '',
        notes: '',
        folder: '',
        browserEngine: (localStorage.getItem('aezakmi_default_engine') as BrowserEngine) || 'camoufox',
        mobileEnabled: false,
        mobileDevice: '',
        userAgent: 'auto',
        screenWidth: 1920,
        screenHeight: 1080,
        language: 'ru-RU',
        timezone: 'Europe/Moscow',
        proxyEnabled: false,
        proxyType: 'http',
        proxyHost: '',
        proxyPort: '',
        proxyUsername: '',
        proxyPassword: '',
        proxyChangeIpUrl: '',
        canvasNoise: true,
        webglNoise: true,
        audioNoise: true,
        blockWebRTC: true,
        spoofGeolocation: false,
        latitude: 0,
        longitude: 0,
      });
    }
    setQuickProxyInput('');
    setProxyInputMode('select');
  }, [profile, open]);

  const parseProxyString = (proxyString: string): Partial<typeof formData> | null => {
    try {
      const trimmed = proxyString.trim();

      // URL формат: protocol://username:password@host:port
      if (trimmed.includes('://')) {
        const url = new URL(trimmed);
        return {
          proxyEnabled: true,
          proxyType: url.protocol.replace(':', ''),
          proxyHost: url.hostname,
          proxyPort: url.port,
          proxyUsername: url.username || '',
          proxyPassword: url.password || '',
          proxyChangeIpUrl: '',
        };
      }

      // username:password@host:port
      if (trimmed.includes('@')) {
        const [auth, hostPort] = trimmed.split('@');
        const [username, password] = auth.split(':');
        const [host, port] = hostPort.split(':');

        return {
          proxyEnabled: true,
          proxyType: 'http',
          proxyHost: host,
          proxyPort: port,
          proxyUsername: username || '',
          proxyPassword: password || '',
          proxyChangeIpUrl: '',
        };
      }

      // host:port:username:password
      const parts = trimmed.split(':');
      if (parts.length === 4) {
        return {
          proxyEnabled: true,
          proxyType: 'http',
          proxyHost: parts[0],
          proxyPort: parts[1],
          proxyUsername: parts[2] || '',
          proxyPassword: parts[3] || '',
          proxyChangeIpUrl: '',
        };
      }

      // host:port
      if (parts.length === 2) {
        return {
          proxyEnabled: true,
          proxyType: 'http',
          proxyHost: parts[0],
          proxyPort: parts[1],
          proxyUsername: '',
          proxyPassword: '',
          proxyChangeIpUrl: '',
        };
      }
    } catch (error) {
      // Failed to parse proxy string
    }
    return null;
  };

  const handleQuickProxyApply = async () => {
    if (!quickProxyInput.trim()) {
      alert(t('profileModal.enterProxy'));
      return;
    }

    const parsed = parseProxyString(quickProxyInput);
    if (!parsed) {
      alert(t('profileModal.proxyParseFailed'));
      return;
    }

    // Автоопределение будет выполнено launcher'ом при запуске профиля
    const updatedData = { ...formData, ...parsed };

    setFormData(updatedData);
    setQuickProxyInput('');
    alert(t('profileModal.proxyApplied'));
  };

  const handleSelectProxy = (index: number) => {
    const proxy = proxies[index];
    const updatedData = {
      ...formData,
      proxyEnabled: true,
      proxyType: proxy.type,
      proxyHost: proxy.host,
      proxyPort: String(proxy.port || ''),
      proxyUsername: proxy.username || proxy.login || '',
      proxyPassword: proxy.password || '',
      proxyChangeIpUrl: proxy.changeIpUrl || '',
    };

    // Автоопределение будет выполнено launcher'ом при запуске профиля
    setFormData(updatedData);
  };

  const handleSubmit = () => {
    if (!formData.name.trim()) {
      alert(t('profileModal.enterProfileName'));
      return;
    }

    onSave({
      name: formData.name,
      notes: formData.notes,
      folder: formData.folder || undefined,
      browserEngine: formData.browserEngine,
      cookies: cookies.length > 0 ? cookies : undefined,
      userAgent: formData.userAgent,
      screenWidth: formData.screenWidth,
      screenHeight: formData.screenHeight,
      language: formData.language,
      timezone: formData.timezone,
      mobileEmulation: formData.mobileEnabled ? {
        enabled: true,
        deviceName: formData.mobileDevice || undefined,
        ...(formData.mobileDevice && MOBILE_DEVICES[formData.mobileDevice]
          ? MOBILE_DEVICES[formData.mobileDevice]
          : { isMobile: true, hasTouch: true }),
      } : undefined,
      proxy: formData.proxyEnabled ? {
        enabled: true,
        type: formData.proxyType as 'http' | 'https' | 'socks5' | 'socks4',
        host: String(formData.proxyHost || '').trim(),
        port: String(formData.proxyPort || '').trim(),
        username: String(formData.proxyUsername || '').trim() || undefined,
        password: String(formData.proxyPassword || '').trim() || undefined,
        changeIpUrl: String(formData.proxyChangeIpUrl || '').trim() || undefined,
      } : undefined,
      antidetect: {
        canvasNoise: formData.canvasNoise,
        webglNoise: formData.webglNoise,
        audioNoise: formData.audioNoise,
        blockWebRTC: formData.blockWebRTC,
        spoofGeolocation: formData.spoofGeolocation,
        geolocation: formData.spoofGeolocation ? {
          latitude: formData.latitude,
          longitude: formData.longitude,
        } : undefined,
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{profile ? t('profileModal.titleEdit') : t('profileModal.titleCreate')}</DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="basic" className="w-full">
          <TabsList className="grid w-full grid-cols-6">
            <TabsTrigger value="basic">{t('profileModal.tabBasic')}</TabsTrigger>
            <TabsTrigger value="proxy">{t('profileModal.tabProxy')}</TabsTrigger>
            <TabsTrigger value="browser">{t('profileModal.tabBrowser')}</TabsTrigger>
            <TabsTrigger value="device">{t('profileModal.tabDevice')}</TabsTrigger>
            <TabsTrigger value="cookies">{t('profileModal.tabCookies')}</TabsTrigger>
            <TabsTrigger value="antidetect">{t('profileModal.tabAntidetect')}</TabsTrigger>
          </TabsList>

          <TabsContent value="basic" className="space-y-4">
            <div>
              <Label htmlFor="name">{t('profileModal.profileName')}</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder={t('profileModal.profileNamePlaceholder')}
              />
            </div>

            <div>
              <Label htmlFor="folder">{t('profileModal.folder')}</Label>
              <Select
                value={formData.folder}
                onValueChange={(value) => setFormData({ ...formData, folder: value === '_none_' ? '' : value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t('profileModal.noFolder')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="_none_">{t('profileModal.noFolder')}</SelectItem>
                  {folders.map((folder) => (
                    <SelectItem key={folder} value={folder}>{folder}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="notes">{t('profileModal.notes')}</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                placeholder={t('profileModal.notesPlaceholder')}
                rows={3}
              />
            </div>
          </TabsContent>

          <TabsContent value="browser" className="space-y-4">
            <div>
              <Label htmlFor="userAgent">{t('profileModal.userAgent')}</Label>
              <Select value={formData.userAgent} onValueChange={(value) => setFormData({ ...formData, userAgent: value })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{t('profileModal.uaAuto')}</SelectItem>
                  <SelectItem value="firefox_win">Firefox Windows</SelectItem>
                  <SelectItem value="firefox_mac">Firefox macOS</SelectItem>
                  <SelectItem value="firefox_linux">Firefox Linux</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="screenWidth">{t('profileModal.screenWidth')}</Label>
                <Input
                  id="screenWidth"
                  type="number"
                  value={formData.screenWidth}
                  onChange={(e) => setFormData({ ...formData, screenWidth: parseInt(e.target.value) || 1920 })}
                  min={800}
                  max={3840}
                />
              </div>
              <div>
                <Label htmlFor="screenHeight">{t('profileModal.screenHeight')}</Label>
                <Input
                  id="screenHeight"
                  type="number"
                  value={formData.screenHeight}
                  onChange={(e) => setFormData({ ...formData, screenHeight: parseInt(e.target.value) || 1080 })}
                  min={600}
                  max={2160}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="language">{t('profileModal.language')} {formData.proxyEnabled && <span className="text-xs text-muted-foreground">({t('profileModal.languageAutoDetect')})</span>}</Label>
                <Select value={formData.language} onValueChange={(value) => setFormData({ ...formData, language: value })} disabled={formData.proxyEnabled}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ru-RU">Русский</SelectItem>
                    <SelectItem value="en-US">English (US)</SelectItem>
                    <SelectItem value="en-GB">English (UK)</SelectItem>
                    <SelectItem value="de-DE">Deutsch</SelectItem>
                    <SelectItem value="fr-FR">Français</SelectItem>
                    <SelectItem value="es-ES">Español</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="timezone">{t('profileModal.timezone')} {formData.proxyEnabled && <span className="text-xs text-muted-foreground">({t('profileModal.timezoneAutoDetect')})</span>}</Label>
                <Select value={formData.timezone} onValueChange={(value) => setFormData({ ...formData, timezone: value })} disabled={formData.proxyEnabled}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Europe/Moscow">Москва (UTC+3)</SelectItem>
                    <SelectItem value="Europe/London">Лондон (UTC+0)</SelectItem>
                    <SelectItem value="America/New_York">Нью-Йорк (UTC-5)</SelectItem>
                    <SelectItem value="America/Los_Angeles">Лос-Анджелес (UTC-8)</SelectItem>
                    <SelectItem value="Asia/Tokyo">Токио (UTC+9)</SelectItem>
                    <SelectItem value="Asia/Shanghai">Шанхай (UTC+8)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="device" className="space-y-4">
            <div className="flex items-center space-x-2">
              <Checkbox
                id="mobileEnabled"
                checked={formData.mobileEnabled}
                onCheckedChange={(checked) => {
                  const enabled = checked as boolean;
                  setFormData({ ...formData, mobileEnabled: enabled, mobileDevice: enabled ? formData.mobileDevice : '' });
                }}
              />
              <Label htmlFor="mobileEnabled" className="flex items-center gap-2">
                <Smartphone className="w-4 h-4" />
                {t('profileModal.mobileEmulation')}
              </Label>
            </div>

            {formData.mobileEnabled ? (
              <>
                <div>
                  <Label>{t('profileModal.selectDevice')}</Label>
                  <Select value={formData.mobileDevice} onValueChange={(value) => {
                    const device = MOBILE_DEVICES[value];
                    if (device) {
                      setFormData({
                        ...formData,
                        mobileDevice: value,
                        screenWidth: device.width || formData.screenWidth,
                        screenHeight: device.height || formData.screenHeight,
                        userAgent: device.userAgent || formData.userAgent,
                      });
                    } else {
                      setFormData({ ...formData, mobileDevice: value });
                    }
                  }}>
                    <SelectTrigger>
                      <SelectValue placeholder={t('profileModal.selectDevice')} />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.keys(MOBILE_DEVICES).map((name) => (
                        <SelectItem key={name} value={name}>{name} ({MOBILE_DEVICES[name].width}x{MOBILE_DEVICES[name].height})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {formData.mobileDevice && MOBILE_DEVICES[formData.mobileDevice] && (
                  <div className="bg-gray-50 rounded-lg p-3 text-sm space-y-1">
                    <p><strong>Разрешение:</strong> {MOBILE_DEVICES[formData.mobileDevice].width}x{MOBILE_DEVICES[formData.mobileDevice].height}</p>
                    <p><strong>DPR:</strong> {MOBILE_DEVICES[formData.mobileDevice].deviceScaleFactor}</p>
                    <p><strong>Touch:</strong> Да</p>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center gap-2 text-gray-500 py-4">
                <Monitor className="w-5 h-5" />
                <span>{t('profileModal.desktopMode')}</span>
              </div>
            )}
          </TabsContent>

          <TabsContent value="cookies" className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <Label>{t('profileModal.importCookies')}</Label>
                <p className="text-xs text-muted-foreground mt-1">
                  {t('profileModal.cookiesFormatHint')}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const progress = loadChecklistProgress();
                    const accountStep = progress['accounts'];
                    if (accountStep?.cookieData) {
                      try {
                        let parsed: CookieEntry[] = [];
                        try {
                          const json = JSON.parse(accountStep.cookieData);
                          if (Array.isArray(json)) {
                            parsed = json.map((c: Record<string, unknown>) => ({
                              name: String(c.name || ''),
                              value: String(c.value || ''),
                              domain: String(c.domain || ''),
                              path: String(c.path || '/'),
                              expires: typeof c.expirationDate === 'number' ? c.expirationDate : typeof c.expires === 'number' ? c.expires : undefined,
                              httpOnly: !!c.httpOnly,
                              secure: !!c.secure,
                              sameSite: (c.sameSite === 'no_restriction' ? 'None' : c.sameSite === 'lax' ? 'Lax' : c.sameSite === 'strict' ? 'Strict' : 'Lax') as 'Strict' | 'Lax' | 'None',
                            }));
                          }
                        } catch {
                          parsed = accountStep.cookieData.split('\n')
                            .filter((line: string) => line.trim() && !line.startsWith('#'))
                            .map((line: string) => {
                              const parts = line.split('\t');
                              if (parts.length >= 7) {
                                return { name: parts[5], value: parts[6], domain: parts[0], path: parts[2], expires: parts[4] !== '0' ? parseInt(parts[4]) : undefined, httpOnly: parts[1] === 'TRUE', secure: parts[3] === 'TRUE', sameSite: 'Lax' as const };
                              }
                              return null;
                            })
                            .filter(Boolean) as CookieEntry[];
                        }
                        if (parsed.length > 0) {
                          setCookies(prev => [...prev, ...parsed]);
                          toast.success(t('profileModal.cookiesLoadedToast', { count: String(parsed.length) }));
                        } else {
                          toast.error(t('profileModal.cookiesRecognizeFailed'));
                        }
                      } catch {
                        toast.error(t('profileModal.cookiesFileError'));
                      }
                    } else {
                      toast.info(locale === 'ru' ? 'Нет куки в чеклисте. Загрузите их на этапе 4 (Аккаунты).' : 'No cookies in checklist. Upload them in step 4 (Accounts).');
                    }
                  }}
                >
                  🍪 {locale === 'ru' ? 'Из чеклиста' : 'From Checklist'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const input = document.createElement('input');
                    input.type = 'file';
                    input.accept = '.json,.txt';
                    input.onchange = (e) => {
                      const file = (e.target as HTMLInputElement).files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (event) => {
                          try {
                            const text = event.target?.result as string;
                            let parsed: CookieEntry[] = [];
                            try {
                              const json = JSON.parse(text);
                              if (Array.isArray(json)) {
                                parsed = json.map((c: any) => ({
                                  name: c.name,
                                  value: c.value,
                                  domain: c.domain,
                                  path: c.path || '/',
                                  expires: c.expirationDate || c.expires || undefined,
                                  httpOnly: c.httpOnly || false,
                                  secure: c.secure || false,
                                  sameSite: c.sameSite === 'no_restriction' ? 'None' : c.sameSite === 'lax' ? 'Lax' : c.sameSite === 'strict' ? 'Strict' : 'Lax',
                                }));
                              }
                            } catch {
                              // Netscape TXT format
                              parsed = text.split('\n')
                                .filter(line => line.trim() && !line.startsWith('#'))
                                .map(line => {
                                  const parts = line.split('\t');
                                  if (parts.length >= 7) {
                                    return {
                                      name: parts[5],
                                      value: parts[6],
                                      domain: parts[0],
                                      path: parts[2],
                                      expires: parts[4] !== '0' ? parseInt(parts[4]) : undefined,
                                      httpOnly: parts[1] === 'TRUE',
                                      secure: parts[3] === 'TRUE',
                                      sameSite: 'Lax' as const,
                                    };
                                  }
                                  return null;
                                })
                                .filter(Boolean) as CookieEntry[];
                            }
                            if (parsed.length > 0) {
                              setCookies(prev => [...prev, ...parsed]);
                              toast.success(t('profileModal.cookiesLoadedToast', { count: String(parsed.length) }));
                            } else {
                              toast.error(t('profileModal.cookiesRecognizeFailed'));
                            }
                          } catch {
                            toast.error(t('profileModal.cookiesFileError'));
                          }
                        };
                        reader.readAsText(file);
                      }
                    };
                    input.click();
                  }}
                >
                  <Upload className="w-4 h-4 mr-1" />
                  {t('profileModal.uploadFile')}
                </Button>
                {cookies.length > 0 && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      setCookies([]);
                      toast.success(t('profileModal.allCookiesDeleted'));
                    }}
                  >
                    <Trash2 className="w-4 h-4 mr-1" />
                    {t('profileModal.clearAll')}
                  </Button>
                )}
              </div>
            </div>

            {cookies.length > 0 ? (
              <div className="border rounded-lg overflow-hidden">
                <div className="bg-gray-50 px-3 py-2 text-sm font-medium border-b">
                  {t('profileModal.cookiesLoaded', { count: String(cookies.length) })}
                </div>
                <div className="max-h-[300px] overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-gray-50 sticky top-0">
                      <tr>
                        <th className="px-3 py-1.5 text-left">{t('profileModal.cookiesDomain')}</th>
                        <th className="px-3 py-1.5 text-left">{t('profileModal.cookiesName')}</th>
                        <th className="px-3 py-1.5 text-left">{t('profileModal.cookiesValue')}</th>
                        <th className="px-3 py-1.5 text-center w-8"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {cookies.map((cookie, i) => (
                        <tr key={i} className="border-t hover:bg-gray-50">
                          <td className="px-3 py-1 text-gray-600 max-w-[120px] truncate">{cookie.domain}</td>
                          <td className="px-3 py-1 font-mono max-w-[120px] truncate">{cookie.name}</td>
                          <td className="px-3 py-1 text-gray-500 max-w-[150px] truncate">{cookie.value}</td>
                          <td className="px-3 py-1 text-center">
                            <button
                              type="button"
                              className="text-red-400 hover:text-red-600"
                              onClick={() => setCookies(prev => prev.filter((_, idx) => idx !== i))}
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="text-center text-gray-400 py-8 border rounded-lg border-dashed">
                <p className="text-lg mb-1">🍪</p>
                <p className="text-sm">{t('profileModal.noCookies')}</p>
                <p className="text-xs mt-1">{t('profileModal.noCookiesHint')}</p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="proxy" className="space-y-4">
            <div className="flex items-center space-x-2">
              <Checkbox
                id="proxyEnabled"
                checked={formData.proxyEnabled}
                onCheckedChange={(checked) => setFormData({ ...formData, proxyEnabled: checked as boolean })}
              />
              <Label htmlFor="proxyEnabled">{t('profileModal.useProxy')}</Label>
            </div>

            {formData.proxyEnabled && (
              <>
                {/* Режим выбора прокси */}
                <div className="flex gap-2 mb-4">
                  <Button
                    type="button"
                    size="sm"
                    variant={proxyInputMode === 'select' ? 'default' : 'outline'}
                    onClick={() => setProxyInputMode('select')}
                  >
                    {t('profileModal.selectFromList')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={proxyInputMode === 'quick' ? 'default' : 'outline'}
                    onClick={() => setProxyInputMode('quick')}
                  >
                    <Zap className="w-4 h-4 mr-1" />
                    {t('profileModal.quickInput')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={proxyInputMode === 'manual' ? 'default' : 'outline'}
                    onClick={() => setProxyInputMode('manual')}
                  >
                    {t('profileModal.manualInput')}
                  </Button>
                  {onOpenProxys && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={onOpenProxys}
                      className="bg-[#75C948]/10 border-2 border-[#75C948]/40 hover:border-[#75C948] hover:bg-[#75C948]/20 px-3 py-2"
                    >
                      <ProxysLogo size="sm" />
                    </Button>
                  )}
                  {onOpenPsb && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={onOpenPsb}
                      className="bg-[#5AA4AD]/10 border-2 border-[#5AA4AD]/40 hover:border-[#5AA4AD] hover:bg-[#5AA4AD]/20 px-3 py-2"
                    >
                      <PsbLogo size="sm" />
                    </Button>
                  )}
                </div>

                {/* Что сейчас назначено профилю — видно в любом режиме ввода */}
                {formData.proxyHost && formData.proxyPort ? (
                  <div className="flex items-center gap-2 p-3 rounded-lg bg-[#75C948]/10 border border-[#75C948]/40">
                    <Check className="w-4 h-4 text-[#4e9a26] flex-shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold truncate">
                        {formData.proxyType.toUpperCase()}://{formData.proxyHost}:{formData.proxyPort}
                      </div>
                      <div className="text-xs text-gray-600">
                        {formData.proxyUsername
                          ? `${formData.proxyUsername}:***`
                          : t('common.noAuth')}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setFormData({
                          ...formData,
                          proxyHost: '',
                          proxyPort: '',
                          proxyUsername: '',
                          proxyPassword: '',
                          proxyChangeIpUrl: '',
                        })
                      }
                    >
                      {t('profileModal.clearProxy')}
                    </Button>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
                    {t('profileModal.noProxySelected')}
                  </div>
                )}

                {/* Выбор из списка */}
                {proxyInputMode === 'select' && (
                  <div>
                    <Label>{t('profileModal.selectProxyFromList')}</Label>
                    {proxies.length === 0 ? (
                      <div className="text-sm text-gray-600 p-4 bg-gray-50 rounded-lg">
                        {t('profileModal.noSavedProxies')}
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-56 overflow-y-auto border rounded-lg p-2">
                        {proxies.map((proxy, index) => {
                          // Выбранным считаем тот, чьи адрес и порт уже лежат в форме
                          const isSelected =
                            formData.proxyHost === proxy.host &&
                            formData.proxyPort === String(proxy.port || '');

                          return (
                            <button
                              key={proxy.id || index}
                              type="button"
                              onClick={() => handleSelectProxy(index)}
                              className={`w-full text-left p-3 rounded-lg border-2 transition-colors ${
                                isSelected
                                  ? 'border-[#75C948] bg-[#75C948]/10'
                                  : 'border-gray-200 hover:bg-gray-50 hover:border-gray-300'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                {proxy.metadata?.countryCode && (
                                  <span
                                    className={`fi fi-${proxy.metadata.countryCode}`}
                                    style={{ fontSize: '1.1em' }}
                                  />
                                )}
                                <span className="font-semibold text-sm flex-1 truncate">
                                  {proxy.name || `${proxy.host}:${proxy.port}`}
                                </span>
                                <span className="text-[10px] uppercase text-gray-500 border rounded px-1.5 py-0.5">
                                  {proxy.type}
                                </span>
                                {isSelected && <Check className="w-4 h-4 text-[#4e9a26] flex-shrink-0" />}
                              </div>
                              <div className="text-xs text-gray-600 mt-1">
                                {proxy.username ? `${proxy.username}:***` : t('common.noAuth')}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Быстрый ввод */}
                {proxyInputMode === 'quick' && (
                  <div className="space-y-3">
                    <div>
                      <Label htmlFor="quickProxy">{t('profileModal.pasteProxy')}</Label>
                      <div className="flex gap-2">
                        <Input
                          id="quickProxy"
                          value={quickProxyInput}
                          onChange={(e) => setQuickProxyInput(e.target.value)}
                          placeholder="socks5://user:pass@127.0.0.1:1080"
                          className="font-mono"
                        />
                        <Button type="button" onClick={handleQuickProxyApply}>
                          {t('common.apply')}
                        </Button>
                      </div>
                    </div>
                    <div className="bg-blue-50 p-3 rounded-lg text-sm">
                      <p className="font-semibold mb-1">{t('profileModal.supportedFormats')}</p>
                      <ul className="text-xs space-y-1 text-gray-700">
                        <li>• protocol://username:password@host:port</li>
                        <li>• username:password@host:port</li>
                        <li>• host:port:username:password</li>
                        <li>• protocol://host:port</li>
                        <li>• host:port</li>
                      </ul>
                    </div>
                  </div>
                )}

                {/* Ручной ввод */}
                {proxyInputMode === 'manual' && (
                  <>
                    <div className="grid grid-cols-3 gap-4">
                      <div>
                        <Label htmlFor="proxyType">{t('profileModal.proxyType')}</Label>
                        <Select value={formData.proxyType} onValueChange={(value) => setFormData({ ...formData, proxyType: value })}>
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
                        <Label htmlFor="proxyHost">{t('profileModal.proxyHost')}</Label>
                        <Input
                          id="proxyHost"
                          value={formData.proxyHost}
                          onChange={(e) => setFormData({ ...formData, proxyHost: e.target.value })}
                          placeholder="127.0.0.1"
                        />
                      </div>
                      <div>
                        <Label htmlFor="proxyPort">{t('profileModal.proxyPort')}</Label>
                        <Input
                          id="proxyPort"
                          value={formData.proxyPort}
                          onChange={(e) => setFormData({ ...formData, proxyPort: e.target.value })}
                          placeholder="1080"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="proxyUsername">{t('profileModal.proxyLogin')}</Label>
                        <Input
                          id="proxyUsername"
                          value={formData.proxyUsername}
                          onChange={(e) => setFormData({ ...formData, proxyUsername: e.target.value })}
                          placeholder="username"
                        />
                      </div>
                      <div>
                        <Label htmlFor="proxyPassword">{t('profileModal.proxyPassword')}</Label>
                        <Input
                          id="proxyPassword"
                          type="password"
                          value={formData.proxyPassword}
                          onChange={(e) => setFormData({ ...formData, proxyPassword: e.target.value })}
                          placeholder="password"
                        />
                      </div>
                    </div>
                  </>
                )}

                {/* Текущие настройки прокси */}
                {formData.proxyHost && formData.proxyPort && (
                  <div className="bg-green-50 p-3 rounded-lg border border-green-200">
                    <p className="text-sm font-semibold text-green-800 mb-1">{t('profileModal.currentProxy')}</p>
                    <p className="text-sm text-green-700 font-mono">
                      {formData.proxyType.toUpperCase()}://{formData.proxyHost}:{formData.proxyPort}
                      {formData.proxyUsername && ` (${formData.proxyUsername})`}
                    </p>
                  </div>
                )}
              </>
            )}
          </TabsContent>

          <TabsContent value="antidetect" className="space-y-4">
            <div className="space-y-3">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="canvasNoise"
                  checked={formData.canvasNoise}
                  onCheckedChange={(checked) => setFormData({ ...formData, canvasNoise: checked as boolean })}
                />
                <Label htmlFor="canvasNoise">{t('profileModal.canvasNoise')}</Label>
              </div>

              <div className="flex items-center space-x-2">
                <Checkbox
                  id="webglNoise"
                  checked={formData.webglNoise}
                  onCheckedChange={(checked) => setFormData({ ...formData, webglNoise: checked as boolean })}
                />
                <Label htmlFor="webglNoise">{t('profileModal.webglNoise')}</Label>
              </div>

              <div className="flex items-center space-x-2">
                <Checkbox
                  id="audioNoise"
                  checked={formData.audioNoise}
                  onCheckedChange={(checked) => setFormData({ ...formData, audioNoise: checked as boolean })}
                />
                <Label htmlFor="audioNoise">{t('profileModal.audioNoise')}</Label>
              </div>

              <div className="flex items-center space-x-2">
                <Checkbox
                  id="blockWebRTC"
                  checked={formData.blockWebRTC}
                  onCheckedChange={(checked) => setFormData({ ...formData, blockWebRTC: checked as boolean })}
                />
                <Label htmlFor="blockWebRTC">{t('profileModal.blockWebRTC')}</Label>
              </div>

              <div className="flex items-center space-x-2">
                <Checkbox
                  id="spoofGeolocation"
                  checked={formData.spoofGeolocation}
                  onCheckedChange={(checked) => setFormData({ ...formData, spoofGeolocation: checked as boolean })}
                />
                <Label htmlFor="spoofGeolocation">{t('profileModal.spoofGeolocation')}</Label>
              </div>

              {formData.spoofGeolocation && (
                <div className="grid grid-cols-2 gap-4 ml-6">
                  <div>
                    <Label htmlFor="latitude">{t('profileModal.latitude')}</Label>
                    <Input
                      id="latitude"
                      type="number"
                      step="0.000001"
                      value={formData.latitude}
                      onChange={(e) => setFormData({ ...formData, latitude: parseFloat(e.target.value) || 0 })}
                      placeholder="55.7558"
                    />
                  </div>
                  <div>
                    <Label htmlFor="longitude">{t('profileModal.longitude')}</Label>
                    <Input
                      id="longitude"
                      type="number"
                      step="0.000001"
                      value={formData.longitude}
                      onChange={(e) => setFormData({ ...formData, longitude: parseFloat(e.target.value) || 0 })}
                      placeholder="37.6176"
                    />
                  </div>
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button onClick={handleSubmit}>
            {t('profileModal.saveProfile')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ProfileModal;