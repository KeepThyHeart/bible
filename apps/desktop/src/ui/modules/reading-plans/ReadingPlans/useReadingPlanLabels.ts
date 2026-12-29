/**
 * Localization helpers for the Reading plans pane and the Bible-pane bar (task 0073): the labels
 * the shared `@bible/ui` reading-plan components take, localized book and stock-plan names,
 * weekday names and date formatting. Everything comes from the `readingPlans.*` catalog keys.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getBookName, ReadingPlans } from '@bible/core/browser';
import type {
  ReadingPlanDayGridLabels, ReadingPlanLibraryLabels, ReadingPlanMonthCalendarLabels, ReadingPlanTodayCardLabels,
  ReadingPlanWeekStripLabels,
} from '@bible/ui';
import { rpTextWith } from '../rpText';
import { useI18n } from '../../../contexts/useI18n';
import { bibleAPI } from '../../../services/electronAPI';
import { loadBookNamesCache, getBookNameFromCache } from '../../../utils/verseReference';

/** Track ids the catalog translates (`readingPlans.track.<id>`); others keep the plan's own name. */
const TRANSLATED_TRACKS = new Set(['family1', 'family2', 'secret1', 'secret2', 'ot', 'nt', 'psalms', 'proverbs']);

const DAY_STATUSES: ReadingPlans.DayStatus[] = ['done', 'partial', 'missed', 'current', 'upcoming'];

export interface ScheduleLabels {
  schedule: string;
  flexible: string;
  flexibleHint: string;
  fixed: string;
  fixedHint: string;
  startDate: string;
}

export interface ReadingPlanLabelSet {
  todayCard: ReadingPlanTodayCardLabels;
  dayGrid: ReadingPlanDayGridLabels;
  library: ReadingPlanLibraryLabels;
  weekStrip: ReadingPlanWeekStripLabels;
  monthCalendar: ReadingPlanMonthCalendarLabels;
  schedule: ScheduleLabels;
  weekdayGroup: string;
  weekdayNames: string[];
  /** Localized "Genesis 1-3". */
  formatReading: (r: ReadingPlans.Reading) => string;
  bookName: (book: number) => string;
  trackName: (id: string, fallback?: string) => string;
  stockName: (p: { key: string; name: string; source: string }) => string;
  stockDescription: (p: { key: string; description?: string; source: string }) => string | undefined;
  /** A plan's display name from its stored English name (stock plans are translated). */
  localizePlanName: (planKey: string, fallback: string) => string;
  /** An ISO date in the active locale. */
  formatDate: (iso: string) => string;
  /** "Monday, Oct 5" for an ISO date: the heading of a day's readings. */
  formatDayHeading: (iso: string) => string;
  /** "October 2026" for `YYYY-MM`. */
  formatMonth: (month: string) => string;
  /** A day-of-month numeral in the active locale's digits. */
  formatDayNumber: (n: number) => string;
}

export function useReadingPlanLabels(): ReadingPlanLabelSet {
  const { t, localizer } = useI18n();
  const [bookNamesReady, setBookNamesReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadBookNamesCache(bibleAPI)
      .catch(() => {})
      .finally(() => { if (!cancelled) setBookNamesReady(true); });
    return () => { cancelled = true; };
  }, []);

  const bookName = useCallback((book: number): string => {
    const cached = getBookNameFromCache(book);
    return cached && cached !== 'Unknown' ? cached : getBookName(book);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookNamesReady]);

  const formatReading = useCallback((r: ReadingPlans.Reading) => ReadingPlans.formatReading(r, bookName), [bookName]);

  const weekdayNames = useMemo(() => {
    // 2023-01-01 was a Sunday.
    // Through the localizer: it falls back to English for a tag Intl rejects (the xx-* test locales).
    return Array.from({ length: 7 }, (_, i) => localizer.formatDate(new Date(2023, 0, 1 + i), { weekday: 'short' }));
  }, [localizer]);

  const formatDate = useCallback((iso: string) => {
    const ms = ReadingPlans.parseIsoDate(iso);
    if (ms === null) return iso;
    // The date is midnight UTC; format in UTC so the calendar day never shifts.
    return localizer.formatDate(new Date(ms), { dateStyle: 'medium', timeZone: 'UTC' });
  }, [localizer]);

  const trackName = useCallback((id: string, fallback?: string) => (
    TRANSLATED_TRACKS.has(id) ? t(`readingPlans.track.${id}`) : (fallback ?? id)
  ), [t]);

  const stockIds = useMemo(() => new Set(ReadingPlans.stockPlanIds()), []);
  const stockId = (key: string): string | null => {
    const id = key.startsWith(ReadingPlans.STOCK_PREFIX) ? key.slice(ReadingPlans.STOCK_PREFIX.length) : null;
    return id !== null && stockIds.has(id) ? id : null;
  };
  const stockName = useCallback((p: { key: string; name: string; source: string }) => {
    const id = p.source === 'stock' ? stockId(p.key) : null;
    return id ? t(`readingPlans.stock.${id}.name`) : p.name;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, stockIds]);
  const stockDescription = useCallback((p: { key: string; description?: string; source: string }) => {
    const id = p.source === 'stock' ? stockId(p.key) : null;
    return id ? t(`readingPlans.stock.${id}.description`) : p.description;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, stockIds]);

  /** Localized name of an enrollment's plan: stock plans by key (`stock:<id>@<version>`), others, and any the reader renamed, as stored. */
  const localizePlanName = useCallback((planKey: string, fallback: string) => {
    const base = planKey.split('@')[0];
    const id = stockId(base);
    if (id && fallback !== ReadingPlans.stockPlanName(id)) return fallback;
    return stockName({ key: base, name: fallback, source: base.startsWith(ReadingPlans.STOCK_PREFIX) ? 'stock' : 'user' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockName, stockIds]);

  const todayCard = useMemo<ReadingPlanTodayCardLabels>(() => ({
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
    listen: rpTextWith(t, 'readingPlans.listen.button', "Listen to today's reading"),
    listenOnPhone: rpTextWith(t, 'readingPlans.listen.phone.button', 'Listen on your phone'),
  }), [t]);

  const dayGrid = useMemo<ReadingPlanDayGridLabels>(() => {
    const status = Object.fromEntries(
      DAY_STATUSES.map((s) => [s, t(`readingPlans.grid.status.${s}`)]),
    ) as Record<ReadingPlans.DayStatus, string>;
    return {
      dayStatus: (day, s) => t('readingPlans.grid.dayStatus', { day, status: status[s] }),
      status,
      grid: t('readingPlans.grid.grid'),
      legend: t('readingPlans.grid.legend'),
    };
  }, [t]);

  const library = useMemo<ReadingPlanLibraryLabels>(() => ({
    empty: t('readingPlans.library.empty'),
    summary: (days, minutes) => t('readingPlans.library.summary', { days, minutes }),
    tracks: (n) => t('readingPlans.library.tracks', { n }),
    start: t('readingPlans.library.start'),
    preview: t('readingPlans.library.preview'),
    delete: t('readingPlans.library.delete'),
    startNamed: (name) => t('readingPlans.library.startNamed', { name }),
    previewNamed: (name) => t('readingPlans.library.previewNamed', { name }),
    deleteNamed: (name) => t('readingPlans.library.deleteNamed', { name }),
    list: t('readingPlans.library.list'),
    edit: t('readingPlans.library.edit'),
    editNamed: (name) => t('readingPlans.library.editNamed', { name }),
  }), [t]);

  const weekStrip = useMemo<ReadingPlanWeekStripLabels>(() => ({
    strip: rpTextWith(t, 'readingPlans.home.week.strip', 'This week'),
    read: rpTextWith(t, 'readingPlans.home.week.read', 'read'),
    unread: rpTextWith(t, 'readingPlans.home.week.unread', 'not read'),
    rest: rpTextWith(t, 'readingPlans.home.week.rest', 'rest day'),
    future: rpTextWith(t, 'readingPlans.home.week.future', 'coming up'),
    today: rpTextWith(t, 'readingPlans.home.week.today', 'today'),
  }), [t]);

  const monthCalendar = useMemo<ReadingPlanMonthCalendarLabels>(() => ({
    grid: rpTextWith(t, 'readingPlans.calendar.grid', 'Reading calendar'),
    previousMonth: rpTextWith(t, 'readingPlans.calendar.previous', 'Previous month'),
    nextMonth: rpTextWith(t, 'readingPlans.calendar.next', 'Next month'),
    thisMonth: rpTextWith(t, 'readingPlans.calendar.thisMonth', 'Today'),
    today: rpTextWith(t, 'readingPlans.home.week.today', 'today'),
    entries: (entries) => rpTextWith(t, 'readingPlans.calendar.entries',
      entries.length === 1 ? '1 reading' : `${entries.length} readings`, { n: entries.length }),
    states: {
      done: rpTextWith(t, 'readingPlans.calendar.state.done', 'read'),
      partial: rpTextWith(t, 'readingPlans.calendar.state.partial', 'partly read'),
      missed: rpTextWith(t, 'readingPlans.calendar.state.missed', 'not read, behind'),
      due: rpTextWith(t, 'readingPlans.calendar.state.due', 'to read today'),
      upcoming: rpTextWith(t, 'readingPlans.calendar.state.upcoming', 'coming up'),
      rest: rpTextWith(t, 'readingPlans.calendar.state.rest', 'rest day'),
      none: rpTextWith(t, 'readingPlans.calendar.state.none', 'no reading'),
    },
  }), [t]);

  const formatMonth = useCallback((month: string) => {
    const [y, m] = month.split('-').map(Number);
    if (!y || !m) return month;
    return localizer.formatDate(new Date(Date.UTC(y, m - 1, 1)), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }, [localizer]);
  const formatDayNumber = useCallback((n: number) => localizer.formatNumber(n), [localizer]);
  const formatDayHeading = useCallback((iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return localizer.formatDate(new Date(Date.UTC(y, m - 1, d)), { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }, [localizer]);

  const schedule = useMemo<ScheduleLabels>(() => ({
    schedule: t('readingPlans.builder.schedule'),
    flexible: t('readingPlans.builder.flexible'),
    flexibleHint: t('readingPlans.builder.flexibleHint'),
    fixed: t('readingPlans.builder.fixed'),
    fixedHint: t('readingPlans.builder.fixedHint'),
    startDate: t('readingPlans.builder.startDate'),
  }), [t]);

  return {
    todayCard, dayGrid, library, weekStrip, monthCalendar, schedule, weekdayGroup: t('readingPlans.weekdays.group'), weekdayNames,
    formatReading, bookName, trackName, stockName, stockDescription, localizePlanName, formatDate, formatDayHeading, formatMonth, formatDayNumber,
  };
}
