import React, { useCallback, useEffect } from 'react';
import { useI18n } from '../contexts/useI18n';
import { useUpdateBannerStore, pendingUpdateIds } from '../stores/useUpdateBannerStore';
import { useUpdatesStore } from '../stores/useUpdatesStore';

/**
 * Banner across the top of the window when the opt-in startup check found
 * updates (task 0254). Replaces the old bottom-corner toast, which was easy to
 * miss. "View updates" opens the same Updates dialog as the header badge; the
 * close button hides it for the rest of the session (until a newer update is
 * found). Logical CSS only, theme tokens only, so RTL and dark mode follow.
 */
const UpdateBanner: React.FC = () => {
  const { t } = useI18n();
  const raised = useUpdateBannerStore((s) => s.visible);
  const dismissed = useUpdateBannerStore((s) => s.dismissed);
  // Follows the live updates state, so installing updates (from any route) shrinks or removes the banner.
  const pendingKey = useUpdatesStore((s) => pendingUpdateIds(s).join('\n'));
  const pending = pendingKey ? pendingKey.split('\n') : [];
  const count = pending.length;
  const visible = raised && pending.some((id) => !dismissed.includes(id));
  const dismiss = useUpdateBannerStore((s) => s.dismiss);
  const hide = useUpdateBannerStore((s) => s.hide);

  // The Updates dialog opened by any route (banner, header badge, menu): the notice has done its job.
  useEffect(() => {
    window.addEventListener('command:app:checkForUpdates', hide);
    return () => window.removeEventListener('command:app:checkForUpdates', hide);
  }, [hide]);

  const view = useCallback(() => {
    window.dispatchEvent(new CustomEvent('command:app:checkForUpdates'));
  }, [hide]);

  if (!visible) return null;

  return (
    <div
      role="region"
      aria-label={t('updates.bannerRegionLabel')}
      data-testid="update-banner"
      className="flex-shrink-0 flex items-center gap-md border-b-2 border-accent-hover bg-accent px-lg py-sm text-text-on-accent shadow-sm"
    >
      {/* Download-arrow icon: with the solid accent fill it keeps this notice apart from the quieter "Take a tour" hint. */}
      <svg className="w-5 h-5 flex-shrink-0" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" data-testid="update-banner-icon">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v8m0 0l-3.5-3.5M12 15.5l3.5-3.5" />
      </svg>
      <p role="status" className="flex-1 min-w-0 text-sm font-medium" data-testid="update-banner-message">
        {t('updates.bannerMessage', { count })}
      </p>

      <button
        type="button"
        onClick={view}
        data-testid="update-banner-view"
        className="flex-shrink-0 px-md py-xs text-sm font-medium rounded border border-text-on-accent hover:bg-text-on-accent/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-text-on-accent focus-visible:ring-offset-2 focus-visible:ring-offset-accent"
      >
        {t('updates.bannerView')}
      </button>

      <button
        type="button"
        onClick={dismiss}
        data-testid="update-banner-dismiss"
        aria-label={t('updates.bannerDismiss')}
        title={t('updates.bannerDismiss')}
        className="flex-shrink-0 w-7 h-7 flex items-center justify-center rounded hover:bg-text-on-accent/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-text-on-accent focus-visible:ring-offset-2 focus-visible:ring-offset-accent"
      >
        <span aria-hidden="true">✕</span>
      </button>
    </div>
  );
};

export default UpdateBanner;
