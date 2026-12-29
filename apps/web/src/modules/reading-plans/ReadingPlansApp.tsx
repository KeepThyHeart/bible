/**
 * The Reading plans page (`#/@reading-plans`, lazy chunk), phone first: one column. Today (one card per active plan:
 * tick, Open, Listen, catch up / reschedule), Add (stock plans), and a plan's detail. Works signed out: the data is
 * in the local user database and syncs only when an account is signed in. Words come from the desktop catalog.
 */
import './reading-plans.scss';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { ReadingPlans } from '@bible/core/browser';
import { AppPage, MessageBox, Notice, ReadingPlanLibrary, ReadingPlanListenConfirm, ReadingPlanTodayCard } from '@bible/ui';
import { bibleStore } from '../../stores/bibleStore';
import { backToStudy } from '../../host/appHost';
import { useStore } from '../../hooks/useStore';
import { audioStore } from '../audio/audioStore';
import { loadRpTranslator } from './rpT';
import type { RpT } from './rpT';
import { buildLabels } from './labels';
import { getWebPlans } from './webPlanService';
import { usePlanData } from './usePlanData';
import { confirmListen, listenController, prepareConfirmation } from './listen';
import type { ConfirmModel } from './listen';
import { PlanDetailView } from './PlanDetailView';
import { RescheduleSheet } from './RescheduleSheet';
import { StartSheet } from './StartSheet';

type View = { kind: 'home' } | { kind: 'add' } | { kind: 'plan'; id: string };
const STATUS_ORDER: Record<ReadingPlans.Enrollment['status'], number> = { active: 0, paused: 1, completed: 2 };

/** Open a reading in the Bible tab and go back to Study. */
export async function openReadingInBible(reading: ReadingPlans.Reading): Promise<void> {
  const { book, chapter, verse } = ReadingPlans.splitVid(reading.start);
  await bibleStore.navigateTo(book, chapter, verse > 1 ? verse : undefined);
  await backToStudy();
}

export function ReadingPlansApp() {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || 'en';
  const [t, setT] = useState<RpT | null>(null);
  const [service, setService] = useState<ReadingPlans.ReadingPlanService | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadRpTranslator(locale).then((tr) => { if (!cancelled) setT(() => tr); });
    return () => { cancelled = true; };
  }, [locale]);
  useEffect(() => {
    let cancelled = false;
    getWebPlans().then((p) => { if (!cancelled) setService(p.service); }, (e: unknown) => { if (!cancelled) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, []);

  if (!t) return <section class="rp-app" data-app="reading-plans" aria-busy="true" />;
  return <PlansScreen t={t} locale={locale} service={service} initialError={failed} />;
}

export interface PlansScreenProps { t: RpT; locale: string; service: ReadingPlans.ReadingPlanService | null; initialError?: string | null }

export function PlansScreen({ t, locale, service, initialError = null }: PlansScreenProps) {
  const labels = useMemo(() => buildLabels(t, locale), [t, locale]);
  const { data, loaded, error: dataError } = usePlanData(service);
  const audioOn = useStore(audioStore, () => audioStore.enabled);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [startKey, setStartKey] = useState<string | null>(null);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmModel | null>(null);
  const [confirmFailed, setConfirmFailed] = useState(false);

  const error = actionError ?? dataError ?? initialError;
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    try { setActionError(null); await fn(); } catch (e) { setActionError(e instanceof Error ? e.message : String(e)); }
  }, []);

  // The question after listening: on open, when the page comes back to the front, and when the list ends.
  const check = useCallback(() => {
    if (!service) return;
    void prepareConfirmation(service).then((m) => setConfirm(m));
  }, [service]);
  useEffect(() => {
    check();
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    let ended = audioStore.listSession?.ended ?? false;
    const off = audioStore.subscribe(() => {
      const now = audioStore.listSession?.ended ?? false;
      if (now && !ended) setTimeout(check, 0); // after the controller has saved the record
      ended = now;
    });
    return () => { document.removeEventListener('visibilitychange', onVisible); off(); };
  }, [check]);

  const ordered = useMemo(() => [...data.enrollments].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]), [data.enrollments]);
  const stock = useMemo(() => data.library.filter((p) => p.source === 'stock'), [data.library]);

  const listen = async (view: ReadingPlans.TodayView) => {
    setNotice(null);
    const tabId = bibleStore.activeTabId;
    if (!tabId) { setNotice(t('readingPlans.listen.noTab')); return; }
    const started = await listenController().start({ tabId, view, formatReading: labels.formatReading });
    if (started === 'pending') {
      setNotice(t('readingPlans.listen.answerFirst'));
      if (audioStore.listSession) audioStore.stop(); // paused or playing: stopping brings the question up
      return;
    }
    if (started === 'nothing') { setNotice(t('readingPlans.listen.nothing')); return; }
    audioStore.openPlayer();
    await backToStudy();
  };

  const answer = async (readings: number[]) => {
    if (!service || !confirm) return;
    try {
      await confirmListen(service, confirm, readings);
      setConfirmFailed(false);
      setConfirm(null);
    } catch {
      setConfirmFailed(true); // the record stays, so the question can be answered again
    }
  };
  const notNow = async () => {
    const { pendingStore } = await import('./listen');
    pendingStore().clear();
    setConfirmFailed(false);
    setConfirm(null);
  };

  const card = (e: ReadingPlans.Enrollment) => {
    const detail = data.details.get(e.id);
    if (!detail || !service) return null;
    const name = labels.planName(e.planKey, e.planName);
    const todayView = { ...detail.today, planName: name };
    const suggestion = detail.today.pastEnd ? null : ReadingPlans.catchUpSuggestion(detail.today.behindBy);
    return (
      <ReadingPlanTodayCard
        key={e.id}
        view={todayView}
        formatReading={labels.formatReading}
        trackName={labels.trackName}
        percent={Math.floor(detail.stats.percent)}
        catchUp={suggestion ? { extraPerDay: Math.min(2, suggestion.extraPerDay), days: Math.ceil(detail.today.behindBy / Math.min(2, suggestion.extraPerDay)) } : null}
        onToggleReading={(index, done) => { if (detail.today.day !== null) void run(() => service.setReadingDone(e.id, detail.today.day as number, index, done)); }}
        onToggleDay={(done) => { if (detail.today.day !== null) void run(() => service.setDayDone(e.id, detail.today.day as number, done)); }}
        onOpenReading={(r) => { void openReadingInBible(r); }}
        onOpenPlan={() => setView({ kind: 'plan', id: e.id })}
        onShift={() => setRescheduleId(e.id)}
        onSwitchToFlexible={() => { void run(() => service.switchToFlexible(e.id)); }}
        onListen={audioOn ? () => { void run(() => listen(todayView)); } : undefined}
        labels={labels.todayCard}
      />
    );
  };

  const home = () => {
    if (!loaded || !service) return <div aria-busy="true" />;
    if (ordered.length === 0) {
      return (
        <div class="rp-empty" data-testid="reading-plans-empty">
          <h2>{t('readingPlans.empty.title')}</h2>
          <p>{t('readingPlans.empty.body')}</p>
          <button type="button" class="kth-btn kth-btn--primary" onClick={() => setView({ kind: 'add' })}>+ {t('readingPlans.nav.add')}</button>
        </div>
      );
    }
    return (
      <div class="rp-list">
        {ordered.map((e) => (e.status === 'active' ? card(e) : (
          <section key={e.id} class="rp-other" aria-label={labels.planName(e.planKey, e.planName)}>
            <button type="button" class="kth-btn kth-btn--ghost" onClick={() => setView({ kind: 'plan', id: e.id })}>{labels.planName(e.planKey, e.planName)}</button>
            <span class="rp-other__status">{t(`readingPlans.status.${e.status}`)}</span>
            {e.status === 'paused' ? <button type="button" class="kth-btn kth-btn--sm" onClick={() => { void run(() => service.resume(e.id)); }}>{t('readingPlans.action.resume')}</button> : null}
          </section>
        )))}
        <button type="button" class="kth-btn" onClick={() => setView({ kind: 'add' })}>+ {t('readingPlans.nav.add')}</button>
      </div>
    );
  };

  const content = () => {
    if (view.kind === 'add') {
      return (
        <section class="rp-add" aria-label={t('readingPlans.add.title')}>
          <button type="button" class="kth-btn kth-btn--ghost rp-back" onClick={() => setView({ kind: 'home' })}>{t('readingPlans.nav.back')}</button>
          <h2>{t('readingPlans.add.stockPlans')}</h2>
          <ReadingPlanLibrary plans={stock} nameOf={labels.stockName} descriptionOf={labels.stockDescription} onStart={setStartKey} labels={labels.library} />
        </section>
      );
    }
    const detail = view.kind === 'plan' ? data.details.get(view.id) : undefined;
    if (view.kind === 'plan' && detail && service) {
      return (
        <PlanDetailView
          detail={detail}
          progress={data.progress.get(view.id) ?? new Map()}
          t={t}
          labels={labels}
          onBack={() => setView({ kind: 'home' })}
          onToggleReading={(day, index, done) => { void run(() => service.setReadingDone(view.id, day, index, done)); }}
          onOpenReading={(r) => { void openReadingInBible(r); }}
          onPause={() => { void run(() => service.pause(view.id)); }}
          onResume={() => { void run(() => service.resume(view.id)); }}
          onRemove={() => setRemoveId(view.id)}
        />
      );
    }
    return home();
  };

  const rescheduling = rescheduleId ? data.details.get(rescheduleId) : undefined;
  const removing = removeId ? data.enrollments.find((e) => e.id === removeId) : undefined;
  const starting = startKey ? stock.find((p) => p.key === startKey) ?? null : null;

  return (
    <section class="rp-app" data-app="reading-plans" aria-label={t('readingPlans.title')}>
      <AppPage title={t('readingPlans.title')}>
        {error ? <Notice tone="error">{t('readingPlans.error', { message: error })}</Notice> : null}
        {notice ? <Notice tone="info" role="status">{notice}</Notice> : null}
        {confirm ? (
          <div class="rp-confirm" data-testid="rp-listen-confirm">
            {confirmFailed ? <Notice tone="error">{t('readingPlans.listen.confirm.failed')}</Notice> : null}
            <ReadingPlanListenConfirm
              key={`${confirm.enrollmentId}:${confirm.day}`}
              planName={labels.planName(data.enrollments.find((e) => e.id === confirm.enrollmentId)?.planKey ?? '', confirm.planName)}
              day={confirm.day}
              items={confirm.items}
              labels={labels.listenConfirm}
              onConfirm={(r) => { void answer(r); }}
              onNotNow={() => { void notNow(); }}
            />
          </div>
        ) : null}
        {content()}
      </AppPage>
      <StartSheet
        plan={starting}
        t={t}
        labels={labels}
        onClose={() => setStartKey(null)}
        onStart={(key, pacing) => {
          setStartKey(null);
          if (service) void run(async () => { await service.startPlan(key, { pacing }); setView({ kind: 'home' }); });
        }}
      />
      {rescheduling && service ? (
        <RescheduleSheet
          open
          onClose={() => setRescheduleId(null)}
          t={t}
          labels={labels}
          displayName={labels.planName(rescheduling.enrollment.planKey, rescheduling.enrollment.planName)}
          enrollment={rescheduling.enrollment}
          today={rescheduling.today}
          onStartCatchUp={() => { void run(() => service.startCatchUp(rescheduling.enrollment.id)); }}
          onStopCatchUp={() => { void run(() => service.stopCatchUp(rescheduling.enrollment.id)); }}
          loadPreview={() => service.reschedulePreview(rescheduling.enrollment.id)}
          onMoveDates={() => { void run(() => service.shiftSchedule(rescheduling.enrollment.id)); }}
          onSwitchToFlexible={() => { void run(() => service.switchToFlexible(rescheduling.enrollment.id)); }}
        />
      ) : null}
      <MessageBox
        open={removing !== undefined}
        tone="danger"
        title={t('readingPlans.settings.removeTitle')}
        message={removing ? t('readingPlans.action.removeConfirm', { name: labels.planName(removing.planKey, removing.planName) }) : ''}
        confirmLabel={t('readingPlans.action.confirmRemove')}
        cancelLabel={labels.todayCard.cancel}
        onConfirm={() => {
          const id = removeId;
          setRemoveId(null);
          if (id && service) void run(async () => { await service.removeEnrollment(id); setView({ kind: 'home' }); });
        }}
        onCancel={() => setRemoveId(null)}
      />
    </section>
  );
}
