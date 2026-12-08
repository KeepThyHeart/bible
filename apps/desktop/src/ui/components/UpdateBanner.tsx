import React, { useCallback } from 'react';
import { useI18n } from '../contexts/useI18n';
import { useUpdateBannerStore } from '../stores/useUpdateBannerStore';

/**
 * Banner across the top of the window when the opt-in startup check found
 * updates (task 0254). Replaces the old bottom-corner toast, which was easy to
 * miss. "View updates" opens the same Updates dialog as the header badge; the
 * close button hides it for the rest of the session (until a newer update is
 * found). Logical CSS only, theme tokens only, so RTL and dark mode follow.
 */
const UpdateBanner: React.FC = () => {
  const { t } = useI18n();
  const visible = useUpdateBannerStore((s) => s.visible);
  const count = useUpdateBannerStore((s) => s.count);
  const dismiss = useUpdateBannerStore((s) => s.dismiss);
  const hide = useUpdateBannerStore((s) => s.hide);

  const view = useCallback(() => {
    hide();
    window.dispatchEvent(new CustomEvent('command:app:checkForUpdates'));
  }, [hide]);

  if (!visible) return null;

  return (
    <div
      role="region"
      aria-label={t('updates.bannerRegionLabel')}
      data-testid="update-banner"
      className="flex-shrink-0 flex items-center gap-md border-b border-border bg-accent-soft px-lg py-sm"
    >
      <p role="status" className="flex-1 min-w-0 text-sm text-text-primary" data-testid="update-banner-message">
        {t('updates.bannerMessage', { count })}
      </p>

      <button
        type="button"
        onClick={view}
        data-testid="update-banner-view"
        className="flex-shrink-0 px-md py-xs text-sm rounded bg-accent text-text-on-accent hover:bg-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {t('updates.bannerView')}
      </button>

      <button
        type="button"
        onClick={dismiss}
        data-testid="update-banner-dismiss"
        aria-label={t('updates.bannerDismiss')}
        title={t('updates.bannerDismiss')}
        className="flex-shrink-0 w-7 h-7 flex items-center justify-center rounded text-text-secondary hover:bg-background-hover hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span aria-hidden="true">✕</span>
      </button>
    </div>
  );
};

export default UpdateBanner;
