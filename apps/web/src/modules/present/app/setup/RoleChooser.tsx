import { useTranslation } from 'react-i18next';
import { SCREEN_PATH, setDeviceRole } from './deviceRole';
import './setup.css';

/**
 * First visit to the Presenter on this device: is it the controller or the
 * screen? Two large cards, one question. A viewer goes straight to the screen
 * page; a controller stays here and the page opens on its Displays tab.
 */
export function RoleChooser(props: { onViewer?: () => void } = {}) {
  const { t } = useTranslation();

  const chooseController = (): void => setDeviceRole('controller');
  const chooseViewer = (): void => {
    setDeviceRole('viewer');
    if (props.onViewer) props.onViewer();
    else window.location.assign(SCREEN_PATH);
  };

  return (
    <div class="pz-role" role="group" aria-labelledby="pz-role-title">
      <h1 id="pz-role-title" class="pz-role__title">{t('present.role.title', { defaultValue: 'What is this device for?' })}</h1>
      <div class="pz-role__cards">
        <button type="button" class="pz-role__card" data-role="controller" onClick={chooseController}>
          <i class="fa-solid fa-laptop" aria-hidden="true" />
          <span class="pz-role__name">{t('present.role.controller', { defaultValue: 'Controller' })}</span>
          <span class="pz-role__text">
            {t('present.role.controllerText', { defaultValue: 'I want to use this device to control the presentation (e.g., my laptop).' })}
          </span>
        </button>
        <button type="button" class="pz-role__card" data-role="viewer" onClick={chooseViewer}>
          <i class="fa-solid fa-tv" aria-hidden="true" />
          <span class="pz-role__name">{t('present.role.viewer', { defaultValue: 'Viewer' })}</span>
          <span class="pz-role__text">
            {t('present.role.viewerText', { defaultValue: 'This is the screen for viewing the content, like a projector or display screen.' })}
          </span>
        </button>
      </div>
    </div>
  );
}
