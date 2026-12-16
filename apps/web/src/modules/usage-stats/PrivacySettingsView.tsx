/** The lazy `preferences:privacy` view (see `binding.ts`): Settings > Privacy. */
import { useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { browserAsksNotToTrack, isOptedOut, setOptedOut } from './optOut';

export default function PrivacySettingsView() {
  const { t } = useTranslation();
  const [counted, setCounted] = useState(() => !isOptedOut());
  const asksNotToTrack = browserAsksNotToTrack();

  return (
    <div class="settings-panel__section" data-section="privacy">
      <div class="settings-panel__section-header">
        <h4 class="settings-panel__section-title">{t('usageStats.title')}</h4>
      </div>
      <label class="settings-panel__field settings-panel__field--checkbox">
        <input
          type="checkbox"
          role="switch"
          checked={counted}
          onChange={(e) => {
            const on = (e.target as HTMLInputElement).checked;
            setCounted(on);
            setOptedOut(!on);
          }}
        />
        <span>{t('usageStats.count')}</span>
      </label>
      {asksNotToTrack && <p class="settings-panel__field-hint" data-testid="usage-dnt">{t('usageStats.browserOptOut')}</p>}
      <p class="settings-panel__field-hint">{t('usageStats.counted')}</p>
      <p class="settings-panel__field-hint">{t('usageStats.never')}</p>
      <p class="settings-panel__field-hint">
        {t('usageStats.attribution')}{' '}
        <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer">IP Geolocation by DB-IP</a> (CC BY 4.0)
      </p>
    </div>
  );
}
