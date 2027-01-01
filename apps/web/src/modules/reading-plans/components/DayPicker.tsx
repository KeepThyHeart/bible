/**
 * Choosing a day: a box that takes a day number or a passage ("1 Samuel 9"), and the list of days, which opens at
 * the current one. With `plan`, days listened to are marked.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { ReadingPlans, referenceEngineFor } from '@bible/core/browser';
import { findDayOfVerse, isDayDone } from '../savedPlan';
import type { PlanContent, SavedPlan } from '../savedPlan';
import { usePlanText } from '../usePlanText';

/** The day a typed number or passage names, or null. */
export function dayForText(content: PlanContent, text: string, locale: string): number | null {
  const typed = text.trim();
  if (/^\p{Nd}+$/u.test(typed)) {
    const n = Number(typed);
    return n >= 1 && n <= content.dayCount ? n : null;
  }
  let engine;
  try { engine = referenceEngineFor(locale); } catch { engine = referenceEngineFor('en'); }
  const r = engine.parseList(typed, { maxItems: 1 });
  const at = r.ok ? r.items[0]?.range : undefined;
  return at ? findDayOfVerse(content, ReadingPlans.vid(at.book, at.chapter, at.verse ?? 1)) : null;
}

export function DayPicker({ content, current, plan, onPick }: { content: PlanContent; current: number; plan?: SavedPlan; onPick(day: number): void }) {
  const text = usePlanText();
  const { t } = text;
  const { i18n } = useTranslation();
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<number | 'none' | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const shown = typeof found === 'number' ? found : current;

  // The list scrolls in its own box, so the search above it stays put.
  useEffect(() => {
    const box = listRef.current;
    const row = box?.querySelector<HTMLElement>(`[data-day="${shown}"]`);
    if (box && row) box.scrollTop = Math.max(0, row.offsetTop - box.offsetTop - box.clientHeight / 3);
  }, [shown, content]);

  const search = (e: Event): void => {
    e.preventDefault();
    setFound(typed.trim() ? dayForText(content, typed, i18n?.language ?? 'en') ?? 'none' : null);
  };

  const days = Array.from({ length: content.dayCount }, (_, i) => i + 1).filter((n) => content.day(n));
  return (
    <div class="rp-picker">
      <form class="rp-find" onSubmit={search} role="search">
        <label class="rp-find__label" for="rp-find">{t('find')}</label>
        <input id="rp-find" class="kth-input rp-find__box" type="text" enterkeyhint="search" autocomplete="off" value={typed} placeholder={t('findPlaceholder')}
          onInput={(e) => { setTyped((e.target as HTMLInputElement).value); setFound(null); }} />
        <button type="submit" class="kth-btn rp-tap">{t('findGo')}</button>
      </form>
      <p class="rp-note" role="status">{found === 'none' ? t('findNone') : typeof found === 'number' ? t('findFound', { day: found }) : ''}</p>
      <ol class="rp-days" ref={listRef}>
        {days.map((n) => (
          <li key={n} data-day={n}>
            <button type="button" class={`rp-day${n === shown ? ' rp-day--shown' : ''}`} aria-current={n === current ? 'step' : undefined} onClick={() => onPick(n)}>
              <span class="rp-day__n">{t('day', { day: n })}</span>
              <span class="rp-day__text">{text.day(content, n)}</span>
              {plan && isDayDone(plan, content, n) && <i class="fa-solid fa-check rp-day__done" role="img" aria-label={t('listened')} />}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
