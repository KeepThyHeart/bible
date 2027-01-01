/**
 * The page a scan or a return visit opens: the day to go on with, its readings, and one large button at the
 * bottom within reach of the thumb. Everything else is a step away.
 */
import { useEffect, useState } from 'preact/hooks';
import { useStore } from '../../../hooks/useStore';
import { bibleStore } from '../../../stores/bibleStore';
import { isOffline, offlineAudio } from '../../audio/lib/offlineAudio';
import { canListen, listenToDay, openReading } from '../listening';
import { planStore, todayIso } from '../planStore';
import { firstUndone, isDayDone, isReadingDone, isTentative, listenedThrough, markReading, missedDays, nextDay } from '../savedPlan';
import type { PlanContent, SavedPlan } from '../savedPlan';
import { goTo } from '../planRoute';
import { usePlanText } from '../usePlanText';

export function PlanToday({ plan, content, onRemove }: { plan: SavedPlan; content: PlanContent; onRemove(): void }) {
  const text = usePlanText();
  const { t } = text;
  const today = todayIso();
  const next = nextDay(plan, content);
  // Checking the last box of a day must not whisk the day away under the finger: it stays until the reader moves on.
  const [shown, setShown] = useState(next);
  useEffect(() => { setShown(next); }, [plan.key, plan.startDay]);
  const day = shown !== null && shown <= content.dayCount ? shown : next;
  const readings = day === null ? null : content.day(day);
  const missed = missedDays(plan, content, today);
  const through = listenedThrough(plan, content);
  const last = plan.tentative;
  const lastReading = last && content.day(last.day)?.[last.reading];
  const moduleAbbr = useStore(bibleStore, () => bibleStore.getActiveTab()?.moduleAbbr);
  const announce = useStore(planStore, () => planStore.announce);
  const listen = canListen();
  const dayDone = day !== null && isDayDone(plan, content, day);
  const from = day === null ? 0 : firstUndone(plan, content, day);
  const partly = !dayDone && day !== null && (plan.done[day]?.length ?? 0) > 0;
  const unsaved = listen && isOffline() && !!readings?.some((r) => !offlineAudio.has(moduleAbbr, Math.floor(r.start / 1_000_000)));

  return (
    <>
      <div class="rp-today">
        <h2 class="rp-today__day" data-testid="rp-day">
          {day === null ? t('finished') : t('dayOf', { day, count: content.dayCount })}
        </h2>
        {missed.length > 0 && (
          <div class="rp-behind">
            <span class="rp-behind__text">{t('behind', { n: missed.length })}</span>
            <button type="button" class="kth-btn rp-tap" onClick={() => goTo(`${plan.key}/catch-up`)} data-testid="rp-catch-up">{t('catchUp')}</button>
          </div>
        )}
        {last && lastReading && (
          <div class="rp-last" data-testid="rp-last">
            <span class="rp-last__text">{t('lastListened', { day: last.day, reading: text.reading(lastReading) })}</span>
            <span class="rp-row">
              {listen && <button type="button" class="kth-btn rp-tap" onClick={() => void listenToDay(plan.key, last.day, last.reading)}>{t('again')}</button>}
              <button type="button" class="kth-btn rp-tap" onClick={() => { planStore.update(plan.key, (p) => markReading(p, last, false, today)); setShown(last.day); }}>{t('undo')}</button>
            </span>
          </div>
        )}
        {readings && day !== null && (
          <ul class="rp-readings" aria-label={t('readings')}>
            {readings.map((r, reading) => {
              const ref = { day, reading };
              const done = isReadingDone(plan, ref);
              const tentative = isTentative(plan, ref);
              const name = text.reading(r, content);
              return (
                <li key={reading} class="rp-reading">
                  <label class="rp-reading__check">
                    <input type="checkbox" checked={done} class={tentative ? 'rp-tentative' : undefined} data-testid="rp-check"
                      // A tentative check is tapped to settle it; Undo takes it back.
                      onChange={() => planStore.update(plan.key, (p) => markReading(p, ref, tentative || !done, today))} />
                    <span class="rp-reading__name">{name}</span>
                    {tentative && <span class="rp-reading__hint">{t('tentative')}</span>}
                  </label>
                  <button type="button" class="kth-btn kth-btn--ghost rp-tap" aria-label={t('openNamed', { reading: name })} onClick={() => void openReading(plan.key, day, reading)}>{t('open')}</button>
                </li>
              );
            })}
          </ul>
        )}
        {day !== null && !readings && <p class="rp-note" role="status">{t('needScan', { day })}</p>}
        {dayDone && next !== null && (
          <button type="button" class="kth-btn rp-tap" onClick={() => setShown(next)}>{t('goOn', { day: next })}</button>
        )}
        {listen && readings && (
          <label class="rp-option">
            <input type="checkbox" checked={announce} onChange={() => planStore.setAnnounce(!announce)} data-testid="rp-announce" />
            <span>{t('announce')}</span>
          </label>
        )}
        {unsaved && <p class="rp-note">{t('offline')}</p>}
        <div class="rp-row rp-more">
          <button type="button" class="kth-btn rp-tap" onClick={() => goTo(`${plan.key}/days`)} data-testid="rp-change-day">{t('changeDay')}</button>
          <button type="button" class="kth-btn kth-btn--ghost rp-tap" onClick={onRemove}>{t('remove')}</button>
        </div>
        {through !== null && <p class="rp-note" data-testid="rp-through">{t(last?.day === through ? 'throughTentative' : 'through', { day: through })}</p>}
        <p class="rp-note">{t('onlyHere')}</p>
      </div>
      {listen && readings && day !== null && (
        <div class="rp-bar">
          <button type="button" class="kth-btn kth-btn--primary rp-big" onClick={() => void listenToDay(plan.key, day, from)} data-testid="rp-listen">
            <i class="fa-solid fa-play" aria-hidden="true" />
            <span>{t(dayDone ? 'listenAgain' : partly ? 'continueDay' : 'listenDay', { day })}</span>
            <span class="rp-big__meta">{t('minutes', { n: text.minutes(readings.slice(from)) })}</span>
          </button>
        </div>
      )}
    </>
  );
}
