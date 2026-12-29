import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReadingPlans } from '@bible/core/browser';
import { AppPage, Dialog, MessageBox, Notice } from '@bible/ui';
import { useI18n } from '../../../contexts/useI18n';
import { getReadingPlanService } from '../readingPlansAPI';
import { openPlanReading } from '../useActiveReadingStore';
import { useReadingPlanStore } from '../useReadingPlanStore';
import { useReadingPlanNavStore, validScheduleUndo } from '../useReadingPlanNavStore';
import { openReadingPlansBeside } from '../openBeside';
import { rpTextWith } from '../rpText';
import { ensureReferenceLocales } from '../../../services/localizedReferenceParser';
import { useReadingPlanLabels } from './useReadingPlanLabels';
import { useReadingPlanData } from './readingPlanData';
import ReadingPlanDetail from './ReadingPlanDetail';
import PlanEditorView from './PlanEditorView';
import AgendaTab from './AgendaTab';
import RescheduleDialog from './RescheduleDialog';
import type { ReschedulePreview } from './RescheduleDialog';
import { SettingsGroupSection } from '../../../components/PreferencesDialog/SettingsGroupSection';
import { usePreferencesStore } from '../../../stores/usePreferencesStore';
import AddPlanView from './AddPlanView';
import PlanSettingsDialog from './PlanSettingsDialog';
import ListenConfirmHost from './ListenConfirmHost';
import ListenQrDialog from '../ListenQrDialog';
import { startListening } from '../planListenSession';
import { desktopReaderPort } from '../../audio/desktopPorts';
import { audioStore } from '../../audio/audioState';
import type { PlanSettingsMode } from './PlanSettingsDialog';

/** `APP_WILL_HIDE_EVENT` of `apps/DesktopAppStage` (not imported: the stage imports the app views). */
const APP_WILL_HIDE_EVENT = 'app:will-hide';

/** The plan cards, or one of the views they open (each with Back to the cards). */
type View =
  | { kind: 'home' }
  | { kind: 'add' }
  | { kind: 'editor'; planKey: string | null }
  | { kind: 'plan'; id: string; highlight: { day: number; index: number } | null };

type SettingsTarget = { kind: 'start'; planKey: string } | { kind: 'edit'; id: string } | null;

const EMPTY_PROGRESS: ReadingPlans.ProgressIndex = new Map();
const EMPTY_COMPLETIONS: ReadingPlans.Completion[] = [];
const STATUS_ORDER: Record<ReadingPlans.Enrollment['status'], number> = { active: 0, paused: 1, completed: 2 };

/**
 * Reading plans app (tasks 0073, 0222) on the shared `AppPage`, without tabs: one card per plan (how it stands, what
 * to read next, its calendar), and in place of the cards the views they open: adding a plan (library, editor) and a
 * plan's full view. The reading-plan settings open in a dialog from the title row. One settings dialog serves
 * starting and editing a plan; one Reschedule dialog serves a plan that has fallen behind.
 */
const ReadingPlansPane: React.FC<{ asApp?: boolean }> = ({ asApp = false }) => {
  const { t, locale } = useI18n();
  const labels = useReadingPlanLabels();
  // The editor's passage picker parses in the UI language: load that language's reference data first.
  const [, setRefLocaleReady] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(ensureReferenceLocales([locale])).catch(() => {}).then(() => { if (!cancelled) setRefLocaleReady((n) => n + 1); });
    return () => { cancelled = true; };
  }, [locale]);
  const service = getReadingPlanService();
  const storeLoaded = useReadingPlanStore((s) => s.loaded);
  const storeError = useReadingPlanStore((s) => s.error);
  const refreshStore = useReadingPlanStore((s) => s.refresh);
  useEffect(() => { void refreshStore(); }, [refreshStore]);
  const { data, loaded, error: dataError } = useReadingPlanData();

  const [showSettings, setShowSettings] = useState(false);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const weekStart: 0 | 1 = usePreferencesStore((st) => st.readingPlanWeekStart) === 'sunday' ? 0 : 1;
  const [settings, setSettings] = useState<SettingsTarget>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [phoneId, setPhoneId] = useState<string | null>(null);
  const [listenNote, setListenNote] = useState<string | null>(null);
  const todays = useReadingPlanStore((s) => s.todays);
  const listenable = useMemo(
    () => new Set(todays.filter((v) => ReadingPlans.listenItemsFor(v).length > 0).map((v) => v.enrollmentId)),
    [todays],
  );
  const focusHeading = useRef(false);

  const ordered = useMemo(
    () => [...data.enrollments].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]),
    [data.enrollments],
  );
  const scheduleUndo = useReadingPlanNavStore((s) => s.scheduleUndo);
  const displayName = labels.localizePlanName;
  const error = actionError ?? dataError ?? storeError;

  const go = (next: View) => { setActionError(null); setView(next); };
  const showPlan = (id: string, highlight: { day: number; index: number } | null = null) => go({ kind: 'plan', id, highlight });
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    try {
      setActionError(null);
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  // Docked in Study, the pane stays mounted while another app is shown: close its dialogs (they are portalled to
  // <body>) and go back to "where am I" when its app is hidden. As an app it is unmounted instead.
  const rootRef = useRef<HTMLDivElement>(null);
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const onHide = () => { setSettings(null); setRescheduleId(null); setRemoveId(null); setPhoneId(null); setShowSettings(false); setView({ kind: 'home' }); setEpoch((n) => n + 1); };
    window.addEventListener(APP_WILL_HIDE_EVENT, onHide);
    return () => window.removeEventListener(APP_WILL_HIDE_EVENT, onHide);
  }, []);

  // The reader's "View reading plan": open the plan view on that reading.
  const request = useReadingPlanNavStore((s) => s.request);
  useEffect(() => {
    if (!request || !loaded) return;
    // The request is for the Reading plans app (the reader opens it next). A copy of this pane docked in the
    // Study workspace must leave it alone, or the app would open without it.
    if (rootRef.current?.closest('[data-app]')?.getAttribute('data-app') === 'study') return;
    const r = useReadingPlanNavStore.getState().consume(); // allow-getstate: event handler
    if (r && data.enrollments.some((e) => e.id === r.enrollmentId)) showPlan(r.enrollmentId, { day: r.day, index: r.index });
  }, [request, loaded, data.enrollments]);

  // After a plan was started or removed, the view it came from is gone: hand focus to the page heading (AppPage's h1).
  useEffect(() => {
    if (view.kind !== 'home' || !focusHeading.current) return;
    focusHeading.current = false;
    rootRef.current?.querySelector<HTMLHeadingElement>('h1')?.focus({ preventScroll: true });
  }, [view]);

  const settingsMode: PlanSettingsMode | null = (() => {
    if (!settings) return null;
    if (settings.kind === 'start') {
      const plan = data.library.find((p) => p.key === settings.planKey);
      return plan ? { kind: 'start', plan } : null;
    }
    const detail = data.details.get(settings.id);
    return detail ? { kind: 'edit', detail } : null;
  })();

  const openSettings = (id: string) => setSettings({ kind: 'edit', id });
  const back = () => go(view.kind === 'editor' ? { kind: 'add' } : { kind: 'home' });

  const todayDate = service.today();
  const rolloverHour = service.rolloverHour();
  const agendaPlans = ordered
    .filter((e) => data.details.has(e.id))
    .map((e) => ({
      detail: data.details.get(e.id)!,
      completions: data.completions.get(e.id) ?? EMPTY_COMPLETIONS,
      progress: data.progress.get(e.id) ?? EMPTY_PROGRESS,
      displayName: displayName(e.planKey, e.planName),
    }));
  const removing = removeId ? data.enrollments.find((e) => e.id === removeId) : undefined;
  const rescheduling = rescheduleId ? data.details.get(rescheduleId) : undefined;
  const undoTarget = scheduleUndo ? data.enrollments.find((e) => e.id === scheduleUndo.enrollmentId) : undefined;
  const undo = undoTarget ? validScheduleUndo(scheduleUndo, undoTarget, todayDate) : null;

  const undoNotice = undo ? (
    <Notice
      tone="success"
      role="status"
      actions={<button type="button" className="kth-btn kth-btn--sm" onClick={() => {
        void run(async () => {
          await service.updateEnrollment(undo.enrollmentId, { startDate: undo.oldStartDate, catchUp: undo.oldCatchUp });
          useReadingPlanNavStore.getState().setScheduleUndo(null); // allow-getstate: event handler
        });
      }}>{rpTextWith(t, 'readingPlans.behind.undo', 'Undo')}</button>}
    >
      <span data-testid="moved-notice">
        {rpTextWith(t, 'readingPlans.behind.moved',
          `Dates moved. The plan used to start on ${labels.formatDate(undo.oldStartDate)}. You can also change the start date in Plan settings.`,
          { oldStart: labels.formatDate(undo.oldStartDate) })}
      </span>
    </Notice>
  ) : null;

  const agenda = () => {
    if (!storeLoaded || !loaded) return <div aria-busy="true" />;
    if (ordered.length === 0) {
      return (
        // No plan yet: one centred call to action (the page's only one), with what a plan gives.
        <div className="flex flex-col items-center text-center gap-md" data-testid="reading-plans-empty"
          style={{ paddingBlock: 'var(--kth-space-8, 2rem)', maxInlineSize: '28rem', marginInline: 'auto' }}>
          <h2 className="m-0 text-xl font-semibold">{t('readingPlans.empty.title')}</h2>
          <p className="m-0 kth-text-muted">{t('readingPlans.empty.body')}</p>
          <button type="button" className="kth-btn kth-btn--primary"
            style={{ fontSize: '1.1em', paddingBlock: 'var(--kth-space-3)', paddingInline: 'var(--kth-space-6, 1.5rem)' }}
            onClick={() => go({ kind: 'add' })}>
            + {t('readingPlans.nav.add')}
          </button>
        </div>
      );
    }
    return (
      <AgendaTab
        plans={agendaPlans}
        labels={labels}
        todayDate={todayDate}
        rolloverHour={rolloverHour}
        weekStart={weekStart}
        onToggleReading={(id, day, index, done) => { void run(() => service.setReadingDone(id, day, index, done)); }}
        onToggleDay={(id, day, done) => { void run(() => service.setDayDone(id, day, done)); }}
        onOpenReading={(id, r) => openPlanReading({ enrollmentId: id, ...r })}
        onViewPlan={(id) => showPlan(id)}
        onReschedule={setRescheduleId}
        onAdd={() => go({ kind: 'add' })}
        onOpenSettings={openSettings}
        onRemove={setRemoveId}
        listenable={listenable}
        onListen={(id) => {
          const v = todays.find((x) => x.enrollmentId === id);
          if (!v) return;
          setListenNote(null);
          void startListening(v, labels.formatReading).then(
            (r) => {
              if (r === 'started') audioStore.openPlayer(); // the player shows what is coming and the pauses
              else if (r === 'noTab') setListenNote(rpTextWith(t, 'readingPlans.listen.noTab', 'Open a Bible tab first, then listen.'));
              else if (r === 'pending') {
                setListenNote(rpTextWith(t, 'readingPlans.listen.answerFirst', 'Answer the question about your last listening first.'));
                if (audioStore.listSession) audioStore.stop(); // paused or playing: stopping brings the question up
              } else if (r === 'nothing') setListenNote(rpTextWith(t, 'readingPlans.listen.nothing', 'There is nothing left to listen to today.'));
            },
            (err: unknown) => setActionError(err instanceof Error ? err.message : String(err)),
          );
        }}
        onListenOnPhone={setPhoneId}
      />
    );
  };

  const content = () => {
    if (view.kind === 'add') {
      return (
        <AddPlanView
          library={data.library}
          labels={labels}
          onBack={back}
          onEdit={(key) => go({ kind: 'editor', planKey: key })}
          onStart={(key) => setSettings({ kind: 'start', planKey: key })}
          onError={setActionError}
        />
      );
    }
    if (view.kind === 'editor') {
      return (
        <PlanEditorView
          planKey={view.planKey}
          labels={labels}
          onClose={back}
          onSaved={(plan, isNew) => {
            go({ kind: 'add' });
            if (isNew) setSettings({ kind: 'start', planKey: plan.key });
          }}
          onDeleted={() => go({ kind: 'add' })}
          onError={setActionError}
        />
      );
    }
    if (view.kind === 'plan') {
      return (
        <ReadingPlanDetail
          enrollmentId={view.id}
          labels={labels}
          displayName={displayName}
          highlight={view.highlight}
          onBack={back}
          onOpenSettings={() => openSettings(view.id)}
          onError={setActionError}
        />
      );
    }
    return agenda();
  };

  return (
    <div ref={rootRef} className="h-full w-full" data-testid="reading-plans-pane"
      style={{ backgroundColor: 'var(--theme-bg-primary)', color: 'var(--theme-text-primary)' }}>
      <AppPage
        key={epoch}
        title={t('readingPlans.title')}
        actions={(
          <>
            {asApp && view.kind === 'home' ? (
              <button type="button" className="kth-btn" onClick={() => { void openReadingPlansBeside().catch((err: unknown) => setActionError(err instanceof Error ? err.message : String(err))); }}>
                {rpTextWith(t, 'readingPlans.home.openBeside', 'Open beside the Bible')}
              </button>
            ) : null}
            <button type="button" className="kth-btn" aria-haspopup="dialog" onClick={() => setShowSettings(true)}>
              {rpTextWith(t, 'readingPlans.tab.settings', 'Settings')}
            </button>
          </>
        )}
      >
        {error ? <Notice tone="error">{t('readingPlans.error', { message: error })}</Notice> : null}
        {listenNote ? <Notice tone="info" role="status">{listenNote}</Notice> : null}
        <ListenConfirmHost />
        {undoNotice}
        {content()}
      </AppPage>
      <Dialog
        open={showSettings}
        onClose={() => setShowSettings(false)}
        title={rpTextWith(t, 'readingPlans.settingsDialog.title', 'Reading plan settings')}
        size="md"
      >
        <SettingsGroupSection group="readingPlans" />
      </Dialog>
      {rescheduling ? (
        <RescheduleDialog
          open={rescheduleId !== null}
          onClose={() => setRescheduleId(null)}
          displayName={displayName(rescheduling.enrollment.planKey, rescheduling.enrollment.planName)}
          enrollment={rescheduling.enrollment}
          today={rescheduling.today}
          labels={labels}
          onStartCatchUp={() => { void run(() => service.startCatchUp(rescheduling.enrollment.id)); }}
          onStopCatchUp={() => { void run(() => service.stopCatchUp(rescheduling.enrollment.id)); }}
          loadPreview={() => service.reschedulePreview(rescheduling.enrollment.id)}
          onMoveDates={(preview: ReschedulePreview) => {
            const before = rescheduling.enrollment;
            void run(async () => {
              await service.shiftSchedule(before.id);
              useReadingPlanNavStore.getState().setScheduleUndo({ // allow-getstate: event handler
                enrollmentId: before.id,
                oldStartDate: before.startDate,
                oldCatchUp: before.catchUp ?? null,
                newStartDate: preview.newStartDate,
                pacing: before.pacing,
                readingDays: before.readingDays,
                movedOn: todayDate,
              });
            });
          }}
          onSwitchToFlexible={() => { void run(() => service.switchToFlexible(rescheduling.enrollment.id)); }}
        />
      ) : null}
      {phoneId && todays.find((v) => v.enrollmentId === phoneId) ? (
        <ListenQrDialog
          open
          onClose={() => setPhoneId(null)}
          view={todays.find((v) => v.enrollmentId === phoneId)!}
          translation={desktopReaderPort.activeTab()?.moduleAbbr ?? 'KJV'}
        />
      ) : null}
      <MessageBox
        open={removing !== undefined}
        tone="danger"
        title={t('readingPlans.settings.removeTitle')}
        message={removing ? t('readingPlans.action.removeConfirm', { name: displayName(removing.planKey, removing.planName) }) : ''}
        confirmLabel={t('readingPlans.action.confirmRemove')}
        cancelLabel={labels.todayCard.cancel}
        onConfirm={() => {
          const id = removeId;
          setRemoveId(null);
          if (id) void run(() => service.removeEnrollment(id));
        }}
        onCancel={() => setRemoveId(null)}
      />
      <PlanSettingsDialog
        mode={settingsMode}
        open={settingsMode !== null}
        onClose={() => setSettings(null)}
        labels={labels}
        displayName={displayName}
        onError={setActionError}
        onStarted={(enrollment) => {
          focusHeading.current = true;
          setSettings(null);
          go({ kind: 'home' });
          void enrollment;
        }}
        onRemoved={() => {
          setSettings(null);
          focusHeading.current = true;
          go({ kind: 'home' });
        }}
      />
    </div>
  );
};

/** The app form of the pane (the Reading plans app's view): the same pane plus the "Open beside the Bible" button. */
export const ReadingPlansApp: React.FC = () => <ReadingPlansPane asApp />;

export default ReadingPlansPane;
