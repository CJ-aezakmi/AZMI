import { Toaster } from '@/components/ui/sonner';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { useState, useEffect, useCallback } from 'react';
import Dashboard from './pages/Dashboard';
import LicenseModal from './components/LicenseModal';
import SetupWizard from './components/SetupWizard';
import AppStatusBar from './components/AppStatusBar';
import { checkLicense, LicenseInfo, LICENSE_CHANGED_EVENT } from './lib/license';
import { I18nProvider, useTranslation } from '@/lib/i18n';
import { startBackupLoop } from '@/lib/durableStore';

const AppInner = () => {
  const { t } = useTranslation();
  const [license, setLicense] = useState<LicenseInfo | null>(null);
  const [isCheckingLicense, setIsCheckingLicense] = useState(true);
  const [setupDone, setSetupDone] = useState(() => {
    return localStorage.getItem('aezakmi_setup_done') === 'true';
  });

  const verifyLicense = useCallback(async () => {
    const licenseInfo = await checkLicense();
    setLicense(licenseInfo);
    setIsCheckingLicense(false);
  }, []);

  // Все данные пользователя дублируются в файл вне папки WebView
  useEffect(() => startBackupLoop(), []);

  useEffect(() => {
    verifyLicense();
    // Смена ключа в настройках, отзыв устройства сервером и т.п. — перепроверяем
    const onChange = () => { verifyLicense(); };
    window.addEventListener(LICENSE_CHANGED_EVENT, onChange);
    // Раз в час сверяемся с сервером: срок мог закончиться, ключ могли отозвать
    const interval = setInterval(verifyLicense, 60 * 60_000);
    return () => {
      window.removeEventListener(LICENSE_CHANGED_EVENT, onChange);
      clearInterval(interval);
    };
  }, [verifyLicense]);

  const handleSetupComplete = () => {
    setSetupDone(true);
  };

  if (isCheckingLicense) {
    return (
      <div className="flex items-center justify-center h-screen bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-600">{t('licenseModal.checkingLicense')}</p>
        </div>
      </div>
    );
  }

  if (!license || !license.isValid) {
    return (
      <>
        <Toaster />
        <LicenseModal open={true} onLicenseActivated={verifyLicense} />
      </>
    );
  }

  // Показываем мастер первоначальной настройки
  if (!setupDone) {
    return (
      <>
        <Toaster />
        <SetupWizard onSetupComplete={handleSetupComplete} />
      </>
    );
  }

  return (
    <>
      <Toaster />
      {/* Статус-бар: обновления + компоненты */}
      <AppStatusBar />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Dashboard />} />
        </Routes>
      </BrowserRouter>
    </>
  );
};

const App = () => (
  <I18nProvider>
    <AppInner />
  </I18nProvider>
);

export default App;
