import { useState, useEffect, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { X, Download, CheckCircle, AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import { checkForUpdates, setLastUpdateCheck, getCurrentVersion, downloadUpdate, installUpdate, UpdateInfo } from '@/lib/updater';
import { setGate, registerGateRetry } from '@/lib/updateGate';
import { backupNow } from '@/lib/durableStore';
import { useTranslation } from '@/lib/i18n';

type BarMode = 'hidden' | 'checking' | 'downloading' | 'ready' | 'installing' | 'up-to-date' | 'error';

/**
 * Обновление приложения — обязательное: проверяется при каждом запуске,
 * скачивается сразу, и пока новая версия не установлена, запуск профилей заблокирован
 * (см. updateGate). Если сервер недоступен, работа продолжается на текущей версии.
 */
const AppStatusBar = () => {
    const { t } = useTranslation();
    const [mode, setMode] = useState<BarMode>('hidden');
    const [message, setMessage] = useState('');
    const [progress, setProgress] = useState(0);
    const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
    const [installerPath, setInstallerPath] = useState<string | null>(null);
    const [dismissed, setDismissed] = useState(false);
    const running = useRef(false);

    // Прогресс скачивания из Rust
    useEffect(() => {
        if (mode !== 'downloading') return;
        let unlisten: (() => void) | null = null;
        (async () => {
            try {
                const { listen } = await import('@tauri-apps/api/event');
                unlisten = await listen<{ percent: number }>('update-progress', (event) => {
                    setProgress(event.payload.percent);
                    setGate('app', { blocked: true, reason: t('updater.gateDownloading', { version: updateInfo?.version || '' }), progress: event.payload.percent });
                });
            } catch (e) { /* ignore */ }
        })();
        return () => { if (unlisten) unlisten(); };
    }, [mode, updateInfo?.version]);

    const download = useCallback(async (info: UpdateInfo) => {
        setMode('downloading');
        setProgress(0);
        setMessage(t('updater.downloadingUpdate'));
        setGate('app', { blocked: true, reason: t('updater.gateDownloading', { version: info.version }), progress: 0 });
        try {
            const file = await downloadUpdate(info.downloadUrl);
            setInstallerPath(file);
            setMode('ready');
            setMessage(t('updater.readyToInstall', { version: info.version }));
            setGate('app', { blocked: true, reason: t('updater.gateReady', { version: info.version }) });
        } catch (err: any) {
            setMode('error');
            setMessage(t('updater.updateError', { message: err?.message || 'unknown error' }));
            setGate('app', { blocked: true, reason: t('updater.gateFailed', { version: info.version }), retryable: true });
        }
    }, [t]);

    const checkUpdates = useCallback(async () => {
        if (running.current) return;
        running.current = true;
        setDismissed(false);
        setMode('checking');
        setMessage(t('updater.checkingUpdates'));
        try {
            const update = await checkForUpdates();
            setLastUpdateCheck();
            if (update && update.available) {
                setUpdateInfo(update);
                setMessage(t('updater.newVersionAvailable', { version: update.version }));
                await download(update);
            } else {
                setGate('app', { blocked: false });
                if (update) {
                    setMode('up-to-date');
                    setMessage(t('updater.versionUpToDate', { version: getCurrentVersion() }));
                    setTimeout(() => setMode(prev => (prev === 'up-to-date' ? 'hidden' : prev)), 5000);
                } else {
                    // Ни зеркало, ни GitHub не ответили — работаем офлайн на текущей версии
                    setMode('hidden');
                }
            }
        } catch {
            setGate('app', { blocked: false });
            setMode('hidden');
        } finally {
            running.current = false;
        }
    }, [download, t]);

    const handleInstall = async () => {
        if (!installerPath) return;
        setMode('installing');
        setMessage(t('updater.launchingInstaller'));
        try {
            // Перед установкой — свежая копия данных в файл: установщик закроет приложение
            await backupNow();
            await installUpdate(installerPath);
        } catch (err: any) {
            setMode('error');
            setMessage(t('updater.updateError', { message: err?.message || 'unknown error' }));
        }
    };

    const handleRetry = () => {
        if (updateInfo) download(updateInfo);
        else checkUpdates();
    };

    useEffect(() => {
        registerGateRetry('app', handleRetry);
        return () => registerGateRetry('app', null);
    });

    useEffect(() => {
        const timer = setTimeout(checkUpdates, 1500);
        return () => clearTimeout(timer);
    }, [checkUpdates]);

    if (mode === 'hidden' || dismissed) return null;

    const config = {
        checking: { bg: 'bg-blue-600', icon: <Loader2 className="w-4 h-4 animate-spin" /> },
        downloading: { bg: 'bg-amber-600', icon: <Loader2 className="w-4 h-4 animate-spin" /> },
        ready: { bg: 'bg-amber-600', icon: <Download className="w-4 h-4" /> },
        installing: { bg: 'bg-blue-600', icon: <Loader2 className="w-4 h-4 animate-spin" /> },
        'up-to-date': { bg: 'bg-green-600', icon: <CheckCircle className="w-4 h-4" /> },
        error: { bg: 'bg-red-600', icon: <AlertTriangle className="w-4 h-4" /> },
    }[mode] || { bg: 'bg-gray-600', icon: null };

    const blocking = mode === 'downloading' || mode === 'ready' || mode === 'error' || mode === 'installing';

    return (
        <div className={`${config.bg} text-white px-4 py-2 flex items-center gap-3 text-sm relative z-50 shadow-lg`}>
            {config.icon}
            <span className="flex-1">
                {message}
                {blocking && <span className="ml-2 text-white/80">· {t('updater.launchBlocked')}</span>}
            </span>

            {mode === 'downloading' && (
                <div className="w-40 flex items-center gap-2">
                    <Progress value={progress} className="h-1.5" />
                    <span className="font-mono text-xs w-10 text-right">{progress}%</span>
                </div>
            )}

            {mode === 'ready' && (
                <Button size="sm" variant="secondary" onClick={handleInstall} className="h-7 text-xs bg-white/20 hover:bg-white/30 text-white border-0">
                    <Download className="w-3 h-3 mr-1" />
                    {t('updater.installNow')}
                </Button>
            )}

            {mode === 'error' && (
                <Button size="sm" variant="secondary" onClick={handleRetry} className="h-7 text-xs bg-white/20 hover:bg-white/30 text-white border-0">
                    <RotateCcw className="w-3 h-3 mr-1" />
                    {t('statusBar.retry')}
                </Button>
            )}

            {!blocking && (
                <button onClick={() => setDismissed(true)} className="hover:bg-white/20 rounded-full p-1 transition-colors">
                    <X className="w-3.5 h-3.5" />
                </button>
            )}
        </div>
    );
};

export default AppStatusBar;
