import { useEffect, useState } from 'react';
import { open as shellOpen } from '@tauri-apps/plugin-shell';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { activateLicense, getLastLicenseError, SITE_URL } from '@/lib/license';
import { KeyRound, AlertCircle, CheckCircle, ExternalLink } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';

interface LicenseModalProps {
  open: boolean;
  onLicenseActivated: () => void;
}

/** Приводит ввод к виду XXXX-XXXX-XXXX-XXXX по мере набора */
function formatKeyInput(value: string): string {
  const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  return clean.replace(/(.{4})(?=.)/g, '$1-');
}

const LicenseModal = ({ open, onLicenseActivated }: LicenseModalProps) => {
  const { t } = useTranslation();
  const [licenseKey, setLicenseKey] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Причина, по которой пользователь снова видит это окно (истёк срок, отключено устройство…)
  useEffect(() => {
    if (open) setError(getLastLicenseError() || '');
  }, [open]);

  const handleActivate = async () => {
    if (!licenseKey.trim()) {
      setError(t('licenseModal.enterKey'));
      return;
    }
    setIsLoading(true);
    setError('');
    setSuccess('');
    const result = await activateLicense(licenseKey.trim());
    setIsLoading(false);
    if (result.success) {
      setSuccess(result.message);
      setTimeout(() => onLicenseActivated(), 1200);
    } else {
      setError(result.message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={() => {}}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="w-5 h-5" />
            {t('licenseModal.title')}
          </DialogTitle>
          <DialogDescription>{t('licenseModal.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="license-key">{t('licenseModal.keyLabel')}</Label>
            <Input
              id="license-key"
              placeholder="AZMI-XXXX-XXXX-XXXX"
              value={licenseKey}
              onChange={(e) => setLicenseKey(formatKeyInput(e.target.value))}
              onKeyDown={(e) => e.key === 'Enter' && handleActivate()}
              disabled={isLoading}
              className="font-mono tracking-widest"
              autoFocus
            />
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {success && (
            <Alert className="border-green-500 text-green-700">
              <CheckCircle className="h-4 w-4" />
              <AlertDescription>{success}</AlertDescription>
            </Alert>
          )}

          <div className="bg-gray-50 p-3 rounded-md text-sm text-gray-600">
            <p className="font-medium mb-1">{t('licenseModal.info')}</p>
            <ul className="list-disc list-inside space-y-1">
              <li>{t('licenseModal.info1')}</li>
              <li>{t('licenseModal.info2')}</li>
              <li>{t('licenseModal.info3')}</li>
            </ul>
          </div>
        </div>

        <div className="flex gap-2">
          <Button variant="outline" onClick={() => shellOpen(`${SITE_URL}/dashboard/`)} className="flex-1">
            <ExternalLink className="w-4 h-4 mr-2" />
            {t('licenseModal.getKey')}
          </Button>
          <Button onClick={handleActivate} disabled={isLoading || licenseKey.replace(/-/g, '').length < 16} className="flex-1">
            {isLoading ? t('licenseModal.activating') : t('licenseModal.activate')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default LicenseModal;
