import React, { useEffect, useRef } from 'react';
import { useI18n } from '../../contexts/useI18n';
import { getProductName } from '../../config/appConfig';
import { useNetworkStore } from '../../stores/useNetworkStore';
import {
  selectInstallable,
  selectRunProgress,
  useUpdatesStore,
  type AppUpdateItem,
  type ModuleUpdateItem,
  type UpdateItem,
} from '../../stores/useUpdatesStore';
import { activateFocusTrap } from '../../utils/focusTrap';
import { formatCheckedAt } from '../../services/updates/formatCheckedAt';
import { recheckWhenStale } from '../../services/startupUpdateCheck';

export interface UpdatesDialogProps {
  onClose: () => void;
}

const BTN_PRIMARY = 'px-4 py-2 text-sm font-medium text-text-on-accent bg-accent rounded hover:bg-accent-hover transition-colors disabled:opacity-50';
const BTN_SECONDARY = 'px-4 py-2 text-sm font-medium text-text-primary border border-border rounded hover:bg-background-hover transition-colors disabled:opacity-50';
const BTN_LINK = 'text-sm text-accent underline hover:text-accent-hover';

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? v : v.toFixed(1)} ${units[i]}`;
}

function openExternal(url: string): void {
  if (!url) return;
  const w = window as unknown as {
    electron?: { ipcRenderer?: { invoke: (channel: string, ...args: unknown[]) => Promise<unknown> } };
  };
  void w.electron?.ipcRenderer?.invoke('app:open-external', url);
}

/** Whether a row can be ticked and installed: an in-app app update or any module, not yet applied. */
function isCheckable(item: UpdateItem): boolean {
  if (item.kind === 'app' && item.mode !== 'in-app') return false;
  return item.status === 'available' || item.status === 'failed';
}

/**
 * The one Updates view (task 0250): the app update and every installed module
 * with a newer catalog version, in a single list with per-item checkboxes.
 * Nothing is contacted until the user presses "Check for updates", and
 * nothing is installed until they press the install button.
 */
const UpdatesDialog: React.FC<UpdatesDialogProps> = ({ onClose }) => {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const phase = useUpdatesStore((s) => s.phase);
  const checkedAt = useUpdatesStore((s) => s.checkedAt);
  const offlineFlag = useUpdatesStore((s) => s.offline);
  const appCheckError = useUpdatesStore((s) => s.appCheckError);
  const catalogError = useUpdatesStore((s) => s.catalogError);
  const appHost = useUpdatesStore((s) => s.appHost);
  const currentVersion = useUpdatesStore((s) => s.currentVersion);
  const app = useUpdatesStore((s) => s.app);
  const modules = useUpdatesStore((s) => s.modules);

  useEffect(() => {
    void (async () => {
      await useUpdatesStore.getState().loadInfo(); // allow-getstate: mount effect, local info only
      // With automatic checks on, a failed or old result is looked at again; the Updates view never claims "up to date" on a stale one.
      await recheckWhenStale();
    })();
  }, []);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    const handle = activateFocusTrap(node);
    return () => handle.release();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const actions = useUpdatesStore.getState; // allow-getstate: event handlers only
  const busy = phase === 'checking' || phase === 'installing';
  // The store raises `offline` itself when a check is refused for "Allow web requests" being off.
  const offline = offlineFlag;
  const checked = checkedAt !== null;
  const beforeFirstCheck = !checked && (phase === 'idle' || phase === 'ready');

  const state = { app, modules };
  const installable = selectInstallable(state);
  const progress = selectRunProgress(state);
  const items: UpdateItem[] = [...(app ? [app] : []), ...modules];
  const checkable = items.filter(isCheckable);
  const allSelected = checkable.length > 0 && checkable.every((i) => i.selected);
  const restartPending = app?.status === 'ready-to-restart';
  const runItems = items.filter((i) => i.inRun);
  const failedCount = runItems.filter((i) => i.status === 'failed').length;
  // Only a check that just succeeded says so: a failed side is shown as an error, never as "up to date".
  const upToDate = checked && !app && modules.length === 0 && !offline && phase !== 'checking' && !appCheckError && !catalogError;

  const turnOn = async () => {
    if (await useNetworkStore.getState().requestAllow(true)) { // allow-getstate: event handler
      await actions().checkAll();
    }
  };

  const statusText = (item: UpdateItem): string => {
    switch (item.status) {
      case 'queued': return t('updates.statusQueued');
      case 'downloading': return t('updates.statusDownloading', { percent: Math.round(item.percent ?? 0) });
      case 'verifying': return t('updates.statusVerifying');
      case 'installing': return t('updates.statusInstalling');
      case 'updated': return t('updates.statusUpdated');
      case 'ready-to-restart': return t('updates.statusReadyToRestart');
      case 'failed':
        if (item.errorKind === 'blocked') return t('updateCheck.blockedByPrivacy');
        if (item.errorKind === 'unsupported') return t('updateCheck.cannotSelfUpdate');
        if (item.errorKind === 'cancelled') return t('updates.statusCancelled');
        if (item.errorKind === 'unavailable') return t('updates.errorUnavailable');
        if (item.errorKind === 'network') return t('updates.errorNetwork');
        // electron-updater's own text can hold headers and a stack; it is in the log.
        if (item.kind === 'app') return t('updates.errorDownload');
        return item.error ? t('updates.statusFailed', { message: item.error }) : t('updates.statusFailedNoMessage');
      default: return '';
    }
  };

  const renderStatus = (item: UpdateItem, id: string) => {
    const text = statusText(item);
    const failed = item.status === 'failed';
    const ok = item.status === 'updated' || item.status === 'ready-to-restart';
    const showBar = item.status === 'downloading';
    return (
      <div
        className={`ms-auto ps-3 text-xs text-end max-w-[45%] break-words ${failed ? 'text-danger' : 'text-text-secondary'}`}
        data-testid={`updates-status-${id}`}
        data-status={item.status}
      >
        {showBar && (
          <div className="h-1.5 w-24 rounded bg-background-warm overflow-hidden mb-1 ms-auto" aria-hidden="true">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(item.percent ?? 0)}%` }} />
          </div>
        )}
        {ok && <span aria-hidden="true" className="me-1">&#10003;</span>}
        {text}
      </div>
    );
  };

  const checkbox = (item: UpdateItem, name: string) => (
    <input
      type="checkbox"
      className="mt-1 shrink-0"
      aria-label={t('updates.selectItem', { name })}
      checked={item.selected}
      disabled={busy || !isCheckable(item)}
      onChange={(e) => actions().setSelected(item.key, e.target.checked)}
    />
  );

  const renderApp = (a: AppUpdateItem) => {
    const name = t('updates.appName', { product: getProductName(), version: a.toVersion });
    return (
      <li key="app" className="flex items-start gap-3 py-2" data-testid="updates-item-app">
        {a.mode === 'in-app'
          ? checkbox(a, name)
          // No checkbox here: keep its width so the text lines up with the module rows.
          : <span className="w-[13px] mt-1 shrink-0" aria-hidden="true" data-testid="updates-checkbox-spacer" />}
        <div className="min-w-0">
          <div className="text-text-primary font-medium">{name}</div>
          <div className="text-xs text-text-muted">{t('updates.versionChange', { from: a.fromVersion, to: a.toVersion })}</div>
          {a.releaseUrl && (
            <button type="button" className={BTN_LINK} onClick={() => openExternal(a.releaseUrl)}>
              {t('updates.releaseNotes')}
            </button>
          )}
          {a.mode === 'download-page' && (
            <div className="mt-1 flex flex-col items-start gap-2">
              <p className="text-xs text-text-secondary">{t('updates.appDownloadPageNote')}</p>
              <button type="button" className={BTN_SECONDARY} onClick={() => openExternal(a.releaseUrl)} data-testid="updates-open-download">
                {t('updates.openDownloadPage')}
              </button>
            </div>
          )}
        </div>
        {renderStatus(a, 'app')}
      </li>
    );
  };

  const renderModule = (m: ModuleUpdateItem) => {
    const size = formatBytes(m.sizeBytes);
    return (
      <li key={m.key} className="flex items-start gap-3 py-2" data-testid={`updates-item-${m.abbreviation}`}>
        {checkbox(m, m.name)}
        <div className="min-w-0">
          <div className="text-text-primary font-medium">{m.name} ({m.abbreviation})</div>
          <div className="text-xs text-text-muted">
            {t('updates.versionChange', { from: m.fromVersion, to: m.toVersion })}
            {size && <span className="ms-2">{size}</span>}
          </div>
        </div>
        {renderStatus(m, m.abbreviation)}
      </li>
    );
  };

  const installLabel = allSelected
    ? t('updates.updateAll')
    : t('updates.installSelected', { count: installable.length });

  return (
    <div className="fixed inset-0 bg-background-overlay flex items-center justify-center z-50 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="updates-title"
        className="bg-surface rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] p-6 flex flex-col gap-4"
        data-testid="updates-dialog"
      >
        <div>
          <h2 id="updates-title" className="text-xl font-semibold text-text-heading">{t('updates.title')}</h2>
          <p className="text-xs text-text-muted">
            {checkedAt
              ? t('updates.lastChecked', { time: formatCheckedAt(checkedAt) })
              : t('updates.notChecked')}
          </p>
        </div>

        <div className="flex flex-col gap-3 overflow-y-auto min-h-0">
          {offline && (
            <div className="flex flex-col items-start gap-2">
              <p className="text-text-secondary" data-testid="updates-offline">{t('updates.offline')}</p>
              <button type="button" className={BTN_PRIMARY} onClick={() => void turnOn()}>
                {t('moduleManagerDialog.turnOnNetwork')}
              </button>
            </div>
          )}

          {beforeFirstCheck && !offline && (
            <p className="text-sm text-text-secondary" data-testid="updates-contacts">
              {appHost ? t('updates.contacts', { host: appHost }) : t('updates.contactsCatalogsOnly')}
            </p>
          )}

          {phase === 'checking' && (
            <div className="flex items-center gap-3" data-testid="updates-checking">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-accent" />
              <p className="text-text-secondary">{t('updates.checking')}</p>
            </div>
          )}

          {appCheckError && (
            <p className="text-sm text-danger" data-testid="updates-app-error">
              {t('updates.appCheckError', { message: appCheckError })}
            </p>
          )}
          {catalogError && (
            <p className="text-sm text-danger" data-testid="updates-catalog-error">
              {t('updates.catalogError', { message: catalogError })}
            </p>
          )}

          {(app || modules.length > 0) && (
            <div data-testid="updates-list">
              {app && (
                <section aria-label={t('updates.sectionApp')}>
                  <h3 className="text-xs font-semibold uppercase text-text-muted">{t('updates.sectionApp')}</h3>
                  <ul className="divide-y divide-border">{renderApp(app)}</ul>
                </section>
              )}
              {modules.length > 0 && (
                <section aria-label={t('updates.sectionModules')} className={app ? 'mt-3' : ''}>
                  <h3 className="text-xs font-semibold uppercase text-text-muted">{t('updates.sectionModules')}</h3>
                  <ul className="divide-y divide-border">{modules.map(renderModule)}</ul>
                </section>
              )}
            </div>
          )}

          {upToDate && (
            <p className="text-text-secondary" data-testid="updates-up-to-date">
              {t('updates.upToDate')}{currentVersion ? ` (${currentVersion})` : ''}
            </p>
          )}

          {progress !== null && (
            <div data-testid="updates-progress">
              <div
                className="h-2 w-full rounded bg-background-warm overflow-hidden"
                role="progressbar"
                aria-label={t('updates.title')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
              >
                <div className="h-full bg-accent transition-[width]" style={{ width: `${progress}%` }} />
              </div>
              {phase === 'installing' && (
                <p className="text-xs text-text-secondary mt-1">{t('updates.installing', { percent: progress })}</p>
              )}
            </div>
          )}
          {/* Only the outcome is announced; the progress percent changes every poll and would flood a screen reader. */}
          <div aria-live="polite" className="flex flex-col gap-2">
            {phase === 'finished' && (
              <p className={failedCount > 0 ? 'text-danger' : 'text-text-primary'} data-testid="updates-finished">
                {failedCount > 0
                  ? t('updates.finishedSomeFailed', { failed: failedCount, total: runItems.length })
                  : t('updates.finishedAllOk')}
              </p>
            )}
            {restartPending && (
              <p className="text-text-primary" data-testid="updates-restart-note">{t('updates.restartNote')}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 pt-2 flex-wrap">
          {checkable.length >= 2 && (
            <label className="flex items-center gap-2 text-sm text-text-primary">
              <input
                type="checkbox"
                data-testid="updates-select-all"
                checked={allSelected}
                disabled={busy}
                onChange={(e) => actions().setAllSelected(e.target.checked)}
              />
              {t('updates.selectAll')}
            </label>
          )}
          <div className="ms-auto flex gap-3 flex-wrap justify-end">
            <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => void actions().checkAll()} data-testid="updates-check">
              {checked ? t('updates.checkAgain') : t('updates.checkNow')}
            </button>
            {installable.length > 0 && !busy && (
              <button
                type="button"
                className={restartPending ? BTN_SECONDARY : BTN_PRIMARY}
                onClick={() => void actions().installSelected()}
                data-testid="updates-install"
              >
                {installLabel}
              </button>
            )}
            {restartPending && (
              <button type="button" className={BTN_PRIMARY} onClick={() => actions().restartToUpdate()} data-testid="updates-restart">
                {t('updates.restartNow')}
              </button>
            )}
            <button type="button" className={BTN_SECONDARY} onClick={onClose} data-testid="updates-close">
              {restartPending ? t('updates.later') : t('updates.close')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default UpdatesDialog;
