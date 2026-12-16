/**
 * UpdatesSection.tsx
 *
 * "Updates" tab of the Preferences dialog (task 0234): what version this is,
 * a button that opens the same Check for Updates dialog as the Help menu, the
 * release channel picker (Stable / Beta / Alpha, with a line under the chosen
 * one saying what it means), and the opt-in "Check for updates at startup".
 *
 * Nothing here contacts the network by itself. Mounting reads local facts only
 * (`updates.getInfo`/`canInstall` make no request), picking a channel only saves
 * it (`updates.setChannel`); the button hands over to the
 * dialog, which names the host and asks before it contacts anything. "Allow web
 * requests" still governs every check.
 */

import React, { useEffect, useState } from 'react';
import { useI18n } from '../../contexts/useI18n';
import ConfirmDialog from '../shared/ConfirmDialog';
import { unwrap } from '../../services/ipcResult';
import { useNetworkStore } from '../../stores/useNetworkStore';
import { usePreferencesStore } from '../../stores/usePreferencesStore';
import type { UpdateCheckInfo } from '../../../../electron/services/UpdateCheckService';
import type { UpdateChannel } from '../../../../electron/services/UpdateChannelConfig';
import type { UnsupportedReason } from '../../../../electron/services/UpdateInstallService';

/** Picker order, most conservative first; mirrors `UPDATE_CHANNELS` (not imported: it is main-process code). */
const CHANNELS: readonly UpdateChannel[] = ['stable', 'beta', 'alpha'];
const CHANNEL_RANK: Record<string, number> = { alpha: 0, beta: 1, rc: 1, stable: 2 };

const CHANNEL_KEYS: Record<UpdateChannel, { label: string; description: string }> = {
  stable: { label: 'preferencesDialog.updatesChannelStable', description: 'preferencesDialog.updatesChannelStableDescription' },
  beta: { label: 'preferencesDialog.updatesChannelBeta', description: 'preferencesDialog.updatesChannelBetaDescription' },
  alpha: { label: 'preferencesDialog.updatesChannelAlpha', description: 'preferencesDialog.updatesChannelAlphaDescription' },
};

/** The Preferences note shown for each reason an install cannot update itself. */
const NOTE_KEYS: Record<UnsupportedReason, string | null> = {
  'linux-package-manager': 'preferencesDialog.updatesNoteLinuxPackage',
  'macos-unsigned': 'preferencesDialog.updatesNoteMacUnsigned',
  'store-package': 'preferencesDialog.updatesNoteStorePackage',
  'not-packaged': null,
};

export const UpdatesSection: React.FC = () => {
  const { t } = useI18n();
  const allowWebRequests = useNetworkStore((s) => s.allowWebRequests);
  const loadNetwork = useNetworkStore((s) => s.load);
  const checkAtStartup = usePreferencesStore((s) => s.checkUpdatesAtStartup);
  const setCheckAtStartup = usePreferencesStore((s) => s.setCheckUpdatesAtStartup);
  const [info, setInfo] = useState<UpdateCheckInfo | null>(null);
  const [unsupported, setUnsupported] = useState<UnsupportedReason | null>(null);
  const [channelError, setChannelError] = useState(false);
  // Turning the startup check on while web requests are off: say why it will not run yet.
  const [needsWebNotice, setNeedsWebNotice] = useState(false);

  const toggleCheckAtStartup = (on: boolean) => {
    setCheckAtStartup(on);
    if (on && !allowWebRequests) setNeedsWebNotice(true);
  };

  const chooseChannel = async (channel: UpdateChannel) => {
    // Optimistic, so the description under the choice updates at once.
    setInfo((prev) => (prev ? { ...prev, selectedChannel: channel } : prev));
    try {
      setInfo(await unwrap(window.electron.updates.setChannel(channel)));
      setChannelError(false);
    } catch {
      setChannelError(true);
    }
  };

  useEffect(() => {
    void loadNetwork();
    let cancelled = false;
    void (async () => {
      try {
        const next = await unwrap(window.electron.updates.getInfo());
        if (!cancelled) setInfo(next);
      } catch {
        // Leave the version lines out; the button still works.
      }
      try {
        const res = await unwrap(window.electron.updates.canInstall());
        if (!cancelled && !res.supported && res.reason) setUnsupported(res.reason);
      } catch {
        // No note is better than a wrong one.
      }
    })();
    return () => { cancelled = true; };
  }, [loadNetwork]);

  const noteKey = unsupported ? NOTE_KEYS[unsupported] : null;
  const note = noteKey ? t(noteKey) : null;

  return (
    <div className="space-y-6" data-testid="updates-section">
      <p className="text-xs" style={{ color: 'var(--theme-text-secondary)' }}>
        {t('preferencesDialog.updatesIntro')}
      </p>

      <div className="space-y-1" data-testid="updates-version-block">
        <p className="text-sm font-medium" style={{ color: 'var(--theme-text-primary)' }} data-testid="updates-version">
          {info ? t('preferencesDialog.updatesVersion', { version: info.currentVersion }) : ' '}
        </p>
        {info?.buildId ? (
          <p className="text-xs" style={{ color: 'var(--theme-text-secondary)' }} data-testid="updates-build">
            {t('preferencesDialog.updatesBuild', { buildId: info.buildId })}
          </p>
        ) : null}
      </div>

      <div>
        <button
          type="button"
          className="px-3 py-1.5 text-sm font-medium rounded"
          style={{ background: 'var(--theme-accent-primary)', color: 'var(--theme-accent-text)' }}
          onClick={() => window.dispatchEvent(new CustomEvent('command:app:checkForUpdates'))}
          data-testid="updates-check-button"
        >
          {t('preferencesDialog.updatesCheckButton')}
        </button>
        {!allowWebRequests && (
          <p className="text-xs mt-2" style={{ color: 'var(--theme-text-secondary)' }} data-testid="updates-offline-note">
            {t('preferencesDialog.updatesOfflineNote')}
          </p>
        )}
      </div>

      {info ? (
        <fieldset data-testid="updates-channel">
          <legend className="text-sm font-medium mb-2" style={{ color: 'var(--theme-text-primary)' }}>
            {t('preferencesDialog.updatesChannelLabel')}
          </legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {CHANNELS.map((channel) => (
              <label key={channel} className="flex items-center gap-2 cursor-pointer text-sm" style={{ color: 'var(--theme-text-primary)' }}>
                <input
                  type="radio"
                  name="updates-channel"
                  value={channel}
                  checked={info.selectedChannel === channel}
                  onChange={() => void chooseChannel(channel)}
                  aria-describedby="updates-channel-description"
                  style={{ accentColor: 'var(--theme-accent-primary)' }}
                  data-testid={`updates-channel-${channel}`}
                />
                {t(CHANNEL_KEYS[channel].label)}
              </label>
            ))}
          </div>
          <p
            id="updates-channel-description"
            className="text-xs mt-2"
            style={{ color: 'var(--theme-text-secondary)' }}
            data-testid="updates-channel-description"
          >
            {t(CHANNEL_KEYS[info.selectedChannel].description)}
          </p>
          {/* A build newer than the chosen channel stays put until that channel catches up: no downgrade. */}
          {CHANNEL_RANK[info.channel ?? 'stable'] < CHANNEL_RANK[info.selectedChannel] && (
            <p className="text-xs mt-2" style={{ color: 'var(--theme-text-secondary)' }} data-testid="updates-channel-no-downgrade">
              {t('preferencesDialog.updatesChannelNoDowngrade', { version: info.currentVersion })}
            </p>
          )}
          {channelError && (
            <p className="text-xs mt-2" role="alert" style={{ color: 'var(--theme-text-secondary)' }}>
              {t('preferencesDialog.updatesChannelSaveError')}
            </p>
          )}
        </fieldset>
      ) : null}

      {note && (
        <p
          className="text-xs p-3 rounded border"
          style={{ borderColor: 'var(--theme-border-primary)', color: 'var(--theme-text-secondary)' }}
          data-testid="updates-unsupported-note"
        >
          {note}
        </p>
      )}

      <div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={checkAtStartup}
            onChange={(e) => toggleCheckAtStartup(e.target.checked)}
            className="w-4 h-4 rounded"
            style={{ accentColor: 'var(--theme-accent-primary)' }}
            data-testid="updates-check-at-startup"
          />
          <span className="text-sm font-medium" style={{ color: 'var(--theme-text-primary)' }}>
            {t('preferencesDialog.updatesStartupLabel')}
          </span>
        </label>
        <p className="text-xs mt-1" style={{ color: 'var(--theme-text-secondary)' }}>
          {t('preferencesDialog.updatesStartupDescription')}
        </p>
      </div>

      <ConfirmDialog
        open={needsWebNotice}
        title={t('preferencesDialog.updatesStartupNeedsWebTitle')}
        message={t('preferencesDialog.updatesStartupNeedsWebMessage')}
        confirmLabel={t('preferencesDialog.updatesStartupNeedsWebOpenPrivacy')}
        cancelLabel={t('preferencesDialog.updatesStartupNeedsWebOk')}
        onConfirm={() => {
          setNeedsWebNotice(false);
          window.dispatchEvent(new CustomEvent('open-preferences-section', { detail: 'privacy' }));
        }}
        onCancel={() => setNeedsWebNotice(false)}
      />
    </div>
  );
};
