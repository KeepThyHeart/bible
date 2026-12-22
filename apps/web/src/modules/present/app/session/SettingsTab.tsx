import { useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { presentStore } from '../../stores/presentStore';
import { clearDeviceRole, deviceRoleStore } from '../setup/deviceRole';
import { useStore } from '../../../../hooks/useStore';
import { ScreenSection } from '../control/sections';

export const SIMPLE_VIEWER_PATH = '/present/solo';

/**
 * The Settings tab: what the screen looks like (text size, theme, clicker
 * keys), the simple viewer, reset layout, and which role this device has.
 * `onResetLayout` is absent on the phone, which has no resizable layout.
 */
export function SettingsTab(props: { onResetLayout?: () => void }) {
  const { t } = useTranslation();
  const role = useStore(deviceRoleStore, () => deviceRoleStore.role);
  const session = useStore(presentStore, () => presentStore.session);
  const [confirmRole, setConfirmRole] = useState(false);

  // Leaving a role while a session exists would silently abandon the presentation: ask first.
  const changeRole = (): void => {
    if (session) presentStore.leave();
    setConfirmRole(false);
    clearDeviceRole();
  };

  return (
    <div class="pz-tabbody" data-tab="settings">
      <ScreenSection />

      <section class="present-panel__menu-section">
        <a class="present-panel__button" href={SIMPLE_VIEWER_PATH} target="_blank" rel="noopener noreferrer">
          <i class="fa-solid fa-display" aria-hidden="true" />
          {t('present.control.openSimpleViewer')}
        </a>
        <p class="present-panel__hint">{t('present.control.simpleViewerHint')}</p>
      </section>

      {props.onResetLayout && (
        <section class="present-panel__menu-section">
          <button type="button" class="present-panel__button" onClick={props.onResetLayout}>
            <i class="fa-solid fa-table-columns" aria-hidden="true" />
            {t('present.app.resetLayout')}
          </button>
        </section>
      )}

      <section class="present-panel__menu-section">
        <div class="pz-tabbody__row">
          <span>
            {t('present.settings.device', { defaultValue: 'This device:' })}{' '}
            <strong>
              {role === 'viewer'
                ? t('present.role.viewer', { defaultValue: 'Viewer' })
                : t('present.role.controller', { defaultValue: 'Controller' })}
            </strong>
          </span>
          {!confirmRole && (
            <button type="button" class="pz-btn" onClick={() => (session ? setConfirmRole(true) : changeRole())}>
              {t('present.settings.changeRole', { defaultValue: 'Change' })}
            </button>
          )}
        </div>
        {confirmRole && (
          <div
            class="pz-tabbody__row"
            role="alertdialog"
            aria-label={t('present.settings.changeRoleTitle', { defaultValue: 'Change role' })}
            onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setConfirmRole(false); } }}
          >
            <span>{t('present.settings.changeRoleConfirm', { defaultValue: 'Changing the role stops controlling the presentation from this device.' })}</span>
            <button type="button" class="pz-btn pz-btn--danger" onClick={changeRole}>
              {t('present.settings.changeRoleYes', { defaultValue: 'Change role' })}
            </button>
            <button type="button" class="pz-btn" autofocus onClick={() => setConfirmRole(false)}>{t('common.cancel')}</button>
          </div>
        )}
      </section>
    </div>
  );
}
