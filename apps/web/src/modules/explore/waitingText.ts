import { Explore } from '@bible/core/browser';

/** The translate function of react-i18next, as far as these helpers need it. */
export type WaitingT = (key: string, options?: Record<string, unknown>) => string;

/** What the sentences need besides the Waiting value: names of sections and the language, and (for tests) the time. */
export interface WaitingCtx {
  /** The title of a section of the badge. */
  sectionName(key: string): string;
  /** UI language (day names). */
  lang: string;
  /** Now, in ms. Default Date.now(). */
  nowMs?: number;
}

/** A context built from the controller for one badge. `lang` is the UI language (i18n.language). */
export function waitingCtx(
  ctl: Explore.ExploreController,
  badgeKey: string,
  lang: string,
  bookName: (book: number) => string,
  nowMs?: number,
): WaitingCtx {
  return {
    lang,
    ...(nowMs !== undefined ? { nowMs } : {}),
    sectionName(key) {
      const b = ctl.badge(badgeKey);
      const s = b?.def.sections.find((x) => x.key === key);
      return b && s ? Explore.sectionTitle(b, s, bookName) : key;
    },
  };
}

const DAY_MS = 86_400_000;
const localDay = (ms: number) => { const d = new Date(ms); return Math.floor((ms - d.getTimezoneOffset() * 60_000) / DAY_MS); };

/**
 * A day in words: "tomorrow" for the next calendar day, "today" when it is now or already past, "on Friday"
 * within the next week, else "on Jan 5". Never a clock or a countdown.
 */
export function whenText(t: WaitingT, day: Explore.DayRef, ctx: Pick<WaitingCtx, 'lang' | 'nowMs'>): string {
  const now = ctx.nowMs ?? Date.now();
  const diff = localDay(day.atMs) - localDay(now);
  if (diff <= 0) return t('explore.waiting.dayToday');
  if (diff === 1) return t('explore.waiting.dayTomorrow');
  let name: string;
  try {
    name = new Intl.DateTimeFormat(ctx.lang, diff < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' }).format(new Date(day.atMs));
  } catch {
    name = new Date(day.atMs).toDateString();
  }
  return t('explore.waiting.dayOn', { day: name });
}

function listOf(items: string[], lang: string): string {
  try {
    return new (Intl as unknown as { ListFormat: new (l: string, o: object) => { format(i: string[]): string } }).ListFormat(lang, { style: 'long', type: 'conjunction' }).format(items);
  } catch { return items.join(', '); }
}

/**
 * The plain sentence for a Waiting value (design section 7). State what is open first, name the day, never a
 * countdown clock, never "late" or "too fast".
 */
export function waitingText(t: WaitingT, waiting: Explore.Waiting, ctl: WaitingCtx): string {
  switch (waiting.kind) {
    case 'thirdSection':
      return t('explore.waiting.thirdSection', { when: whenText(t, waiting.opens, ctl) });
    case 'reviewNotDue':
      return t('explore.waiting.reviewNotDue', { when: whenText(t, waiting.opens, ctl), section: ctl.sectionName(waiting.section), n: waiting.n });
    case 'reviewReady':
      return t('explore.waiting.reviewReady', { section: ctl.sectionName(waiting.section), n: waiting.n, minutes: waiting.minutes });
    case 'stageNext':
      return t('explore.waiting.stageNext', { passed: waiting.passed, stage: waiting.stage, when: whenText(t, waiting.opens, ctl) });
    case 'stageNotPassed': {
      const names = listOf(waiting.weak.map((k) => ctl.sectionName(k)), ctl.lang);
      return waiting.opens
        ? t('explore.waiting.stageNotPassed', { count: waiting.weak.length, names, when: whenText(t, waiting.opens, ctl) })
        : t('explore.waiting.stageNotPassedOpen', { count: waiting.weak.length, names });
    }
    case 'stageLocked':
      return t(`explore.waiting.stageLocked.${waiting.reason}`, { stage: waiting.stage, level: waiting.level });
  }
}
