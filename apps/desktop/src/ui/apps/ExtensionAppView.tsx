/**
 * The view of an extension app on desktop (task 0080, M3 row 11): the host-drawn app header (so an extension
 * cannot impersonate host chrome) above the extension's own sandboxed iframe, hosted by the desktop
 * `ExtensionPanelHost` in app mode. `keepAlive: 'never'` means mounted == shown, so mount/unmount report
 * the app's visibility to the main process (which tells the owning extension, if it listens).
 */
import React from 'react';
import { useI18n } from '../contexts/useI18n';
import { translateWithDefault } from '../utils/translateWithDefault';
import ExtensionPanelHost from '../components/extensions/ExtensionPanelHost';
import { AppHeaderActions, AppHeaderMeta } from './AppHeader';
import { appRegistry } from './appHost';
import { openBible } from '../services/ensureBiblePane';
import { resolveLabelRef } from './navEntries';
import type { ExtensionAppInfo } from './extensionApps';

interface Props {
  extensionId: string;
  info: ExtensionAppInfo;
}

type AppVisibilityIpc = (extensionId: string, shortId: string, visible: boolean) => unknown;

function reportVisibility(extensionId: string, shortId: string, visible: boolean): void {
  const fn = (window as unknown as { electron?: { extensions?: { appVisibility?: AppVisibilityIpc } } })
    .electron?.extensions?.appVisibility;
  try {
    const result = fn?.(extensionId, shortId, visible);
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      (result as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    // Visibility is advisory; a failed report must never break the app view.
  }
}

const APP_BAR_BUTTON =
  'rounded border border-border px-md py-xs text-sm text-text-primary hover:bg-background-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/** Back to the Bible (the host's default app). */
export function closeExtensionApp(): void {
  void openBible();
}

export const ExtensionAppView: React.FC<Props> = ({ extensionId, info }) => {
  const { t, i18n } = useI18n();
  const [failed, setFailed] = React.useState(false);

  // Visible means the app's uiEntry lookup has resolved: that lookup activates a lazily activated owner,
  // so a report sent any earlier would reach a worker that is not yet listening. Hidden is sent on unmount,
  // and only if visible was.
  const reportedVisible = React.useRef(false);
  const reportReady = React.useCallback(() => {
    reportedVisible.current = true;
    reportVisibility(extensionId, info.shortId, true);
  }, [extensionId, info.shortId]);
  React.useEffect(() => {
    return () => {
      if (reportedVisible.current) {
        reportedVisible.current = false;
        reportVisibility(extensionId, info.shortId, false);
      }
    };
  }, [extensionId, info.shortId]);

  const desc = appRegistry.get(info.id);
  const title = desc ? resolveLabelRef(desc.title, t, i18n) : resolveLabelRef({ extensionId, text: info.title }, t, i18n);
  const backLabel = translateWithDefault(t, 'apps.extension.backToBible', 'Back to Bible');

  const openSettings = (): void => {
    window.dispatchEvent(
      new CustomEvent('open-preferences-extension-settings', { detail: { extensionId } }),
    );
  };

  return (
    <section
      className="flex h-full min-h-0 flex-col bg-background text-text-primary"
      data-extension-app={info.id}
      aria-label={title}
    >
      <AppHeaderMeta>
        {translateWithDefault(t, 'apps.extension.by', 'by {publisher}').replace('{publisher}', info.publisher)}
      </AppHeaderMeta>
      {info.hasSettings && (
        <AppHeaderActions>
          <button
            type="button"
            className={APP_BAR_BUTTON}
            aria-label={translateWithDefault(t, 'apps.extension.settingsFor', '{app} settings').replace('{app}', title)}
            onClick={openSettings}
          >
            {translateWithDefault(t, 'apps.extension.settings', 'Settings')}
          </button>
        </AppHeaderActions>
      )}
      <div className="relative min-h-0 flex-1">
        {failed ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-md p-lg text-center">
            <p className="text-sm text-text-secondary">
              {translateWithDefault(t, 'apps.extension.unavailable', 'This app is not available right now.')}
            </p>
            <button
              type="button"
              className="rounded bg-primary px-md py-xs text-sm text-text-on-primary"
              onClick={closeExtensionApp}
            >
              {backLabel}
            </button>
          </div>
        ) : (
          <ExtensionPanelHost
            extensionId={extensionId}
            appShortId={info.shortId}
            appTitle={title}
            onReady={reportReady}
            onUnavailable={() => setFailed(true)}
          />
        )}
      </div>
    </section>
  );
};

export default ExtensionAppView;
