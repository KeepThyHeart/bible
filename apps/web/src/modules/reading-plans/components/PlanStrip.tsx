/**
 * In the reader: listening is being started, could not start, or a day has just been listened to, with the next
 * day one tap away and Undo beside it. On the phone it sits with the player above the bottom bar; on a wide
 * window it is a strip under the toolbar.
 */
import { useIsMobile } from '../../../host/useIsMobile';
import { useStore } from '../../../hooks/useStore';
import { openApp } from '../../../host/appHost';
import { audioStore } from '../../audio/audioStore';
import { listenSession, listenToDay } from '../listening';
import { READING_PLANS_APP_ID } from '../manifest';
import { planStore, todayIso } from '../planStore';
import { contentOf, firstUndone, markReading, nextDay } from '../savedPlan';
import { usePlanText } from '../usePlanText';

export function PlanStrip() {
  const text = usePlanText();
  const { t } = text;
  const status = useStore(listenSession, () => listenSession.status);
  const plan = useStore(planStore, () => (status.kind === 'idle' ? undefined : planStore.get(status.key)));
  const audio = useStore(audioStore, () => audioStore.status);
  const content = plan && contentOf(plan);
  if (status.kind === 'idle' || !plan || !content) return null;
  if ((status.kind === 'dayFinished' || status.kind === 'missing') && audio !== 'idle') return null;
  const { key, day } = status;
  const next = nextDay(plan, content);
  const last = plan.tentative?.day === day ? plan.tentative : null;
  const listen = (d: number) => <button type="button" class="kth-btn kth-btn--primary rp-tap" onClick={() => void listenToDay(key, d, firstUndone(plan, content, d))} data-testid="rp-strip-listen">
    <i class="fa-solid fa-play" aria-hidden="true" /> {t('day', { day: d })}
  </button>;
  const message = status.kind === 'starting' ? t('starting', { day })
    : status.kind === 'noAudio' ? t('noAudio', { translation: status.translation })
      : status.kind === 'missing' ? t('missingAudio', { translation: status.translation, readings: text.readings(status.readings.flatMap((i) => content.day(day)?.[i] ?? [])) })
      : status.kind === 'failed' ? t('failed')
        : next === null ? t('finished') : t('dayListened', { day });
  return (
    <div class="rp-strip" role="status" data-testid="rp-strip">
      <button type="button" class="rp-strip__text" onClick={() => { void openApp(READING_PLANS_APP_ID, key); }}>{message}</button>
      {status.kind === 'dayFinished' && last && (
        <button type="button" class="kth-btn rp-tap" onClick={() => { planStore.update(key, (p) => markReading(p, last, false, todayIso())); listenSession.set({ kind: 'idle' }); }}>{t('undo')}</button>
      )}
      {(status.kind === 'noAudio' || status.kind === 'missing' || status.kind === 'failed') && listen(day)}
      {status.kind === 'dayFinished' && next !== null && content.day(next) && listen(next)}
      {status.kind !== 'starting' && (
        <button type="button" class="kth-btn kth-btn--ghost rp-tap" aria-label={t('close')} title={t('close')} onClick={() => listenSession.set({ kind: 'idle' })}>
          <i class="fa-solid fa-xmark" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function PhonePlanStrip() { return <PlanStrip />; }
export function DesktopPlanStrip() { return useIsMobile() ? null : <PlanStrip />; }
