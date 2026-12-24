import React, { useEffect, useState } from 'react';
import { useI18n } from '../contexts/useI18n';
import { unwrap } from '../services/ipcResult';
import type { UserDbStatus } from '../../../electron/services/sharedUserDb';

type Ipc = { invoke: (channel: string, ...args: unknown[]) => Promise<unknown> };

function getIpc(): Ipc | undefined {
  return (window as unknown as { electron?: { ipcRenderer?: Ipc } }).electron?.ipcRenderer;
}

/** Reads the user database status (once, plus a retry while it is still opening). */
export function useUserDbStatus(): UserDbStatus | null {
  const [status, setStatus] = useState<UserDbStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const poll = async () => {
      const ipc = getIpc();
      if (!ipc) return;
      try {
        const s = await unwrap(ipc.invoke('userData:get-status') as Promise<never>) as UserDbStatus;
        if (cancelled) return;
        setStatus(s);
        if (s.state === 'pending' && ++tries < 10) timer = setTimeout(poll, 1500);
      } catch {
        /* status is advisory */
      }
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, []);
  return status;
}

/**
 * Persistent (not dismissible) banner shown when the encrypted user database
 * cannot be opened because its key is unreadable. Nothing has been changed.
 */
const UserDataLockedBanner: React.FC = () => {
  const { t } = useI18n();
  const status = useUserDbStatus();
  if (status?.state !== 'locked') return null;
  const reason = status.reason ?? 'decrypt_failed';
  return (
    <div
      role="alert"
      data-testid="user-data-locked-banner"
      className="flex-shrink-0 flex items-center gap-md border-b-2 border-accent-hover bg-accent px-lg py-sm text-text-on-accent shadow-sm"
    >
      <div className="flex-1 min-w-0 text-sm">
        <p className="font-medium">{t('userData.locked.title')}</p>
        <p data-testid="user-data-locked-message">{t(`userData.locked.${reason}`)}</p>
      </div>
      <button
        type="button"
        data-testid="user-data-locked-restart"
        onClick={() => { void getIpc()?.invoke('userData:relaunch'); }}
        className="flex-shrink-0 px-md py-xs text-sm font-medium rounded border border-text-on-accent hover:bg-text-on-accent/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-text-on-accent"
      >
        {t('userData.locked.restart')}
      </button>
    </div>
  );
};

export default UserDataLockedBanner;
