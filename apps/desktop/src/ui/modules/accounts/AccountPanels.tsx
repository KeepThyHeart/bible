/**
 * AccountPanels.tsx (task 0235): the history-shaped panels of the Account section: Recently deleted, note version
 * history, Activity with Undo, the paused-sync banner and the reset-link flow. They read through `useAccountsStore`
 * (which talks to main); every list is fetched on mount and paged with "Load more". Times arrive as epoch ms and are
 * formatted here. Nothing is logged.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Activity, ConfirmDeletesDialog, ItemHistory, RecentlyDeleted, RestoreForm, SyncPausedBanner,
  type ActivityBatch, type DeletedItem, type ItemVersion, type RestoreReport, type SkippedItem, type UndoReport,
} from '@bible/ui';
import type { Sync } from '@bible/core/browser';
import type {
  ActivityBatchDto, HistoryReportDto, TrashItemDto, VersionDto,
} from '../../../../electron/modules/accounts/types';
import { useI18n } from '../../contexts/useI18n';
import { describeSummary } from './describe';
import { failureKey } from './errors';
import type { AccountLabelSets } from './labels';
import { useAccountsStore } from './useAccountsStore';

const time = (ms: number): string => new Date(ms).toLocaleString();

function useTypeLabel(): (type: string) => string {
  const { t } = useI18n();
  return useCallback((type: string) => {
    const key = `accounts.type.${type}`;
    const v = t(key);
    return v === key ? t('accounts.type.other') : v;
  }, [t]);
}

/** Skipped items name themselves from the list the host holds (the main side never sends content for them). */
function skippedOf(report: HistoryReportDto, summaries: Map<string, string>, t: (k: string) => string): SkippedItem[] {
  return report.skipped.map((s) => ({
    id: s.id, summary: describeSummary(summaries.get(s.id) ?? '', ''), reason: t(`accounts.skip.${s.reason}`),
  }));
}

function useScopedError(...scopes: Array<'history'>): string | undefined {
  const { t } = useI18n();
  const error = useAccountsStore((s) => s.error);
  return error && (scopes as string[]).includes(error.scope) ? t(failureKey(error.token)) : undefined;
}

function LoadMore({ show, onClick }: { show: boolean; onClick(): void }) {
  const { t } = useI18n();
  return show ? <button type="button" className="kth-btn kth-btn--sm" onClick={onClick}>{t('accounts.moreHistory')}</button> : null;
}

export function RecentlyDeletedPanel({ labels }: { labels: AccountLabelSets }) {
  const { t } = useI18n();
  const typeLabel = useTypeLabel();
  const loadDeleted = useAccountsStore((s) => s.loadDeleted);
  const restoreDeleted = useAccountsStore((s) => s.restoreDeleted);
  const error = useScopedError('history');
  const historyDays = useAccountsStore((s) => s.info?.server?.historyDays);
  const [items, setItems] = useState<TrashItemDto[]>([]);
  const [more, setMore] = useState<number | null>(null);
  const [unreadable, setUnreadable] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async (before?: number, replace = false) => {
    const page = await loadDeleted(before);
    if (!page) { setLoaded(true); return; }
    setItems((cur) => (replace ? page.items : [...cur, ...page.items]));
    setMore(page.more && page.before !== undefined ? page.before : null);
    setUnreadable(page.unreadable);
    setLoaded(true);
  }, [loadDeleted]);
  useEffect(() => { void load(undefined, true); }, [load]);

  const shown: DeletedItem[] = items.map((i) => {
    const label = typeLabel(i.type);
    return { id: i.id, type: i.type, typeLabel: label, summary: describeSummary(i.summary, label), deletedAt: time(i.deletedAt) };
  });
  const onRestore = async (ids: string[]): Promise<RestoreReport> => {
    const summaries = new Map(items.map((i) => [i.id, i.summary]));
    const report = await restoreDeleted(ids);
    if (!report) return { restored: 0, skipped: [] };
    const skipped = new Set(report.skipped.map((s) => s.id));
    setItems((cur) => cur.filter((i) => !ids.includes(i.id) || skipped.has(i.id)));
    return { restored: report.restored + report.deleted, skipped: skippedOf(report, summaries, t) };
  };
  if (!loaded) return <p className="kth-account__muted">{t('accounts.historyLoading')}</p>;
  return (
    <div className="kth-account__stack" data-testid="accounts-trash">
      <RecentlyDeleted
        items={shown} onRestore={onRestore} error={error} labels={labels.recentlyDeleted}
        intro={typeof historyDays === 'number' && historyDays > 0 ? t('accounts.recentlyDeleted.introDays', { count: historyDays }) : undefined}
      />
      {unreadable > 0 ? <p className="kth-account__muted">{t('accounts.unreadable', { n: unreadable })}</p> : null}
      <LoadMore show={more !== null} onClick={() => { if (more !== null) void load(more); }} />
    </div>
  );
}

export function ActivityPanel({ labels }: { labels: AccountLabelSets }) {
  const { t } = useI18n();
  const typeLabel = useTypeLabel();
  const loadActivity = useAccountsStore((s) => s.loadActivity);
  const undo = useAccountsStore((s) => s.undo);
  const error = useScopedError('history');
  const [batches, setBatches] = useState<ActivityBatchDto[]>([]);
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const [more, setMore] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async (before?: number, replace = false) => {
    const page = await loadActivity(before);
    if (page) {
      setBatches((cur) => (replace ? page.batches : [...cur, ...page.batches]));
      setMore(page.more && page.before !== undefined ? page.before : null);
    }
    setLoaded(true);
  }, [loadActivity]);
  useEffect(() => { void load(undefined, true); }, [load]);

  const shown: ActivityBatch[] = batches.map((b) => ({
    id: b.id, at: time(b.at), device: b.device ?? '', system: b.system, undone: undone.has(b.id), undoDeletes: b.undoDeletes, ...(b.partial ? { partial: true } : {}),
    items: b.items.map((i) => {
      const label = typeLabel(i.type);
      return { id: i.id, summary: describeSummary(i.summary, label), typeLabel: label, op: i.op };
    }),
  }));
  const onUndo = async (batchId: string, opts?: { confirm?: boolean }): Promise<UndoReport> => {
    const summaries = new Map(batches.flatMap((b) => b.items.map((i) => [i.id, i.summary] as const)));
    const report = await undo(batchId, opts?.confirm !== false);
    if (!report) return { skipped: [] };
    if (report.needsConfirm !== undefined) return { skipped: [], needsConfirm: report.needsConfirm };
    setUndone((cur) => new Set(cur).add(batchId));
    return { skipped: skippedOf(report, summaries, t) };
  };
  if (!loaded) return <p className="kth-account__muted">{t('accounts.historyLoading')}</p>;
  return (
    <div className="kth-account__stack" data-testid="accounts-activity">
      <Activity
        batches={shown} onUndo={onUndo} error={error} labels={labels.activity} confirmLabels={labels.confirmDeletes}
      />
      <LoadMore show={more !== null} onClick={() => { if (more !== null) void load(more); }} />
    </div>
  );
}

/** Version history of one note: `noteId` is the local note id (or a `.bn` path). */
export function NoteHistoryPanel({ noteId, labels, onClose }: { noteId: string; labels: AccountLabelSets; onClose(): void }) {
  const { t } = useI18n();
  const loadVersions = useAccountsStore((s) => s.loadVersions);
  const restoreVersion = useAccountsStore((s) => s.restoreVersion);
  const error = useScopedError('history');
  const [state, setState] = useState<{ id: string; versions: VersionDto[] } | 'missing' | null>(null);

  const load = useCallback(async () => {
    const out = await loadVersions({ noteId });
    setState(out ?? 'missing');
  }, [loadVersions, noteId]);
  useEffect(() => { void load(); }, [load]);

  if (state === null) return <p className="kth-account__muted">{t('accounts.historyLoading')}</p>;
  const close = <button type="button" className="kth-btn kth-btn--sm" onClick={onClose}>{t('accounts.close')}</button>;
  if (state === 'missing') {
    return (
      <div className="kth-account__stack" data-testid="accounts-note-history">
        <p className="kth-account__muted">{t('accounts.noteHistory.missing')}</p>
        {error ? <p className="kth-account__error" role="alert">{error}</p> : null}
        {close}
      </div>
    );
  }
  const versions: ItemVersion[] = state.versions.map((v) => ({
    id: v.id, at: time(v.at), device: v.device ?? '', text: v.text, deleted: v.deleted, current: v.current,
  }));
  const current = state.versions.find((v) => v.current)?.text ?? '';
  const onRestore = async (versionId: string): Promise<void> => {
    const report = await restoreVersion(state.id, versionId);
    if (report) await load();
  };
  return (
    <div className="kth-account__stack" data-testid="accounts-note-history">
      <ItemHistory versions={versions} current={current} onRestore={onRestore} error={error} labels={labels.itemHistory} />
      {close}
    </div>
  );
}

/** The mass-delete brake: a banner with Continue (after a confirmation) and Keep. */
export function PausedBanner({ paused, labels }: {
  paused: NonNullable<Sync.SyncStatus['paused']>; labels: AccountLabelSets;
}) {
  const typeLabel = useTypeLabel();
  const confirmDeletes = useAccountsStore((s) => s.confirmDeletes);
  const keepMine = useAccountsStore((s) => s.keepMine);
  const keepDeleted = useAccountsStore((s) => s.keepDeleted);
  const [asking, setAsking] = useState(false);
  const byType = Object.entries(paused.byKind).map(([kind, count]) => ({ typeLabel: typeLabel(kind), count }));
  return (
    <>
      <SyncPausedBanner
        direction={paused.direction} deletes={byType} labels={labels.syncPaused}
        onContinue={() => setAsking(true)}
        onKeep={() => (paused.direction === 'send' ? keepDeleted() : keepMine())}
      />
      {asking ? (
        <ConfirmDeletesDialog
          count={paused.deletes} byType={byType} labels={labels.confirmDeletes}
          onCancel={() => setAsking(false)}
          onConfirm={() => { setAsking(false); void confirmDeletes(paused.direction); }}
        />
      ) : null}
    </>
  );
}

/** After a pasted reset link was accepted: restore by email (recoverable) or start fresh. */
export function ResetFlowPanel({ labels, checkStrength, busy, error }: {
  labels: AccountLabelSets;
  checkStrength(pw: string): Promise<{ score: 0 | 1 | 2 | 3 | 4; feedback: string[] }>;
  busy: boolean; error?: string;
}) {
  const { t } = useI18n();
  const flow = useAccountsStore((s) => s.resetFlow);
  const restore = useAccountsStore((s) => s.restoreWithEmailLink);
  const startOver = useAccountsStore((s) => s.startOver);
  const cancel = useAccountsStore((s) => s.cancelReset);
  if (!flow) return null;
  return (
    <div className="kth-account__stack" data-testid="accounts-reset-flow">
      <RestoreForm
        mode={flow.mode} checkStrength={checkStrength} busy={busy} error={error} hasEmail
        labels={labels.restore} startOverLabels={labels.startOver}
        onRestore={(v) => restore(v)}
        onStartFresh={(v) => startOver(v)}
      />
      <button type="button" className="kth-account__link" onClick={cancel}>{t('accounts.cancel')}</button>
    </div>
  );
}
