import { useState, useEffect, useRef, useCallback } from 'react';
import { open as shellOpen } from '@tauri-apps/plugin-shell';
import { Plus, Search, Play, Edit, Copy, Trash2, Globe, Folder, Puzzle, BarChart3, Settings, Download, Upload, RefreshCw, Cookie, Smartphone, Monitor, ListChecks, KeyRound, Cloud, ExternalLink } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';
import { ru } from '@/locales/ru';
import { en } from '@/locales/en';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import ProfileModal from '@/components/ProfileModal';
import ProxyModal from '@/components/ProxyModal';
import ProxysIntegration from '@/components/ProxysIntegration';
import PsbIntegration from '@/components/PsbIntegration';
import UpdateDialog from '@/components/UpdateDialog';
import CookieBotModal from '@/components/CookieBotModal';
import ChecklistGuide from '@/components/ChecklistGuide';
import { toast } from 'sonner';
import { Profile, Proxy, BrowserEngine, CookieEntry } from '@/types';
import { launchProfile } from '@/lib/launchProfile';
import { safeConfirm, safePrompt } from '@/lib/safeDialog';
import { checkForUpdates, downloadUpdate, installUpdate, UpdateInfo, setLastUpdateCheck, getCurrentVersion } from '@/lib/updater';
import { getGate, setGate, retryGate, UPDATE_GATE_EVENT } from '@/lib/updateGate';
import { checkProxy } from '@/lib/proxyCheck';
import { changeProxyIp, findChangeIpUrl } from '@/lib/changeIp';
import { hasCap, requireCap, capPlan } from '@/lib/caps';
import {
  getCamoufoxStatus,
  checkCamoufoxUpdate,
  downloadCamoufox as downloadCamoufoxCmd,
  markCamoufoxUpdateCheck,
  type CamoufoxUpdateInfo,
} from '@/lib/camoufox';
import { getStoredLicense, deactivateLicense, getRemainingTime, SITE_URL, LICENSE_CHANGED_EVENT, type ServerLicense } from '@/lib/license';
import {
  recordChanges,
  scheduleSync,
  syncNow,
  startSyncLoop,
  mergeIncoming,
  stripVolatile,
  getSyncStatus,
  isSyncEnabled,
  setSyncEnabled,
  resetSyncState,
  SYNC_EVENT,
  type IncomingItem,
  type SyncCollection,
} from '@/lib/sync';
import { getRemoteConfig, startRemoteConfigLoop, isBelowMinVersion, REMOTE_CONFIG_EVENT } from '@/lib/remoteConfig';
import { ProxysLogo } from '@/components/ProxysLogo';
import { PsbLogo } from '@/components/PsbLogo';
import { daysLeft } from '@/lib/proxys-api';

const Dashboard = () => {
  const { t, locale, setLocale } = useTranslation();
  const [activeView, setActiveView] = useState('profiles');
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [proxies, setProxies] = useState<Proxy[]>([]);
  const [selectedProfiles, setSelectedProfiles] = useState<Set<string>>(new Set());
  const [searchTerm, setSearchTerm] = useState('');
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isProxyModalOpen, setIsProxyModalOpen] = useState(false);
  const [isProxysModalOpen, setIsProxysModalOpen] = useState(false);
  const [isPsbModalOpen, setIsPsbModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [folders, setFolders] = useState<string[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  // Cookie Robot
  const [cookieBotProfile, setCookieBotProfile] = useState<Profile | null>(null);
  const [isCookieBotModalOpen, setIsCookieBotModalOpen] = useState(false);
  // Default browser engine setting
  const [defaultEngine, setDefaultEngine] = useState<BrowserEngine>(
    () => (localStorage.getItem('aezakmi_default_engine') as BrowserEngine) || 'camoufox'
  );
  // Camoufox download state
  const [camoufoxDownloading, setCamoufoxDownloading] = useState(false);
  const [camoufoxProgress, setCamoufoxProgress] = useState<{ stage: string; percent: number; message: string; speed?: string; version?: string }>({ stage: '', percent: 0, message: '' });
  const [camoufoxInstalled, setCamoufoxInstalled] = useState<boolean | null>(null);
  const [camoufoxVersion, setCamoufoxVersion] = useState<string | null>(null);
  const [camoufoxUpdate, setCamoufoxUpdate] = useState<CamoufoxUpdateInfo | null>(null);
  /** install — первая установка с блокирующим оверлеем; update — фоновое обновление, профили можно запускать */
  const [camoufoxMode, setCamoufoxMode] = useState<'install' | 'update'>('install');
  const [camoufoxChecking, setCamoufoxChecking] = useState(false);
  // Шлюз обязательных обновлений: пока что-то качается/не установлено — профили не запускаются
  const [gate, setGateState] = useState(getGate);
  useEffect(() => {
    const onGate = () => setGateState(getGate());
    window.addEventListener(UPDATE_GATE_EVENT, onGate);
    return () => window.removeEventListener(UPDATE_GATE_EVENT, onGate);
  }, []);
  const [changingIpFor, setChangingIpFor] = useState<string | null>(null);
  const [funPhraseIndex, setFunPhraseIndex] = useState(0);

  // Лицензия и синхронизация между устройствами
  const [licenseInfo, setLicenseInfo] = useState<ServerLicense | null>(() => getStoredLicense()?.license ?? null);
  const [syncStatus, setSyncStatus] = useState(getSyncStatus);
  const [syncing, setSyncing] = useState(false);
  /** Последнее состояние, которое уже отправлено/получено — чтобы находить локальные правки */
  const syncSnapshot = useRef<{ profiles: Profile[]; proxies: Proxy[]; folders: string[] }>({ profiles: [], proxies: [], folders: [] });
  const syncLoaded = useRef(false);
  // Удалённая конфигурация: объявления и флаги функций меняются в админке без обновления приложения
  const [remoteCfg, setRemoteCfg] = useState(getRemoteConfig);
  useEffect(() => {
    const stop = startRemoteConfigLoop();
    const onChange = () => setRemoteCfg(getRemoteConfig());
    window.addEventListener(REMOTE_CONFIG_EVENT, onChange);
    return () => {
      stop();
      window.removeEventListener(REMOTE_CONFIG_EVENT, onChange);
    };
  }, []);


  // Загрузка данных из localStorage + проверка Camoufox
  useEffect(() => {
    const savedProfiles = localStorage.getItem('aezakmi_profiles');
    const savedProxies = localStorage.getItem('aezakmi_proxies');
    const savedFolders = localStorage.getItem('aezakmi_folders');

    if (savedProfiles) {
      // Миграция: старые профили с browserEngine='chromium' → 'camoufox'
      const parsed = JSON.parse(savedProfiles) as Profile[];
      const migrated = parsed.map((p: Profile) => ({
        ...p,
        browserEngine: ((p.browserEngine as string) === 'chromium' || !p.browserEngine) ? 'camoufox' as BrowserEngine : p.browserEngine,
      }));
      setProfiles(migrated);
      // Сохраняем миграцию
      if (JSON.stringify(parsed) !== JSON.stringify(migrated)) {
        localStorage.setItem('aezakmi_profiles', JSON.stringify(migrated));
      }
    }
    const loadedProxies: Proxy[] = savedProxies ? JSON.parse(savedProxies) : [];
    setProxies(loadedProxies);
    let loadedFolders: string[];
    if (savedFolders) {
      loadedFolders = JSON.parse(savedFolders);
    } else {
      // Default folders based on locale
      loadedFolders = locale === 'en'
        ? ['Work', 'Personal', 'Testing']
        : ['Работа', 'Личное', 'Тестовые'];
    }
    setFolders(loadedFolders);
    // Снимок для синхронизации. Если устройство ещё ни разу не синхронизировалось,
    // снимок пустой — тогда всё, что лежит локально, уйдёт на сервер первой же синхронизацией
    // (раньше такие данные считались «уже отправленными» и на сервер не попадали).
    const neverSynced = !getSyncStatus().lastSyncAt;
    syncSnapshot.current = neverSynced
      ? { profiles: [], proxies: [], folders: [] }
      : {
          profiles: savedProfiles ? (JSON.parse(savedProfiles) as Profile[]) : [],
          proxies: loadedProxies,
          folders: savedFolders ? loadedFolders : [],
        };
    syncLoaded.current = true;

    // Camoufox проверяется при КАЖДОМ запуске: не установлен — ставим, устарел — обновляем.
    // До завершения запуск профилей заблокирован (updateGate).
    (async () => {
      try {
        const status = await getCamoufoxStatus();
        setCamoufoxInstalled(status.installed);
        setCamoufoxVersion(status.version);
        if (!status.installed) {
          setGate('camoufox', { blocked: true, reason: t('camoufox.gateNotInstalled') });
          startCamoufoxDownload('install');
        } else {
          runCamoufoxUpdateCheck(false);
        }
      } catch {
        setCamoufoxInstalled(false);
        setGate('camoufox', { blocked: true, reason: t('camoufox.gateNotInstalled'), retryable: true });
      }
    })();
  }, []);

  // Слушаем прогресс скачивания Camoufox
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        unlisten = await listen<{ stage: string; percent: number; message: string; speed?: string; version?: string }>('camoufox-progress', (event) => {
          setCamoufoxProgress(event.payload);
          if (event.payload.stage === 'done') {
            setCamoufoxDownloading(false);
            setCamoufoxInstalled(true);
          }
        });
      } catch (e) {}
    })();
    return () => { if (unlisten) unlisten(); };
  }, []);

  // Ротация прикольных фраз при скачивании
  const funPhrases = locale === 'en' ? en.funPhrases : ru.funPhrases;

  useEffect(() => {
    if (!camoufoxDownloading) return;
    const interval = setInterval(() => {
      setFunPhraseIndex(prev => (prev + 1) % funPhrases.length);
    }, 3000);
    return () => clearInterval(interval);
  }, [camoufoxDownloading]);

  // Сохранение профилей
  const saveProfiles = (newProfiles: Profile[]) => {
    setProfiles(newProfiles);
    localStorage.setItem('aezakmi_profiles', JSON.stringify(newProfiles));
  };

  // Сохранение прокси
  const saveProxies = (newProxies: Proxy[]) => {
    setProxies(newProxies);
    localStorage.setItem('aezakmi_proxies', JSON.stringify(newProxies));
  };

  // Сохранение папок
  const saveFolders = (newFolders: string[]) => {
    setFolders(newFolders);
    localStorage.setItem('aezakmi_folders', JSON.stringify(newFolders));
  };

  // ─── Синхронизация между устройствами ──────────────────────────────────
  const proxyId = (p: Proxy) => String(p.id || `${p.host}:${p.port}:${p.username || p.login || ''}`);

  /** Применяет изменения с других устройств. Снимок обновляем до setState, чтобы не отправить их обратно. */
  const applyIncoming = useCallback((collection: SyncCollection, items: IncomingItem[]) => {
    if (collection === 'profiles') {
      setProfiles(prev => {
        const merged = mergeIncoming<Profile>(prev, items, p => p.id, (data, existing) => ({
          ...(data as Profile),
          status: existing?.status ?? 'ready',
          lastUsed: existing?.lastUsed,
          usageCount: existing?.usageCount,
        }));
        syncSnapshot.current.profiles = merged;
        localStorage.setItem('aezakmi_profiles', JSON.stringify(merged));
        return merged;
      });
    } else if (collection === 'proxies') {
      setProxies(prev => {
        const merged = mergeIncoming<Proxy>(prev, items, proxyId, (data, existing) => ({ ...(data as Proxy), status: existing?.status ?? 'unchecked' }));
        syncSnapshot.current.proxies = merged;
        localStorage.setItem('aezakmi_proxies', JSON.stringify(merged));
        return merged;
      });
    } else if (collection === 'folders') {
      setFolders(prev => {
        const merged = mergeIncoming<{ name: string }>(prev.map(name => ({ name })), items, f => f.name, data => ({ name: String((data as any)?.name ?? '') }))
          .map(f => f.name)
          .filter(Boolean);
        syncSnapshot.current.folders = merged;
        localStorage.setItem('aezakmi_folders', JSON.stringify(merged));
        return merged;
      });
    }
  }, []);

  // Любое изменение профилей/прокси/папок → в очередь и на сервер
  useEffect(() => {
    if (!syncLoaded.current) return;
    const snap = syncSnapshot.current;
    const changed = [
      recordChanges('profiles', snap.profiles, profiles, p => p.id, p => stripVolatile(p)),
      recordChanges('proxies', snap.proxies, proxies, proxyId, p => stripVolatile(p as Record<string, any>)),
      recordChanges('folders', snap.folders.map(name => ({ name })), folders.map(name => ({ name })), f => f.name),
    ].some(Boolean);
    syncSnapshot.current = { profiles, proxies, folders };
    if (changed) scheduleSync(applyIncoming);
  }, [profiles, proxies, folders, applyIncoming]);

  // Фоновая синхронизация и индикатор состояния
  useEffect(() => {
    // Синхронизация входит не во все тарифы: без возможности цикл не запускаем
    const stop = hasCap('sync') ? startSyncLoop(applyIncoming) : () => {};
    const onSync = () => setSyncStatus(getSyncStatus());
    const onLicense = () => setLicenseInfo(getStoredLicense()?.license ?? null);
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener(LICENSE_CHANGED_EVENT, onLicense);
    return () => {
      stop();
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener(LICENSE_CHANGED_EVENT, onLicense);
    };
  }, [applyIncoming]);

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      await syncNow(applyIncoming);
      const status = getSyncStatus();
      if (status.lastError) toast.error(status.lastError);
      else toast.success(t('license.synced'));
    } finally {
      setSyncing(false);
    }
  };

  const handleChangeKey = async () => {
    if (!(await safeConfirm(t('license.changeKeyConfirm')))) return;
    await syncNow(applyIncoming).catch(() => {});
    await deactivateLicense();
    resetSyncState();
  };



  // Создание/редактирование профиля
  const handleSaveProfile = (profileData: Omit<Profile, 'id' | 'createdAt' | 'status'>) => {
    if (editingProfile) {
      // Редактирование — используем функциональный updater чтобы избежать stale state
      const editId = editingProfile.id;
      setProfiles(prev => {
        const updatedProfiles = prev.map(p => {
          if (p.id !== editId) return p;
          // Явная пересборка профиля: все поля из profileData заменяют старые
          const updated: Profile = {
            ...p,
            ...profileData,
            proxy: profileData.proxy ?? undefined, // явно заменяем прокси (даже если undefined)
            updatedAt: new Date().toISOString(),
          };
          return updated;
        });
        localStorage.setItem('aezakmi_profiles', JSON.stringify(updatedProfiles));
        return updatedProfiles;
      });
      toast.success(t('profiles.updated', { name: profileData.name }));
    } else {
      // Создание
      const newProfile: Profile = {
        ...profileData,
        id: Date.now().toString(),
        createdAt: new Date().toISOString(),
        status: 'inactive'
      };
      setProfiles(prev => {
        const updated = [...prev, newProfile];
        localStorage.setItem('aezakmi_profiles', JSON.stringify(updated));
        return updated;
      });
      toast.success(t('profiles.created', { name: profileData.name }));
    }
    setIsProfileModalOpen(false);
    setEditingProfile(null);
  };

  // Скачивание Camoufox: install — первая установка, update — фоновое обновление
  const startCamoufoxDownload = async (mode: 'install' | 'update', version?: string) => {
    if (camoufoxDownloading) return;
    setCamoufoxMode(mode);
    setCamoufoxDownloading(true);
    setCamoufoxProgress({ stage: 'download', percent: 0, message: t('profiles.downloading'), version });
    setGate('camoufox', {
      blocked: true,
      reason: mode === 'update' ? t('camoufox.gateUpdating', { version: version || '' }) : t('camoufox.gateNotInstalled'),
      progress: 0,
    });
    try {
      await downloadCamoufoxCmd(version);
      const status = await getCamoufoxStatus();
      setCamoufoxInstalled(status.installed);
      setCamoufoxVersion(status.version);
      setCamoufoxUpdate(null);
      setGate('camoufox', { blocked: !status.installed, reason: status.installed ? '' : t('camoufox.gateNotInstalled'), retryable: !status.installed });
      if (mode === 'update') {
        toast.success(t('camoufox.updated', { version: status.version || '' }));
      }
    } catch (err: any) {
      toast.error(mode === 'update' ? t('camoufox.updateError') : t('camoufox.installError'), {
        description: err?.message || String(err),
      });
      setGate('camoufox', { blocked: true, reason: t('camoufox.gateFailed'), retryable: true });
    } finally {
      setCamoufoxDownloading(false);
    }
  };

  const handleDownloadCamoufox = () => startCamoufoxDownload('install');

  // Повтор для шлюза обновлений (кнопка в баннере)
  const retryCamoufox = () => {
    if (camoufoxDownloading) return;
    if (!camoufoxInstalled) startCamoufoxDownload('install');
    else runCamoufoxUpdateCheck(false);
  };

  // Проверка новой версии Camoufox на GitHub; при автообновлении сразу качаем в фоне
  const runCamoufoxUpdateCheck = async (manual: boolean) => {
    setCamoufoxChecking(true);
    try {
      const info = await checkCamoufoxUpdate();
      markCamoufoxUpdateCheck();
      setCamoufoxUpdate(info);
      if (info.updateAvailable) {
        // Обновление обязательное: качаем сразу, профили — после установки
        toast.info(t('camoufox.updateStarting', { version: info.latestVersion, size: String(info.sizeMb) }));
        await startCamoufoxDownload('update', info.latestVersion);
      } else {
        setGate('camoufox', { blocked: false });
        if (manual) toast.success(t('camoufox.upToDate', { version: info.latestVersion }));
      }
    } catch (err: any) {
      // Нет связи с зеркалом/GitHub — работаем на установленной версии, не блокируем
      setGate('camoufox', { blocked: false });
      if (manual) {
        toast.error(t('camoufox.updateCheckFailed'), { description: err?.message || String(err) });
      }
    } finally {
      setCamoufoxChecking(false);
    }
  };

  // Запуск профиля
  const handleLaunchProfile = async (profileId: string) => {
    if (remoteCfg.maintenance.enabled) {
      toast.error(remoteCfg.maintenance.text || t('remote.maintenance'));
      return;
    }
    const profile = profiles.find(p => p.id === profileId);
    if (!profile) return;

    // Обязательные обновления: пока Camoufox/приложение не актуальны — запуск запрещён
    const currentGate = getGate();
    if (currentGate.blocked) {
      toast.error(t('updateGate.blockedTitle'), { description: currentGate.reasons.join(' · ') });
      return;
    }
    if (!camoufoxInstalled) {
      toast.info(t('camoufox.installingToast'), { description: t('camoufox.installingDescription') });
      if (!camoufoxDownloading) startCamoufoxDownload('install');
      return;
    }

    toast.info(t('profiles.launchingProfile', { name: profile.name }), {
      description: t('profiles.launchingDescription')
    });

    try {
      await launchProfile(profile);

      const updatedProfiles = profiles.map(p =>
        p.id === profileId ? { ...p, status: 'active' as const } : p
      );
      saveProfiles(updatedProfiles);

      toast.success(t('profiles.profileActive', { name: profile.name }), {
        description: t('profiles.profileActiveDescription')
      });
    } catch (err: any) {
      console.error('launchProfile error', err);
      toast.error(t('profiles.launchFailed'), {
        description: err?.message || String(err)
      });
    }
  };

  // Редактирование профиля
  const handleEditProfile = (profileId: string) => {
    const profile = profiles.find(p => p.id === profileId);
    if (profile) {
      setEditingProfile(profile);
      setIsProfileModalOpen(true);
    }
  };

  // Клонирование профиля
  const handleCloneProfile = (profileId: string) => {
    const profile = profiles.find(p => p.id === profileId);
    if (profile) {
      const clonedProfile: Profile = {
        ...profile,
        id: Date.now().toString(),
        name: `${profile.name} (${t('profiles.copy')})`,
        createdAt: new Date().toISOString(),
        status: 'inactive'
      };
      saveProfiles([...profiles, clonedProfile]);
      toast.success(t('profiles.cloned', { name: profile.name }));
    }
  };

  // Удаление профиля (ИСПРАВЛЕНО: использует Tauri dialog)
  const handleDeleteProfile = async (profileId: string) => {
    const profile = profiles.find(p => p.id === profileId);
    if (profile) {
      const confirmed = await safeConfirm(t('profiles.confirmDelete', { name: profile.name }));

      if (confirmed) {
        saveProfiles(profiles.filter(p => p.id !== profileId));
        selectedProfiles.delete(profileId);
        setSelectedProfiles(new Set(selectedProfiles));
        toast.success(t('profiles.deleted', { name: profile.name }));
      }
    }
  };

  // Выбор профиля
  const toggleProfileSelection = (profileId: string) => {
    const newSelected = new Set(selectedProfiles);
    if (newSelected.has(profileId)) {
      newSelected.delete(profileId);
    } else {
      newSelected.add(profileId);
    }
    setSelectedProfiles(newSelected);
  };

  // Выбрать все
  const toggleSelectAll = () => {
    if (selectedProfiles.size === filteredProfiles.length) {
      setSelectedProfiles(new Set());
    } else {
      setSelectedProfiles(new Set(filteredProfiles.map(p => p.id)));
    }
  };

  // Запуск выбранных
  const handleLaunchSelected = () => {
    if (!requireCap('bulk', t)) return;
    const currentGate = getGate();
    if (currentGate.blocked) {
      toast.error(t('updateGate.blockedTitle'), { description: currentGate.reasons.join(' · ') });
      return;
    }
    selectedProfiles.forEach(id => handleLaunchProfile(id));
    toast.success(t('profiles.launchedCount', { count: selectedProfiles.size }));
  };

  // Смена IP по ссылке провайдера (мобильные прокси) + повторная проверка выходного IP
  const handleChangeIp = async (profile: Profile) => {
    const url = findChangeIpUrl(profile, proxies);
    if (!url || !profile.proxy) return;
    if (!requireCap('change_ip', t)) return;
    const key = profile.id;
    setChangingIpFor(key);
    const toastId = toast.loading(t('proxies.changingIp'));
    try {
      const result = await changeProxyIp(url, profile.proxy);
      if (!result.ok) {
        toast.error(t('proxies.ipChangeFailed'), { id: toastId, description: result.message });
        return;
      }
      const geo = result.check;
      const where = geo?.ok ? [geo.country, geo.city].filter(Boolean).join(', ') : '';
      toast.success(t('proxies.ipChanged'), {
        id: toastId,
        description: geo?.ok ? `IP ${geo.ip}${where ? ` — ${where}` : ''}` : result.message,
      });
      // Обновляем карточку прокси в списке (флаг, IP, время смены)
      if (geo?.ok) {
        const matchKey = (p: Proxy) => p.host === profile.proxy!.host && String(p.port) === String(profile.proxy!.port) && (p.username || p.login || '') === (profile.proxy!.username || profile.proxy!.login || '');
        const updated = proxies.map(p => matchKey(p) ? {
          ...p,
          status: 'working' as const,
          lastIpChange: new Date().toISOString(),
          metadata: { ...p.metadata, country: geo.country, countryCode: geo.countryCode, city: geo.city, exitIp: geo.ip, timezone: geo.timezone, checkedAt: new Date().toISOString() },
        } : p);
        saveProxies(updated);
      }
    } finally {
      setChangingIpFor(null);
    }
  };

  const handleChangeIpForProxy = async (index: number) => {
    const proxy = proxies[index];
    if (!proxy.changeIpUrl) return;
    if (!requireCap('change_ip', t)) return;
    const toastId = toast.loading(t('proxies.changingIp'));
    const result = await changeProxyIp(proxy.changeIpUrl, proxy);
    if (!result.ok) {
      toast.error(t('proxies.ipChangeFailed'), { id: toastId, description: result.message });
      return;
    }
    const geo = result.check;
    toast.success(t('proxies.ipChanged'), {
      id: toastId,
      description: geo?.ok ? `IP ${geo.ip} — ${[geo.country, geo.city].filter(Boolean).join(', ')}` : result.message,
    });
    const updated = [...proxies];
    updated[index] = {
      ...proxy,
      status: geo?.ok ? 'working' : proxy.status,
      lastIpChange: new Date().toISOString(),
      metadata: geo?.ok ? { ...proxy.metadata, country: geo.country, countryCode: geo.countryCode, city: geo.city, exitIp: geo.ip, timezone: geo.timezone, checkedAt: new Date().toISOString() } : proxy.metadata,
    };
    saveProxies(updated);
  };

  // Удаление выбранных
  const handleDeleteSelected = async () => {
    const confirmed = await safeConfirm(t('profiles.confirmDeleteMultiple', { count: selectedProfiles.size }));

    if (confirmed) {
      saveProfiles(profiles.filter(p => !selectedProfiles.has(p.id)));
      setSelectedProfiles(new Set());
      toast.success(t('profiles.deletedCount', { count: selectedProfiles.size }));
    }
  };

  // Экспорт профилей
  const handleExportProfiles = () => {
    const dataStr = JSON.stringify(profiles, null, 2);
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `aezakmi_profiles_${new Date().toISOString().split('T')[0]}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(t('profiles.exportSuccess'));
  };

  // Импорт профилей
  const handleImportProfiles = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          try {
            const importedProfiles = JSON.parse(event.target?.result as string);
            if (Array.isArray(importedProfiles)) {
              saveProfiles([...profiles, ...importedProfiles]);
              toast.success(t('profiles.importedCount', { count: importedProfiles.length }));
            } else {
              toast.error(t('profiles.invalidFormat'));
            }
          } catch {
            toast.error(t('profiles.readError'));
          }
        };
        reader.readAsText(file);
      }
    };
    input.click();
  };

  // Добавление прокси
  const handleAddProxies = (newProxies: Proxy[]) => {
    // Normalize username/login fields to avoid mismatch between parsers and launcher
    const normalized = newProxies.map(p => ({
      ...p,
      username: p.username || p.login || undefined,
      login: p.login || p.username || undefined,
    }));

    // Повторный импорт того же прокси обновляет запись, а не плодит дубли.
    // Логин входит в ключ: у резидентных пулов (PSB) адрес и порт общие,
    // а сессии различаются именно логином.
    const keyOf = (p: Proxy) => `${p.type}://${p.host}:${p.port}#${p.username || ''}`;
    const merged = [...proxies];
    let added = 0;
    let updated = 0;

    for (const proxy of normalized) {
      const existing = merged.findIndex(p => keyOf(p) === keyOf(proxy));
      if (existing >= 0) {
        merged[existing] = { ...merged[existing], ...proxy };
        updated++;
      } else {
        merged.push(proxy);
        added++;
      }
    }

    saveProxies(merged);
    toast.success(
      updated > 0
        ? t('proxies.addedAndUpdated', { added: String(added), updated: String(updated) })
        : t('proxies.addedCount', { count: String(added) }),
    );
    setIsProxyModalOpen(false);
  };

  // Удаление прокси
  const handleDeleteProxy = async (index: number) => {
    const proxy = proxies[index];
    const confirmed = await safeConfirm(t('proxies.confirmDelete', { host: proxy.host, port: proxy.port }));

    if (confirmed) {
      saveProxies(proxies.filter((_, i) => i !== index));
      toast.success(t('proxies.deleted'));
    }
  };

  // Тест прокси
  const handleTestProxy = async (index: number) => {
    const proxy = proxies[index];
    const toastId = toast.loading(t('proxies.testing', { host: proxy.host, port: String(proxy.port) }));

    // Реальная проверка: запрос идёт через прокси, гео — по выходному IP
    const result = await checkProxy(proxy, { force: true });
    const updatedProxies = [...proxies];
    if (result.ok) {
      const cc = (result.countryCode || '').toLowerCase();
      updatedProxies[index] = {
        ...proxy,
        status: 'working',
        metadata: {
          ...proxy.metadata,
          country: result.country || proxy.metadata?.country,
          countryCode: cc || proxy.metadata?.countryCode,
          city: result.city || proxy.metadata?.city,
          exitIp: result.ip,
          timezone: result.timezone,
          checkedAt: new Date().toISOString(),
        },
      };
      saveProxies(updatedProxies);
      toast.success(t('proxies.testWorking', { host: proxy.host, port: String(proxy.port) }), {
        id: toastId,
        description: `IP ${result.ip} — ${[result.country, result.city].filter(Boolean).join(', ')} · ${result.latencyMs ?? '?'} ms`,
      });
    } else {
      updatedProxies[index] = { ...proxy, status: 'failed' };
      saveProxies(updatedProxies);
      toast.error(t('proxies.testFailed', { host: proxy.host, port: String(proxy.port) }), { id: toastId, description: result.error });
    }
  };

  // Добавление папки
  const handleAddFolder = async () => {
    if (!requireCap('folders', t)) return;
    const folderName = await safePrompt(t('folders.promptName'));

    if (folderName && typeof folderName === 'string' && folderName.trim()) {
      saveFolders([...folders, folderName.trim()]);
      toast.success(t('folders.created', { name: folderName }));
    }
  };

  // Удаление папки
  const handleDeleteFolder = async (index: number) => {
    const folder = folders[index];
    const confirmed = await safeConfirm(t('folders.confirmDelete', { name: folder }));

    if (confirmed) {
      saveFolders(folders.filter((_, i) => i !== index));
      toast.success(t('folders.deleted', { name: folder }));
    }
  };

  // Удаление расширения - ЗАГЛУШКА (функция больше не используется)
  const handleDeleteExtension = async (index: number) => {
    // Функция оставлена для совместимости, но не используется
  };

  // Проверка обновлений
  const handleCheckForUpdates = async () => {
    toast.info(t('updater.checkingUpdates'));

    try {
      const update = await checkForUpdates();

      if (!update) {
        toast.error(t('updater.updateCheckFailed'));
        return;
      }

      if (update.available) {
        setUpdateInfo(update);
        setShowUpdateDialog(true);
        setLastUpdateCheck();
      } else {
        toast.success(t('updater.latestVersion'));
      }
    } catch (error) {
      console.error('Error checking updates:', error);
      toast.error(t('updater.updateCheckError'));
    }
  };

  // Установка обновления
  const handleInstallUpdate = async () => {
    if (!updateInfo) return;

    try {
      toast.info(t('updater.downloadingUpdate'));

      const installerPath = await downloadUpdate(updateInfo.downloadUrl);

      toast.success(t('updater.launchingInstaller'));

      await installUpdate(installerPath);

      // После вызова installUpdate приложение закроется
    } catch (error: any) {
      console.error('Error installing update:', error);
      const errMsg = typeof error === 'string' ? error : (error?.message || String(error));
      toast.error(t('updater.installError', { message: errMsg }));
    }
  };

  // Persist default engine
  useEffect(() => {
    localStorage.setItem('aezakmi_default_engine', defaultEngine);
  }, [defaultEngine]);

  // Фильтрация профилей
  const filteredProfiles = profiles.filter(profile => {
    // Поиск по имени
    const matchesSearch = profile.name.toLowerCase().includes(searchTerm.toLowerCase());
    // Фильтр по папке
    let matchesFolder = true;
    if (selectedFolder === '_no_folder_') {
      matchesFolder = !profile.folder; // Профили без папки
    } else if (selectedFolder) {
      matchesFolder = profile.folder === selectedFolder; // Профили конкретной папки
    }
    // Если selectedFolder === null, показываем все профили
    return matchesSearch && matchesFolder;
  });

  // Статистика
  const stats = {
    totalProfiles: profiles.length,
    activeProfiles: profiles.filter(p => p.status === 'active').length,
    totalProxies: proxies.length,
    workingProxies: proxies.filter(p => p.status === 'working').length,
  };

  const navItems = [
    { id: 'profiles', label: t('nav.allProfiles'), icon: Play, count: profiles.length },
    { id: 'folders', label: t('nav.folders'), icon: Folder, count: folders.length },
    { id: 'proxies', label: t('nav.proxies'), icon: Globe, count: proxies.length },
    { id: 'checklist', label: t('nav.checklist'), icon: ListChecks },
    { id: 'statistics', label: t('nav.statistics'), icon: BarChart3 },
    { id: 'settings', label: t('nav.settings'), icon: Settings },
  ].filter(item => item.id !== 'checklist' || remoteCfg.features.checklist);

  return (
    <div className="flex h-screen bg-gray-50 relative">
      {/* Camoufox Download Progress Overlay — только первая установка */}
      {camoufoxDownloading && camoufoxMode === 'install' && (
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-md flex items-center justify-center">
          <div className="bg-gradient-to-b from-gray-900 to-gray-950 rounded-2xl shadow-2xl p-8 max-w-lg w-full mx-4 border border-orange-500/30">
            {/* Animated fox */}
            <div className="text-center mb-6">
              <div className="text-6xl mb-2 animate-bounce" style={{ animationDuration: '2s' }}>🦊</div>
              <h2 className="text-xl font-bold text-white">{t('camoufox.installTitle')}</h2>
              <p className="text-sm text-gray-400 mt-1">{t('camoufox.installSubtitle')}</p>
            </div>

            {/* Fun rotating phrase */}
            <div className="mb-6 h-12 flex items-center justify-center">
              <div 
                key={funPhraseIndex}
                className="flex items-center gap-2 px-4 py-2 bg-orange-500/10 border border-orange-500/20 rounded-full"
                style={{ animation: 'fadeInUp 0.5s ease-out' }}
              >
                <span className="text-xl">{funPhrases[funPhraseIndex].emoji}</span>
                <span className="text-orange-300 text-sm font-medium">{funPhrases[funPhraseIndex].text}</span>
              </div>
            </div>

            {/* Progress bar */}
            <div className="mb-4">
              <div className="flex justify-between text-sm mb-2">
                <span className="text-gray-400">
                  {camoufoxProgress.stage === 'download' ? t('camoufox.stageDownload') : camoufoxProgress.stage === 'extract' ? t('camoufox.stageExtract') : t('camoufox.stageDone')}
                </span>
                <span className="font-mono text-orange-400 font-bold">{camoufoxProgress.percent}%</span>
              </div>
              <div className="w-full bg-gray-800 rounded-full h-4 overflow-hidden relative">
                <div
                  className="h-4 rounded-full transition-all duration-500 relative overflow-hidden"
                  style={{ 
                    width: `${camoufoxProgress.percent}%`,
                    background: 'linear-gradient(90deg, #f97316, #fb923c, #f97316)',
                    backgroundSize: '200% 100%',
                    animation: 'shimmer 1.5s infinite linear'
                  }}
                >
                  <div className="absolute inset-0 opacity-30" style={{
                    background: 'repeating-linear-gradient(90deg, transparent, transparent 10px, rgba(255,255,255,0.1) 10px, rgba(255,255,255,0.1) 20px)',
                    animation: 'moveStripes 1s infinite linear'
                  }} />
                </div>
              </div>
              <div className="flex justify-between mt-2">
                <span className="text-xs text-gray-500">{camoufoxProgress.message}</span>
                {camoufoxProgress.speed && (
                  <span className="text-xs text-orange-400/80 font-mono">{camoufoxProgress.speed}</span>
                )}
              </div>
            </div>

            {/* Bottom info */}
            <div className="text-center">
              <p className="text-xs text-gray-600">{t('common.doNotCloseApp')}</p>
            </div>
          </div>

          {/* CSS animations */}
          <style>{`
            @keyframes fadeInUp {
              from { opacity: 0; transform: translateY(10px); }
              to { opacity: 1; transform: translateY(0); }
            }
            @keyframes shimmer {
              0% { background-position: 200% 0; }
              100% { background-position: -200% 0; }
            }
            @keyframes moveStripes {
              0% { transform: translateX(0); }
              100% { transform: translateX(20px); }
            }
          `}</style>
        </div>
      )}
      
      {/* Camoufox background update banner — профили продолжают работать на старой версии */}
      {camoufoxDownloading && camoufoxMode === 'update' && (
        <div className="fixed top-0 left-0 right-0 z-[90] bg-gray-900 text-white py-1.5 px-4 flex items-center gap-3 text-sm">
          <span>🦊</span>
          <span>{t('camoufox.updatingBanner', { version: camoufoxProgress.version || camoufoxUpdate?.latestVersion || '' })}</span>
          <span className="text-xs text-gray-400">· {t('updater.launchBlocked')}</span>
          <div className="flex-1 max-w-xs bg-gray-700 rounded-full h-1.5 overflow-hidden">
            <div className="h-1.5 bg-orange-500 transition-all duration-500" style={{ width: `${camoufoxProgress.percent}%` }} />
          </div>
          <span className="font-mono text-orange-400">{camoufoxProgress.percent}%</span>
          {camoufoxProgress.stage === 'extract' ? (
            <span className="text-xs text-gray-400">{t('camoufox.stageExtract')}</span>
          ) : camoufoxProgress.speed ? (
            <span className="text-xs text-gray-400 font-mono">{camoufoxProgress.speed}</span>
          ) : null}
        </div>
      )}

      {/* Скачивание Camoufox упало — предлагаем повторить, запуск профилей заблокирован */}
      {gate.entries.camoufox.blocked && gate.entries.camoufox.retryable && !camoufoxDownloading && camoufoxInstalled !== false && (
        <div className="fixed top-0 left-0 right-0 z-[90] bg-red-600 text-white py-2 px-4 flex items-center justify-center gap-3">
          <span className="text-sm font-medium">{gate.entries.camoufox.reason} · {t('updater.launchBlocked')}</span>
          <Button size="sm" variant="secondary" onClick={retryCamoufox} className="h-7 text-xs">
            <RefreshCw className="w-3 h-3 mr-1" /> {t('statusBar.retry')}
          </Button>
        </div>
      )}

      {/* Camoufox not installed banner */}
      {camoufoxInstalled === false && !camoufoxDownloading && (
        <div className="fixed top-0 left-0 right-0 z-[90] bg-orange-500 text-white py-2 px-4 flex items-center justify-center gap-3">
          <span className="text-sm font-medium">{t('camoufox.notInstalledBanner')}</span>
          <Button size="sm" variant="secondary" onClick={handleDownloadCamoufox} className="h-7 text-xs">
            <Download className="w-3 h-3 mr-1" /> {t('camoufox.installButton')}
          </Button>
        </div>
      )}

      {/* Background Image */}
      <div
        className="fixed inset-0 z-0 bg-cover bg-center bg-no-repeat opacity-20"
        style={{ backgroundImage: 'url(/assets/background.webp)' }}
      />

      {/* Sidebar */}
      <aside className="w-64 bg-white/95 backdrop-blur-sm border-r border-gray-200 flex flex-col relative z-10">
        <div className="p-6 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <img src="/assets/logo.jpg" alt="AEZAKMI Logo" className="w-10 h-10 rounded-lg object-cover" />
            <div>
              <h1 className="font-bold text-lg">AEZAKMI Pro</h1>
              <p className="text-xs text-gray-500">v{getCurrentVersion()}</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map(item => (
            <button
              key={item.id}
              onClick={() => setActiveView(item.id)}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-lg transition-colors ${activeView === item.id
                ? 'bg-blue-50 text-blue-600'
                : 'text-gray-700 hover:bg-gray-50'
                }`}
            >
              <div className="flex items-center gap-3">
                <item.icon className="w-5 h-5" />
                <span className="font-medium">{item.label}</span>
              </div>
              {item.count !== undefined && (
                <Badge variant="secondary">{item.count}</Badge>
              )}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-gray-200">
          <Button
            onClick={() => {
              setEditingProfile(null);
              setIsProfileModalOpen(true);
            }}
            className="w-full"
          >
            <Plus className="w-4 h-4 mr-2" />
            {t('nav.createProfile')}
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-auto relative z-10">
        {(remoteCfg.maintenance.enabled || remoteCfg.announcement.enabled || isBelowMinVersion(remoteCfg) || licenseInfo?.message) && (
          <div className="px-8 pt-4 space-y-2">
            {remoteCfg.maintenance.enabled && (
              <div className="rounded-lg border border-red-300 bg-red-50 text-red-800 px-4 py-3 text-sm">
                <strong>{t('remote.maintenance')}.</strong> {remoteCfg.maintenance.text}
              </div>
            )}
            {isBelowMinVersion(remoteCfg) && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 px-4 py-3 text-sm flex items-center gap-3">
                <span className="flex-1"><strong>{t('remote.update', { version: remoteCfg.minAppVersion })}.</strong> {remoteCfg.updateMessage}</span>
                <Button size="sm" variant="outline" onClick={() => shellOpen(`${remoteCfg.siteUrl}/dashboard/`)}>{t('remote.open')}</Button>
              </div>
            )}
            {remoteCfg.announcement.enabled && remoteCfg.announcement.text && (
              <div className={`rounded-lg border px-4 py-3 text-sm flex items-center gap-3 ${
                remoteCfg.announcement.level === 'danger' ? 'border-red-300 bg-red-50 text-red-800'
                : remoteCfg.announcement.level === 'warning' ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-blue-300 bg-blue-50 text-blue-900'}`}>
                <span className="flex-1">{remoteCfg.announcement.text}</span>
                {remoteCfg.announcement.url && (
                  <Button size="sm" variant="outline" onClick={() => shellOpen(remoteCfg.announcement.url)}>{t('remote.open')}</Button>
                )}
              </div>
            )}
            {licenseInfo?.message && (
              <div className="rounded-lg border border-purple-300 bg-purple-50 text-purple-900 px-4 py-3 text-sm">
                <strong>{t('remote.fromAdmin')}:</strong> {licenseInfo.message}
              </div>
            )}
          </div>
        )}
        {activeView === 'profiles' && (
          <div className="p-8">
            <div className="mb-6">
              <h2 className="text-2xl font-bold mb-4">{t('profiles.title')}</h2>
              <div className="flex gap-4 items-center mb-4">
                <div className="flex-1 relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <Input
                    placeholder={t('profiles.searchPlaceholder')}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10 bg-white"
                  />
                </div>
                <div className="flex gap-2 items-center">
                  <span className="text-sm text-gray-600">
                    {t('common.selected')}: {selectedProfiles.size}
                  </span>
                  <Button variant="outline" onClick={toggleSelectAll}>
                    {selectedProfiles.size === filteredProfiles.length ? t('common.deselectAll') : t('common.selectAll')}
                  </Button>
                  <Button
                    onClick={handleLaunchSelected}
                    disabled={selectedProfiles.size === 0}
                  >
                    {t('profiles.launch')}
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={handleDeleteSelected}
                    disabled={selectedProfiles.size === 0}
                  >
                    {t('common.delete')}
                  </Button>
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={handleImportProfiles}>
                  <Upload className="w-4 h-4 mr-2" />
                  {t('common.import')}
                </Button>
                <Button variant="outline" onClick={handleExportProfiles} disabled={profiles.length === 0}>
                  <Download className="w-4 h-4 mr-2" />
                  {t('common.export')}
                </Button>
              </div>
            </div>

            {filteredProfiles.length === 0 ? (
              <Card className="text-center py-12 bg-white/95 backdrop-blur-sm">
                <CardContent>
                  <h3 className="text-xl font-semibold mb-2">{t('profiles.noProfiles')}</h3>
                  <p className="text-gray-600 mb-4">{t('profiles.noProfilesHint')}</p>
                  <Button onClick={() => setIsProfileModalOpen(true)}>
                    <Plus className="w-4 h-4 mr-2" />
                    {t('nav.createProfile')}
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredProfiles.map(profile => (
                  <Card key={profile.id} className="hover:shadow-lg transition-shadow bg-white/95 backdrop-blur-sm">
                    <CardHeader>
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            checked={selectedProfiles.has(profile.id)}
                            onCheckedChange={() => toggleProfileSelection(profile.id)}
                          />
                          <CardTitle className="text-lg">{profile.name}</CardTitle>
                        </div>
                        <Badge variant={profile.status === 'active' ? 'default' : 'secondary'}>
                          {profile.status === 'active' ? t('profiles.active') : t('profiles.inactive')}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="text-sm space-y-1">
                        <div className="flex justify-between">
                          <span className="text-gray-600">User Agent:</span>
                          <span className="font-medium">{profile.userAgent}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">{t('profiles.resolution')}:</span>
                          <span className="font-medium">{profile.screenWidth}x{profile.screenHeight}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">{t('profiles.engine')}:</span>
                          <span className="font-medium capitalize">{profile.browserEngine || defaultEngine}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">{t('profiles.device')}:</span>
                          <span className="font-medium flex items-center gap-1">
                            {profile.mobileEmulation?.enabled
                              ? <><Smartphone className="w-3 h-3" /> {profile.mobileEmulation.deviceName || t('profiles.mobile')}</>
                              : <><Monitor className="w-3 h-3" /> {t('profiles.desktop')}</>}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600">{t('profiles.proxy')}:</span>
                          <span className="font-medium">
                            {profile.proxy?.enabled ? `${profile.proxy.host}:${profile.proxy.port}` : t('common.none')}
                          </span>
                        </div>
                        {profile.cookies && profile.cookies.length > 0 && (
                          <div className="flex justify-between">
                            <span className="text-gray-600">Cookies:</span>
                            <span className="font-medium text-amber-600">🍪 {profile.cookies.length}</span>
                          </div>
                        )}
                      </div>
                      <div className="space-y-2 pt-2">
                        <Button
                          size="sm"
                          className="w-full"
                          onClick={() => handleLaunchProfile(profile.id)}
                          disabled={gate.blocked || camoufoxDownloading}
                          title={gate.blocked ? gate.reasons.join(' · ') : undefined}
                        >
                          <Play className="w-4 h-4 mr-1" />
                          {camoufoxDownloading ? t('profiles.downloading') : gate.blocked ? t('updateGate.waiting') : t('profiles.launchFox')}
                        </Button>
                        {findChangeIpUrl(profile, proxies) && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="w-full border-amber-300 text-amber-700 hover:bg-amber-50"
                            disabled={changingIpFor === profile.id}
                            onClick={() => handleChangeIp(profile)}
                          >
                            <RefreshCw className={`w-4 h-4 mr-1 ${changingIpFor === profile.id ? 'animate-spin' : ''}`} />
                            {changingIpFor === profile.id ? t('proxies.changingIp') : t('proxies.changeIp')}
                          </Button>
                        )}
                        <div className="flex gap-2">
                          {remoteCfg.features.cookieBot && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="flex-1"
                              title="Cookie Robot"
                              onClick={() => {
                                if (!requireCap('cookie_robot', t)) return;
                                setCookieBotProfile(profile);
                                setIsCookieBotModalOpen(true);
                              }}
                            >
                              <Cookie className="w-4 h-4" />
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            className="flex-1"
                            title={t('profileModal.importCookies')}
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
                                    let cookies: CookieEntry[] = [];
                                    // Поддержка JSON формата (EditThisCookie / Netscape JSON)
                                    try {
                                      const parsed = JSON.parse(text);
                                      if (Array.isArray(parsed)) {
                                        cookies = parsed.map((c: any) => ({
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
                                      // Netscape TXT формат
                                      const lines = text.split('\n').filter(l => l.trim() && !l.startsWith('#'));
                                      cookies = lines.map(line => {
                                        const parts = line.split('\t');
                                        if (parts.length >= 7) {
                                          return {
                                            name: parts[5],
                                            value: parts[6],
                                            domain: parts[0],
                                            path: parts[2] || '/',
                                            expires: parts[4] ? Number(parts[4]) : undefined,
                                            httpOnly: parts[1]?.toUpperCase() === 'TRUE',
                                            secure: parts[3]?.toUpperCase() === 'TRUE',
                                            sameSite: 'Lax' as const,
                                          };
                                        }
                                        return null;
                                      }).filter(Boolean) as CookieEntry[];
                                    }
                                    if (cookies.length > 0) {
                                      const updatedProfiles = profiles.map(p =>
                                        p.id === profile.id ? { ...p, cookies, updatedAt: new Date().toISOString() } : p
                                      );
                                      saveProfiles(updatedProfiles);
                                      toast.success(t('profileModal.cookiesImportedForProfile', { count: cookies.length, name: profile.name }));
                                    } else {
                                      toast.error(t('profileModal.cookiesRecognizeFailedFile'));
                                    }
                                  } catch {
                                    toast.error(t('profileModal.cookiesReadError'));
                                  }
                                };
                                reader.readAsText(file);
                              }
                            };
                            input.click();
                          }}
                          >
                            <Upload className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="flex-1"
                            onClick={() => handleEditProfile(profile.id)}
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="flex-1"
                            onClick={() => handleDeleteProfile(profile.id)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {activeView === 'folders' && (
          <div className="p-8">
            <div className="mb-6 flex justify-between items-center">
              <h2 className="text-2xl font-bold">{t('folders.title')}</h2>
              <Button onClick={handleAddFolder}>
                <Plus className="w-4 h-4 mr-2" />
                {t('folders.createFolder')}
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Папка "Все профили" */}
              <Card
                className={`bg-white/95 backdrop-blur-sm cursor-pointer hover:shadow-lg transition-all ${!selectedFolder ? 'ring-2 ring-blue-500' : ''}`}
                onClick={() => {
                  setSelectedFolder(null);
                  setActiveView('profiles');
                }}
              >
                <CardContent className="flex items-center justify-between p-6">
                  <div className="flex items-center gap-3">
                    <Folder className="w-8 h-8 text-gray-600" />
                    <div>
                      <h3 className="font-semibold text-lg">{t('folders.allProfiles')}</h3>
                      <p className="text-sm text-gray-600">
                        {t('folders.profilesCount', { count: profiles.length })}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Папка "Без папки" */}
              <Card
                className={`bg-white/95 backdrop-blur-sm cursor-pointer hover:shadow-lg transition-all ${selectedFolder === null ? 'ring-2 ring-blue-500' : ''}`}
                onClick={() => {
                  setSelectedFolder('_no_folder_');
                  setActiveView('profiles');
                }}
              >
                <CardContent className="flex items-center justify-between p-6">
                  <div className="flex items-center gap-3">
                    <Folder className="w-8 h-8 text-orange-600" />
                    <div>
                      <h3 className="font-semibold text-lg">{t('folders.noFolder')}</h3>
                      <p className="text-sm text-gray-600">
                        {t('folders.profilesCount', { count: profiles.filter(p => !p.folder).length })}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Пользовательские папки */}
              {folders.map((folder, index) => {
                const folderProfiles = profiles.filter(p => p.folder === folder);
                return (
                  <Card
                    key={index}
                    className={`bg-white/95 backdrop-blur-sm cursor-pointer hover:shadow-lg transition-all ${selectedFolder === folder ? 'ring-2 ring-blue-500' : ''}`}
                    onClick={() => {
                      setSelectedFolder(folder);
                      setActiveView('profiles');
                    }}
                  >
                    <CardContent className="flex items-center justify-between p-6">
                      <div className="flex items-center gap-3 flex-1">
                        <Folder className="w-8 h-8 text-blue-600" />
                        <div>
                          <h3 className="font-semibold text-lg">{folder}</h3>
                          <p className="text-sm text-gray-600">
                            {t('folders.profilesCount', { count: folderProfiles.length })}
                          </p>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteFolder(index);
                        }}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {activeView === 'proxies' && (
          <div className="p-8">
            <div className="mb-6 flex justify-between items-center">
              <h2 className="text-2xl font-bold">{t('proxies.title')}</h2>
              <div className="flex gap-2">
                {remoteCfg.features.proxys && (
                  <Button
                    onClick={() => setIsProxysModalOpen(true)}
                    variant="outline"
                    className="bg-[#75C948]/10 border-2 border-[#75C948]/40 hover:border-[#75C948] hover:bg-[#75C948]/20 px-4 py-2.5 h-auto"
                  >
                    <ProxysLogo size="md" />
                  </Button>
                )}
                {remoteCfg.features.psb && (
                  <Button
                    onClick={() => setIsPsbModalOpen(true)}
                    variant="outline"
                    className="bg-[#5AA4AD]/10 border-2 border-[#5AA4AD]/40 hover:border-[#5AA4AD] hover:bg-[#5AA4AD]/20 px-4 py-2.5 h-auto"
                  >
                    <PsbLogo size="md" />
                  </Button>
                )}
                <Button onClick={() => setIsProxyModalOpen(true)}>
                  <Plus className="w-4 h-4 mr-2" />
                  {t('proxies.addProxy')}
                </Button>
              </div>
            </div>

            {proxies.length === 0 ? (
              <Card className="text-center py-12 bg-white/95 backdrop-blur-sm">
                <CardContent>
                  <h3 className="text-xl font-semibold mb-2">{t('proxies.noProxies')}</h3>
                  <p className="text-gray-600 mb-4">{t('proxies.noProxiesHint')}</p>
                  <Button onClick={() => setIsProxyModalOpen(true)}>
                    <Plus className="w-4 h-4 mr-2" />
                    {t('proxies.addProxy')}
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-3">
                {proxies.map((proxy, index) => (
                  <Card key={index} className="bg-white/95 backdrop-blur-sm">
                    <CardContent className="flex items-center justify-between p-4">
                      <div className="flex-1">
                        <div className="font-semibold flex items-center gap-2">
                          {proxy.metadata?.countryCode && (
                            <span className={`fi fi-${proxy.metadata.countryCode}`} style={{ fontSize: '1.2em' }}></span>
                          )}
                          {proxy.metadata?.ip_version && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#75C948]/15 text-[#4e9a26]">
                              IPv{proxy.metadata.ip_version}
                            </span>
                          )}
                          {proxy.name || `${proxy.type.toUpperCase()}://${proxy.host}:${proxy.port}`}
                        </div>
                        <div className="text-sm text-gray-600">
                          {proxy.username ? `${proxy.username}:***` : t('common.noAuth')}
                          {proxy.metadata?.exitIp && (
                            <span className="ml-2 text-xs text-gray-500">· {t('proxies.exitIp')}: <span className="font-mono">{proxy.metadata.exitIp}</span></span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {proxy.changeIpUrl && (
                          <Button size="sm" variant="outline" className="border-amber-300 text-amber-700 hover:bg-amber-50" onClick={() => handleChangeIpForProxy(index)}>
                            <RefreshCw className="w-4 h-4 mr-1" /> {t('proxies.changeIp')}
                          </Button>
                        )}
                        <Badge variant={proxy.status === 'working' ? 'default' : proxy.status === 'failed' ? 'destructive' : 'secondary'}>
                          {proxy.status === 'working' ? t('proxies.working') : proxy.status === 'failed' ? t('proxies.failed') : t('proxies.unchecked')}
                        </Badge>
                        {proxy.metadata?.expires_at && (
                          <Badge variant={daysLeft(proxy.metadata.expires_at) <= 3 ? 'destructive' : 'secondary'}>
                            {daysLeft(proxy.metadata.expires_at) > 0
                              ? t('proxies.expiresIn', { days: String(daysLeft(proxy.metadata.expires_at)) })
                              : t('proxies.expired')}
                          </Badge>
                        )}
                        {remoteCfg.features.proxyTest && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleTestProxy(index)}
                          >
                            {t('proxies.test')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleDeleteProxy(index)}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {activeView === 'statistics' && (
          <div className="p-8">
            <h2 className="text-2xl font-bold mb-6">{t('statistics.title')}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle className="text-sm text-gray-600">{t('statistics.totalProfiles')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-3xl font-bold text-blue-600">{stats.totalProfiles}</p>
                </CardContent>
              </Card>
              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle className="text-sm text-gray-600">{t('statistics.activeProfiles')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-3xl font-bold text-green-600">{stats.activeProfiles}</p>
                </CardContent>
              </Card>
              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle className="text-sm text-gray-600">{t('statistics.totalProxies')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-3xl font-bold text-purple-600">{stats.totalProxies}</p>
                </CardContent>
              </Card>
              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle className="text-sm text-gray-600">{t('statistics.workingProxies')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-3xl font-bold text-orange-600">{stats.workingProxies}</p>
                </CardContent>
              </Card>
            </div>

            <Card className="mt-6 bg-white/95 backdrop-blur-sm">
              <CardHeader>
                <CardTitle>{t('statistics.lastActivity')}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {profiles.slice(0, 5).map(profile => (
                    <div key={profile.id} className="flex items-center justify-between py-2 border-b last:border-0">
                      <div>
                        <p className="font-medium">{profile.name}</p>
                        <p className="text-sm text-gray-600">
                          {t('profiles.created_')}: {new Date(profile.createdAt).toLocaleDateString(locale === 'en' ? 'en-US' : 'ru-RU')}
                        </p>
                      </div>
                      <Badge variant={profile.status === 'active' ? 'default' : 'secondary'}>
                        {profile.status === 'active' ? t('profiles.active') : t('profiles.inactive')}
                      </Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {activeView === 'settings' && (
          <div className="p-8">
            <h2 className="text-2xl font-bold mb-6">{t('settings.title')}</h2>
            <div className="space-y-4 max-w-2xl">
              {/* Language switcher */}
              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle>{t('settings.language')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-gray-600 mb-3">{t('settings.languageDesc')}</p>
                  <Select value={locale} onValueChange={(v) => setLocale(v as 'ru' | 'en')}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ru">🇷🇺 Русский</SelectItem>
                      <SelectItem value="en">🇺🇸 English</SelectItem>
                    </SelectContent>
                  </Select>
                </CardContent>
              </Card>

              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle>{t('settings.general')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium">{t('settings.autostart')}</p>
                      <p className="text-sm text-gray-600">{t('settings.autostartDesc')}</p>
                    </div>
                    <Checkbox
                      checked={localStorage.getItem('aezakmi_autostart') === 'true'}
                      onCheckedChange={(v) => localStorage.setItem('aezakmi_autostart', String(v))}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium">{t('settings.minimizeToTray')}</p>
                      <p className="text-sm text-gray-600">{t('settings.minimizeToTrayDesc')}</p>
                    </div>
                    <Checkbox
                      checked={localStorage.getItem('aezakmi_tray') !== 'false'}
                      onCheckedChange={(v) => localStorage.setItem('aezakmi_tray', String(v))}
                    />
                  </div>
                  <div>
                    <p className="font-medium">{t('settings.autoUpdate')}</p>
                    <p className="text-sm text-gray-600">{t('settings.autoUpdateDesc')}</p>
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle>{t('settings.security')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium">{t('settings.clearCookies')}</p>
                      <p className="text-sm text-gray-600">{t('settings.clearCookiesDesc')}</p>
                    </div>
                    <Checkbox
                      checked={localStorage.getItem('aezakmi_clear_cookies') === 'true'}
                      onCheckedChange={(v) => localStorage.setItem('aezakmi_clear_cookies', String(v))}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium">{t('settings.blockWebRTC')}</p>
                      <p className="text-sm text-gray-600">{t('settings.blockWebRTCDesc')}</p>
                    </div>
                    <Checkbox
                      checked={localStorage.getItem('aezakmi_block_webrtc') !== 'false'}
                      onCheckedChange={(v) => localStorage.setItem('aezakmi_block_webrtc', String(v))}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium">{t('settings.screenshotProtection')}</p>
                      <p className="text-sm text-gray-600">{t('settings.screenshotProtectionDesc')}</p>
                    </div>
                    <Checkbox
                      checked={localStorage.getItem('aezakmi_screenshot_protection') === 'true'}
                      onCheckedChange={(v) => localStorage.setItem('aezakmi_screenshot_protection', String(v))}
                    />
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle>🦊 {t('camoufox.settingsTitle')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1 text-sm">
                    <p>
                      <strong>{t('camoufox.installedVersion')}:</strong>{' '}
                      {camoufoxInstalled ? (camoufoxVersion || t('camoufox.unknownVersion')) : t('camoufox.notInstalled')}
                    </p>
                    {camoufoxUpdate && (
                      <p>
                        <strong>{t('camoufox.latestVersion')}:</strong> {camoufoxUpdate.latestVersion}
                        <span className={camoufoxUpdate.updateAvailable ? 'ml-2 text-amber-600' : 'ml-2 text-green-600'}>
                          {camoufoxUpdate.updateAvailable ? t('camoufox.updateAvailable') : t('camoufox.upToDateShort')}
                        </span>
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="font-medium">{t('camoufox.autoUpdate')}</p>
                    <p className="text-sm text-gray-600">{t('camoufox.autoUpdateDesc')}</p>
                  </div>
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={camoufoxChecking || camoufoxDownloading}
                    onClick={() => (camoufoxInstalled ? runCamoufoxUpdateCheck(true) : startCamoufoxDownload('install'))}
                  >
                    {camoufoxChecking
                      ? t('camoufox.checking')
                      : camoufoxDownloading
                        ? t('camoufox.updatingBanner', { version: camoufoxProgress.version || '' })
                        : camoufoxInstalled
                          ? t('camoufox.checkUpdates')
                          : t('camoufox.installButton')}
                  </Button>
                </CardContent>
              </Card>

              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><KeyRound className="w-5 h-5" /> {t('license.title')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {licenseInfo ? (
                    <div className="space-y-1 text-sm">
                      <p><strong>{t('license.key')}:</strong> <code className="font-mono bg-gray-100 px-2 py-0.5 rounded">{licenseInfo.key}</code></p>
                      <p><strong>{t('license.plan')}:</strong> {licenseInfo.plan?.name || '—'}</p>
                      <p>
                        <strong>{t('license.expires')}:</strong>{' '}
                        {licenseInfo.lifetime ? t('license.lifetime') : `${licenseInfo.expiresAt ? new Date(licenseInfo.expiresAt).toLocaleString() : '—'} (${getRemainingTime(licenseInfo)})`}
                      </p>
                      <p><strong>{t('license.devices')}:</strong> {licenseInfo.devices} / {licenseInfo.deviceLimit === 0 ? '∞' : licenseInfo.deviceLimit}</p>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-600">{t('license.offlineNotice')}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => shellOpen(`${SITE_URL}/dashboard/`)}>
                      <ExternalLink className="w-4 h-4 mr-2" />{t('license.openCabinet')}
                    </Button>
                    <Button variant="outline" size="sm" onClick={handleChangeKey}>
                      <KeyRound className="w-4 h-4 mr-2" />{t('license.changeKey')}
                    </Button>
                  </div>

                  <div className="border-t pt-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium flex items-center gap-2"><Cloud className="w-4 h-4" /> {t('license.sync')}</p>
                        <p className="text-sm text-gray-600">{t('license.syncDesc')}</p>
                      </div>
                      {hasCap('sync') ? (
                        <Checkbox
                          checked={syncStatus.enabled}
                          onCheckedChange={(v) => { setSyncEnabled(v === true); setSyncStatus(getSyncStatus()); if (v === true) syncNow(applyIncoming); }}
                        />
                      ) : (
                        <Badge variant="secondary">{t('caps.fromPlan', { plan: capPlan('sync') })}</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
                      <span>
                        {t('license.lastSync')}: {syncStatus.lastSyncAt ? new Date(syncStatus.lastSyncAt).toLocaleString() : t('license.never')}
                        {syncStatus.pending > 0 && ` · ${t('license.pending', { count: String(syncStatus.pending) })}`}
                      </span>
                      {syncStatus.lastError && <span className="text-red-600">{syncStatus.lastError}</span>}
                      <Button variant="outline" size="sm" onClick={handleSyncNow} disabled={syncing || !syncStatus.enabled}>
                        <RefreshCw className={`w-4 h-4 mr-2 ${syncing ? 'animate-spin' : ''}`} />{syncing ? t('license.syncing') : t('license.syncNow')}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-white/95 backdrop-blur-sm">
                <CardHeader>
                  <CardTitle>{t('settings.about')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    <p><strong>{t('common.version')}:</strong> {getCurrentVersion()}</p>
                    <p><strong>{t('common.buildDate')}:</strong> {new Date().toLocaleDateString(locale === 'en' ? 'en-US' : 'ru-RU')}</p>
                    <p><strong>{t('common.license')}:</strong> {t('common.commercial')}</p>
                    <div className="pt-4">
                      <Button variant="outline" className="w-full" onClick={handleCheckForUpdates}>
                        {t('settings.checkUpdates')}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
        {activeView === 'checklist' && (
          <ChecklistGuide onOpenProxys={() => {
            setActiveView('proxies');
            setIsProxysModalOpen(true);
          }} />
        )}
      </main>

      {/* Modals */}
      <ProfileModal
        open={isProfileModalOpen}
        onOpenChange={setIsProfileModalOpen}
        onSave={handleSaveProfile}
        profile={editingProfile}
        proxies={proxies}
        folders={folders}
        onOpenProxys={() => setIsProxysModalOpen(true)}
        onOpenPsb={() => setIsPsbModalOpen(true)}
      />

      <ProxyModal
        open={isProxyModalOpen}
        onOpenChange={setIsProxyModalOpen}
        onAdd={handleAddProxies}
      />

      <ProxysIntegration
        open={isProxysModalOpen}
        onClose={() => setIsProxysModalOpen(false)}
        onProxiesImported={handleAddProxies}
      />

      <PsbIntegration
        open={isPsbModalOpen}
        onClose={() => setIsPsbModalOpen(false)}
        onProxiesImported={handleAddProxies}
      />

      <UpdateDialog
        open={showUpdateDialog}
        updateInfo={updateInfo}
        onUpdate={handleInstallUpdate}
        onLater={() => setShowUpdateDialog(false)}
      />

      {cookieBotProfile && (
        <CookieBotModal
          open={isCookieBotModalOpen}
          onOpenChange={(open) => {
            setIsCookieBotModalOpen(open);
            if (!open) setCookieBotProfile(null);
          }}
          profile={cookieBotProfile}
        />
      )}
    </div>
  );
};

export default Dashboard;