/**
 * The words and formats the shared plan components take, built from the desktop catalog (`readingPlans.*`), so the
 * web says what the desktop says. Pure over a translator and a locale; the book names come from the Bible store.
 */
import { getBookName, ReadingPlans } from '@bible/core/browser';
import type {
  ReadingPlanLibraryLabels, ReadingPlanTodayCardLabels, ReadingPlanWeekStripLabels, ReadingPlanDayGridLabels,
  ReadingPlanListenConfirmLabels,
} from '@bible/ui';
import { moduleStore } from '../../stores/moduleStore';
import type { RpT } from './rpT';

const DAY_STATUSES: ReadingPlans.DayStatus[] = ['done', 'partial', 'missed', 'current', 'upcoming'];
const STOCK_ID = (key: string): string | null => {
  const base = key.split('@')[0];
  const id = base.startsWith(ReadingPlans.STOCK_PREFIX) ? base.slice(ReadingPlans.STOCK_PREFIX.length) : null;
  return id !== null && ReadingPlans.stockPlanIds().includes(id) ? id : null;
};

export interface PlanLabels {
  todayCard: ReadingPlanTodayCardLabels;
  library: ReadingPlanLibraryLabels;
  weekStrip: ReadingPlanWeekStripLabels;
  dayGrid: ReadingPlanDayGridLabels;
  listenConfirm: ReadingPlanListenConfirmLabels;
  weekdayNames: string[];
  formatReading: (r: ReadingPlans.Reading) => string;
  bookName: (book: number) => string;
  trackName: (id: string) => string;
  stockName: (p: { key: string; name: string; source: string }) => string;
  stockDescription: (p: { key: string; description?: string; source: string }) => string | undefined;
  /** An enrollment's display name from its stored English name (stock plans are translated unless renamed). */
  planName: (planKey: string, fallback: string) => string;
  formatDate: (iso: string) => string;
}

export function bookNameOf(book: number): string {
  return moduleStore.getBookName(book) || getBookName(book);
}

export function buildLabels(t: RpT, locale: string): PlanLabels {
  const tracks = new Set(['family1', 'family2', 'secret1', 'secret2', 'ot', 'nt', 'psalms', 'proverbs']);
  const fmt = (iso: string) => {
    const ms = ReadingPlans.parseIsoDate(iso);
    if (ms === null) return iso;
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(ms));
    } catch {
      return iso;
    }
  };
  const weekdayNames = Array.from({ length: 7 }, (_, i) => {
    try {
      return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(2023, 0, 1 + i)); // 2023-01-01: a Sunday
    } catch {
      return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i];
    }
  });
  const status = Object.fromEntries(DAY_STATUSES.map((s) => [s, t(`readingPlans.grid.status.${s}`)])) as Record<ReadingPlans.DayStatus, string>;
  const stockName = (p: { key: string; name: string; source: string }) => {
    const id = p.source === 'stock' ? STOCK_ID(p.key) : null;
    return id ? t(`readingPlans.stock.${id}.name`) : p.name;
  };
  return {
    todayCard: {
      dayOf: (day, count) => t('readingPlans.card.dayOf', { day, count }),
      percent: (percent) => t('readingPlans.card.percent', { percent }),
      minutes: (n) => t('readingPlans.card.minutes', { n }),
      open: t('readingPlans.card.open'),
      markDayRead: t('readingPlans.card.markDayRead'),
      markDayUnread: t('readingPlans.card.markDayUnread'),
      markDayConfirmText: t('readingPlans.card.markDayConfirm'),
      completed: t('readingPlans.card.completed'),
      notStarted: t('readingPlans.card.notStarted'),
      restDay: t('readingPlans.card.restDay'),
      behind: (n) => t('readingPlans.card.behind', { n }),
      catchUp: (extra, days) => t('readingPlans.card.catchUp', { extra, days }),
      missed: (days) => t('readingPlans.card.missed', { days: days.join(', ') }),
      missedMore: (n) => t('readingPlans.card.missedMore', { n }),
      reschedule: t('readingPlans.card.reschedule'),
      switchToFlexible: t('readingPlans.card.switchToFlexible'),
      switchConfirmText: t('readingPlans.card.switchConfirmText'),
      confirm: t('readingPlans.card.confirm'),
      cancel: t('readingPlans.card.cancel'),
      openReading: (reading) => t('readingPlans.card.openReading', { reading }),
      readings: t('readingPlans.card.readings'),
      listen: t('readingPlans.listen.button'),
      listenOnPhone: t('readingPlans.listen.phone.button'),
    },
    library: {
      empty: t('readingPlans.library.empty'),
      summary: (days, minutes) => t('readingPlans.library.summary', { days, minutes }),
      tracks: (n) => t('readingPlans.library.tracks', { n }),
      start: t('readingPlans.library.start'),
      preview: t('readingPlans.library.preview'),
      delete: t('readingPlans.library.delete'),
      edit: t('readingPlans.library.edit'),
      startNamed: (name) => t('readingPlans.library.startNamed', { name }),
      previewNamed: (name) => t('readingPlans.library.previewNamed', { name }),
      deleteNamed: (name) => t('readingPlans.library.deleteNamed', { name }),
      editNamed: (name) => t('readingPlans.library.editNamed', { name }),
      list: t('readingPlans.library.list'),
    },
    weekStrip: {
      strip: t('readingPlans.home.week.strip'),
      read: t('readingPlans.home.week.read'),
      unread: t('readingPlans.home.week.unread'),
      rest: t('readingPlans.home.week.rest'),
      future: t('readingPlans.home.week.future'),
      today: t('readingPlans.home.week.today'),
    },
    dayGrid: {
      dayStatus: (day, s) => t('readingPlans.grid.dayStatus', { day, status: status[s] }),
      status,
      grid: t('readingPlans.grid.grid'),
      legend: t('readingPlans.grid.legend'),
    },
    listenConfirm: {
      title: t('readingPlans.listen.confirm.title'),
      intro: t('readingPlans.listen.confirm.intro'),
      heard: t('readingPlans.listen.confirm.heard'),
      notHeard: t('readingPlans.listen.confirm.notHeard'),
      mark: t('readingPlans.listen.confirm.mark'),
      notNow: t('readingPlans.listen.confirm.notNow'),
      readings: t('readingPlans.card.readings'),
      day: (day) => t('readingPlans.home.day', { day }),
    },
    weekdayNames,
    formatReading: (r) => ReadingPlans.formatReading(r, bookNameOf),
    bookName: bookNameOf,
    trackName: (id) => (tracks.has(id) ? t(`readingPlans.track.${id}`) : id),
    stockName,
    stockDescription: (p) => {
      const id = p.source === 'stock' ? STOCK_ID(p.key) : null;
      return id ? t(`readingPlans.stock.${id}.description`) : p.description;
    },
    planName: (planKey, fallback) => {
      const id = STOCK_ID(planKey);
      if (!id || fallback !== ReadingPlans.stockPlanName(id)) return fallback; // renamed or not a stock plan
      return t(`readingPlans.stock.${id}.name`);
    },
    formatDate: fmt,
  };
}
