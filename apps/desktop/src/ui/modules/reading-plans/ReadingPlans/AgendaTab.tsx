/**
 * The Agenda tab of the Reading plans app: what to read and how each plan stands.
 *
 * - One panel per plan: a progress ring, how it stands (days behind, with Reschedule), the next unread day's
 *   readings (always the earliest one still unread, however far behind) and the next few days after it, so the
 *   reader can read ahead. A day ticked off there stays for a few minutes (KEEP_FINISHED_MS) so it can be unticked. Its buttons open the plan's calendar, its full view and its settings, or remove it (the pane confirms).
 * - "Calendar" (for all plans or one) shows the readings as a List (from the earliest unread date, at most a week
 *   back, to a week ahead), a Week (one column per day) or a Month (a calendar with the chosen date's readings).
 *
 * The calendar views are drawn from core's `agenda()`, so they always agree.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ReadingPlans } from '@bible/core/browser';
import { ProgressRing, ReadingPlanMonthCalendar, SegmentedControl } from '@bible/ui';
import { useI18n } from '../../../contexts/useI18n';
import { rpTextWith } from '../rpText';
import type { ReadingPlanLabelSet } from './useReadingPlanLabels';
import BackToPlansButton from './BackToPlansButton';
import PassageCheck from './PassageCheck';
import { shownPercent } from './readingPlanData';
import { usePreferencesStore, type ReadingPlanAgendaView } from '../../../stores/usePreferencesStore';
import PointerMenu from '../../../components/shared/PointerMenu';
import { useOverlayDismissal } from '../../../hooks/useOverlayDismissal';

export interface AgendaPlan {
  detail: ReadingPlans.EnrollmentDetail;
  completions: readonly ReadingPlans.Completion[];
  progress: ReadingPlans.ProgressIndex;
  displayName: string;
}

export interface ReadingTarget { day: number; index: number; reading: ReadingPlans.Reading }

export interface AgendaTabProps {
  plans: readonly AgendaPlan[];
  labels: ReadingPlanLabelSet;
  todayDate: string;
  rolloverHour: number;
  weekStart: 0 | 1;
  onToggleReading: (enrollmentId: string, day: number, index: number, done: boolean) => void;
  onToggleDay: (enrollmentId: string, day: number, done: boolean) => void;
  onOpenReading: (enrollmentId: string, target: ReadingTarget) => void;
  /** Open the plan in the Plans tab. */
  onViewPlan: (enrollmentId: string) => void;
  onReschedule: (enrollmentId: string) => void;
  onAdd: () => void;
  onOpenSettings: (enrollmentId: string) => void;
  /** Remove the plan (the caller asks first). */
  onRemove: (enrollmentId: string) => void;
  /** Plans with an unread reading today that can be listened to (the Listen buttons show for these only). */
  listenable?: ReadonlySet<string>;
  /** Listen to today's reading (given with `onListenOnPhone` and `listenable`). */
  onListen?: (enrollmentId: string) => void;
  onListenOnPhone?: (enrollmentId: string) => void;
}

type AgendaView = ReadingPlanAgendaView;
type Tx = (key: string, fallback: string, params?: Record<string, unknown>) => string;
/** The list runs this many days past today. */
const LIST_AHEAD_DAYS = 6;
/** A panel shows the next unread day and this many unread days after it. */
const READ_AHEAD_DAYS = 2;
/** A day finished from a panel stays on it this long, so a tick can be taken back. */
export const KEEP_FINISHED_MS = 5 * 60_000;
/** A panel's readings sit indented under their day's line. */
const READINGS_INDENT: React.CSSProperties = { paddingInlineStart: 'var(--kth-space-4)' };

const monthOf = (date: string) => date.slice(0, 7);
function addMonths(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}

/** The first `count` plan days not yet fully read, from the first unread one on. */
export function unreadDays(plan: ReadingPlans.PlanDefinition, progress: ReadingPlans.ProgressIndex, count: number): number[] {
  const first = ReadingPlans.firstUnreadDay(plan, progress);
  if (first === null) return [];
  const out: number[] = [];
  for (let day = first; day <= plan.days.length && out.length < count; day++) {
    if (!ReadingPlans.isDayDone(plan, progress, day)) out.push(day);
  }
  return out;
}

interface Shared {
  labels: ReadingPlanLabelSet;
  tx: Tx;
  onToggleReading: AgendaTabProps['onToggleReading'];
  onOpenReading: AgendaTabProps['onOpenReading'];
}

/** The readings of one plan day, each with its tick box and a button that opens it. */
function dayReadings(s: Shared, p: AgendaPlan, day: number, opts: { compact?: boolean; planPrefix?: boolean } = {}) {
  const readings = p.detail.plan.days[day - 1]?.readings ?? [];
  const id = p.detail.enrollment.id;
  return readings.map((reading, index) => {
    const prefix = reading.track ? `${s.labels.trackName(reading.track, p.detail.plan.tracks?.find((x) => x.id === reading.track)?.name)}: ` : '';
    const text = `${prefix}${s.labels.formatReading(reading)}`;
    const done = p.progress.get(day)?.has(index) ?? false;
    return (
      <li key={`${id}:${day}:${index}`} className={`flex items-center gap-sm${opts.compact ? ' text-sm' : ''}`} data-testid="agenda-reading">
        <PassageCheck text={text} checked={done}
          checkLabel={s.tx('readingPlans.today.markReading', 'Mark {reading} read', { reading: text })}
          prefix={opts.planPrefix ? `${p.displayName} · ` : undefined}
          doneStyle={{ textDecoration: 'line-through', opacity: 0.7 }}
          onToggle={(checked) => s.onToggleReading(id, day, index, checked)}
          onOpen={() => s.onOpenReading(id, { day, index, reading })} />
      </li>
    );
  });
}

const AgendaTab: React.FC<AgendaTabProps> = (props) => {
  const { plans, labels, todayDate, onToggleReading, onOpenReading, onViewPlan, onReschedule, onAdd, onOpenSettings, onRemove, listenable, onListen, onListenOnPhone } = props;
  const { t } = useI18n();
  const tx: Tx = (key, fallback, params = {}) => rpTextWith(t, key, fallback, params);
  // Days ticked on a panel lately (`enrollmentId:day` -> until when they stay shown), so they do not vanish at once.
  const [kept, setKept] = useState<ReadonlyMap<string, number>>(new Map());
  const keep = (id: string, day: number) => setKept((m) => new Map(m).set(`${id}:${day}`, Date.now() + KEEP_FINISHED_MS));
  useEffect(() => {
    if (kept.size === 0) return;
    const wait = Math.max(0, Math.min(...kept.values()) - Date.now());
    const timer = setTimeout(() => {
      const now = Date.now();
      setKept((m) => new Map([...m].filter(([, until]) => until > now)));
    }, wait + 50);
    return () => clearTimeout(timer);
  }, [kept]);
  const tickReading: AgendaTabProps['onToggleReading'] = (id, day, index, done) => {
    if (done) keep(id, day);
    onToggleReading(id, day, index, done);
  };
  const shared: Shared = { labels, tx, onToggleReading: tickReading, onOpenReading };
  /** The days a panel shows: the first unread ones, plus any finished there in the last few minutes. */
  const panelDays = (p: AgendaPlan): number[] => {
    const id = p.detail.enrollment.id;
    const days = new Set(unreadDays(p.detail.plan, p.progress, READ_AHEAD_DAYS + 1));
    for (const key of kept.keys()) {
      const [kid, day] = [key.slice(0, key.lastIndexOf(':')), Number(key.slice(key.lastIndexOf(':') + 1))];
      if (kid === id) days.add(day);
    }
    return [...days].sort((a, b) => a - b);
  };
  /** null: the plan panels; 'all' or an enrollment id: the calendar of all plans or of that one. */
  const [calendarFor, setCalendarFor] = useState<string | null>(null);
  // A panel's menu (Calendar, full plan, settings, remove), opened from its "⋯" button.
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  useOverlayDismissal(menu !== null, closeMenu);
  const calendarPlans = useMemo(
    () => plans.filter((p) => p.detail.enrollment.status !== 'completed'
      && (calendarFor === 'all' || p.detail.enrollment.id === calendarFor)),
    [plans, calendarFor],
  );

  if (calendarFor !== null && calendarPlans.length > 0) {
    const one = calendarFor === 'all' ? null : calendarPlans[0];
    return (
      <div className="flex flex-col gap-md" data-testid="agenda-calendar">
        <div className="flex flex-wrap items-center gap-sm">
          <button type="button" className="kth-back" onClick={() => setCalendarFor(null)}>
            <span className="kth-back__icon" aria-hidden="true">{'‹'}</span>
            {t('readingPlans.nav.back')}
          </button>
          <h2 className="m-0 text-lg font-semibold">
            {tx('readingPlans.agenda.calendar', 'Calendar')}
            <span className="kth-text-muted font-normal">{` · ${one ? one.displayName : tx('readingPlans.agenda.allPlans', 'All plans')}`}</span>
          </h2>
        </div>
        <AgendaCalendar key={calendarFor} {...props} plans={calendarPlans} shared={shared} />
        <BackToPlansButton onClick={() => setCalendarFor(null)} />
      </div>
    );
  }

  const status = (p: AgendaPlan): { text: string; warn: boolean } => {
    const { enrollment, today } = p.detail;
    if (enrollment.status === 'paused') return { text: t('readingPlans.status.paused'), warn: false };
    if (enrollment.status === 'completed' || today.completed) return { text: t('readingPlans.status.completed'), warn: false };
    if (today.notStarted) return { text: t('readingPlans.home.startsOn', { date: labels.formatDate(enrollment.startDate) }), warn: false };
    if (today.behindBy > 0) return { text: t('readingPlans.home.behindTitle', { n: today.behindBy }), warn: true };
    if (today.aheadBy > 0) return { text: t('readingPlans.today.aheadChip', { n: today.aheadBy }), warn: false };
    if (enrollment.pacing === 'fixed') return { text: tx('readingPlans.agenda.onTrack', 'On track'), warn: false };
    return { text: '', warn: false };
  };

  /** One day's block in a card. */
  const dayBlock = (day: number, className: string, children: React.ReactNode) => (
    <div key={day} className={className}>{children}</div>
  );

  /** A friendly name for a date near today, or null. */
  const nearName = (date: string | null): string | null => {
    if (date === null) return null;
    if (date === todayDate) return tx('readingPlans.home.tag.today', 'Today');
    if (date === addDays(todayDate, 1)) return tx('readingPlans.agenda.tomorrow', 'Tomorrow');
    if (date === addDays(todayDate, -1)) return tx('readingPlans.agenda.yesterday', 'Yesterday');
    return null;
  };

  /** "Today · Day 4 · Thursday, Oct 1" or "Day 12 · Tuesday, Oct 9" (dates only for fixed plans). */
  const dayLine = (p: AgendaPlan, day: number) => {
    const e = p.detail.enrollment;
    const date = e.pacing === 'fixed' ? ReadingPlans.dateForDay(e, day) : null;
    const near = nearName(date);
    const dayText = t('readingPlans.home.day', { day });
    const rest = [near ? dayText : null, date ? labels.formatDayHeading(date) : null].filter(Boolean).join(' · ');
    return (
      <span className="min-w-0">
        <span className="font-semibold">{near ?? dayText}</span>
        {rest ? <span className="kth-text-muted">{` · ${rest}`}</span> : null}
      </span>
    );
  };

  const panel = (p: AgendaPlan) => {
    const { enrollment: e, stats, today } = p.detail;
    const id = e.id;
    const finished = e.status === 'completed' || today.completed;
    const st = status(p);
    const [next, ...ahead] = finished && ![...kept.keys()].some((k) => k.startsWith(`${id}:`)) ? [] : panelDays(p);
    const headingId = `rp-agenda-${id}`;
    return (
      <li key={id} className="kth-card rp-card flex flex-col gap-md" data-testid="agenda-plan-panel" aria-labelledby={headingId}
        style={{ padding: 'var(--kth-space-4)' }}>
        <div className="flex items-center gap-md">
          <ProgressRing value={stats.percent} label={`${p.displayName}: ${t('readingPlans.today.progress')}`}
            valueText={labels.todayCard.percent(shownPercent(stats.percent))} size="md" />
          <div className="flex flex-col gap-xs min-w-0 flex-1">
            <h2 id={headingId} className="m-0 text-lg font-semibold">
              {p.displayName}
            </h2>
            <span className="text-sm kth-text-muted">
              {t('readingPlans.detail.daysRead', { done: stats.daysDone, total: stats.dayCount })}
            </span>
            {st.text ? (
              <span className="flex flex-wrap items-center gap-sm text-sm" data-testid={st.warn ? 'behind-line' : 'plan-status'}
                style={st.warn ? { color: 'var(--kth-warning)' } : undefined}>
                <span className={st.warn ? 'font-medium' : 'kth-text-muted'}>
                  {st.warn ? <span aria-hidden="true">{'⚠ '}</span> : null}{st.text}
                </span>
                {st.warn ? (
                  <button type="button" className="kth-link kth-link--muted kth-link--underline text-sm" onClick={() => onReschedule(id)}>
                    {tx('readingPlans.reschedule.button', 'Reschedule')}
                  </button>
                ) : null}
              </span>
            ) : null}
          </div>
          <button type="button" className="kth-btn self-start flex items-center gap-xs" aria-haspopup="menu"
            aria-expanded={menu?.id === id}
            // Its own click toggles the menu: keep the outside-click dismissal from closing it first.
            onMouseDown={(ev) => ev.stopPropagation()}
            aria-label={`${tx('readingPlans.agenda.options', 'Options')}: ${p.displayName}`}
            onClick={(ev) => {
              const r = ev.currentTarget.getBoundingClientRect();
              setMenu(menu?.id === id ? null : { x: r.left, y: r.bottom, id });
            }}>
            {tx('readingPlans.agenda.options', 'Options')}
            <span aria-hidden="true">{'\u25BE'}</span>
          </button>
        </div>

        <div className="rp-card__body flex flex-col gap-md">
        {finished && next === undefined ? <p className="m-0 text-sm">{t('readingPlans.card.completed')}</p> : null}
        {next !== undefined ? (
          <section className="flex flex-col gap-xs" data-testid="agenda-next" aria-label={tx('readingPlans.home.tag.next', 'Up next')}>
            <p className="m-0 text-sm kth-text-muted italic" data-testid="agenda-check-hint"
              style={{ marginBlockEnd: 'var(--kth-space-2)' }}>
              {tx('readingPlans.agenda.checkHint', 'To mark a passage as read, click its checkbox. To go to a passage, click its name.')}
            </p>
            {dayBlock(next, 'flex flex-col gap-xs', (
              <>
                {dayLine(p, next)}
                <ul className="m-0 p-0 list-none flex flex-col gap-xs" style={READINGS_INDENT}>{dayReadings(shared, p, next)}</ul>
              </>
            ))}
          </section>
        ) : null}
        {listenable?.has(id) && (onListen || onListenOnPhone) ? (
          <div className="flex flex-wrap gap-sm" data-testid="agenda-listen">
            {onListen ? (
              <button type="button" className="kth-btn kth-btn--sm" onClick={() => onListen(id)}>
                {tx('readingPlans.listen.button', "Listen to today's reading")}
              </button>
            ) : null}
            {onListenOnPhone ? (
              <button type="button" className="kth-btn kth-btn--sm" onClick={() => onListenOnPhone(id)}>
                {tx('readingPlans.listen.phone.button', 'Listen on your phone')}
              </button>
            ) : null}
          </div>
        ) : null}
        {ahead.length > 0 ? (
          <div className="flex flex-col gap-sm" data-testid="agenda-ahead">
            {ahead.map((day) => dayBlock(day, 'flex flex-col gap-xs text-sm', (
              <>
                {dayLine(p, day)}
                <ul className="m-0 p-0 list-none flex flex-col gap-xs" style={READINGS_INDENT}>{dayReadings(shared, p, day, { compact: true })}</ul>
              </>
            )))}
          </div>
        ) : null}
        {next !== undefined ? (
          <button type="button" className="kth-link kth-link--muted text-sm self-start" onClick={() => onViewPlan(id)}
            aria-label={`${tx('readingPlans.agenda.showFullPlan', 'Show full plan…')} ${p.displayName}`}>
            {tx('readingPlans.agenda.showFullPlan', 'Show full plan…')}
          </button>
        ) : null}
        </div>
      </li>
    );
  };

  const withCalendar = plans.filter((p) => p.detail.enrollment.status !== 'completed').length;
  const menuFor = menu ? plans.find((p) => p.detail.enrollment.id === menu.id) : undefined;
  const pick = (fn: () => void) => { setMenu(null); fn(); };
  /** Up / Down move between the menu's items; Escape closes it. */
  const menuKeys = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === 'Escape') { setMenu(null); return; }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    ev.preventDefault();
    const items = Array.from(ev.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  return (
    <div className="flex flex-col gap-md" data-testid="agenda-tab">
      <ul className="m-0 p-0 list-none flex flex-col gap-md" data-testid="agenda-plans">{plans.map(panel)}</ul>
      <div className="flex flex-wrap gap-sm">
        {/* Bordered, not filled: most readers follow one plan at a time (with none, the pane's empty state offers Add). */}
        <button type="button" className="kth-btn" onClick={onAdd}>+ {tx('readingPlans.agenda.addAnother', 'Add another plan')}</button>
        {withCalendar > 1 ? (
          <button type="button" className="kth-btn" onClick={() => setCalendarFor('all')}>
            {`${tx('readingPlans.agenda.calendar', 'Calendar')}: ${tx('readingPlans.agenda.allPlans', 'All plans')}`}
          </button>
        ) : null}
      </div>
      {menuFor ? (
        <PointerMenu
          x={menu!.x}
          y={menu!.y}
          role="menu"
          aria-label={menuFor.displayName}
          className="border rounded shadow text-sm"
          style={{ backgroundColor: 'var(--theme-bg-primary)', borderColor: 'var(--theme-border-primary)' }}
          onMouseDown={(ev) => ev.stopPropagation()}
          onKeyDown={menuKeys}
          data-testid="agenda-plan-menu"
        >
          {menuFor.detail.enrollment.status !== 'completed' ? (
            <button type="button" role="menuitem" autoFocus className="block w-full text-start px-3 py-1.5 hover:bg-background-hover" onClick={() => pick(() => setCalendarFor(menuFor.detail.enrollment.id))}>
              {tx('readingPlans.agenda.calendar', 'Calendar')}
            </button>
          ) : null}
          <button type="button" role="menuitem" autoFocus={menuFor.detail.enrollment.status === 'completed'} className="block w-full text-start px-3 py-1.5 hover:bg-background-hover"
            onClick={() => pick(() => onViewPlan(menuFor.detail.enrollment.id))}>{t('readingPlans.home.viewPlan')}</button>
          <button type="button" role="menuitem" className="block w-full text-start px-3 py-1.5 hover:bg-background-hover"
            onClick={() => pick(() => onOpenSettings(menuFor.detail.enrollment.id))}>{t('readingPlans.home.planSettings')}</button>
          <button type="button" role="menuitem" className="block w-full text-start px-3 py-1.5 hover:bg-background-hover"
            onClick={() => pick(() => onRemove(menuFor.detail.enrollment.id))}>{t('readingPlans.settings.remove')}</button>
        </PointerMenu>
      ) : null}
    </div>
  );
};

/** The List / Week / Month calendar over the given plans. Keyed by its owner, so it opens fresh each time. */
const AgendaCalendar: React.FC<AgendaTabProps & { shared: Shared }> = ({
  plans, labels, todayDate, rolloverHour, weekStart, onToggleDay, shared,
}) => {
  const { t } = useI18n();
  const tx = shared.tx;
  const byId = useMemo(() => new Map(plans.map((p) => [p.detail.enrollment.id, p])), [plans]);
  const inputs = useMemo<ReadingPlans.AgendaInput[]>(
    () => plans.map((p) => ({ plan: p.detail.plan, enrollment: p.detail.enrollment, completions: p.completions })),
    [plans],
  );
  const start = useMemo(() => ReadingPlans.agendaStartDate(inputs, todayDate, rolloverHour), [inputs, todayDate, rolloverHour]);

  // Remembered with the app's preferences: it opens on the view last chosen.
  const view = usePreferencesStore((st) => st.readingPlanAgendaView);
  const setView = usePreferencesStore((st) => st.setReadingPlanAgendaView);
  const [weekAnchor, setWeekAnchor] = useState(start);
  const [month, setMonth] = useState(monthOf(start));
  const [selectedDate, setSelectedDate] = useState<string>(start);
  const several = inputs.length > 1;

  // ---- Readings of one plan day -----------------------------------------------------------------------------
  const entryRows = (entry: ReadingPlans.AgendaEntry) => {
    const p = byId.get(entry.enrollmentId);
    return p ? dayReadings(shared, p, entry.day, { planPrefix: several }) : null;
  };

  const missedTag = (d: ReadingPlans.AgendaDate) => (d.state === 'missed'
    ? <span className="text-sm font-medium" style={{ color: 'var(--kth-warning)' }}>{tx('readingPlans.agenda.missedTag', 'Behind')}</span>
    : null);

  const dayHeading = (d: ReadingPlans.AgendaDate) => (
    <span className="flex flex-wrap items-baseline gap-sm">
      <span className="font-semibold">{labels.formatDayHeading(d.date)}</span>
      {d.today ? <span className="kth-badge">{tx('readingPlans.home.tag.today', 'Today')}</span> : null}
      {missedTag(d)}
    </span>
  );

  // ---- List -------------------------------------------------------------------------------------------------
  const listView = () => {
    const days = ReadingPlans.agenda(inputs, start, addDays(todayDate, LIST_AHEAD_DAYS), todayDate, rolloverHour)
      .filter((d) => d.entries.length > 0);
    if (days.length === 0) return <p className="m-0 text-sm kth-text-muted">{tx('readingPlans.agenda.nothing', 'Nothing to read in the next week.')}</p>;
    return (
      <ol className="m-0 p-0 list-none flex flex-col gap-md" data-testid="agenda-list">
        {days.map((d) => (
          <li key={d.date} className="flex flex-col gap-xs" data-date={d.date}>
            {dayHeading(d)}
            <ul className="m-0 p-0 list-none flex flex-col gap-xs">{d.entries.flatMap((e) => entryRows(e))}</ul>
          </li>
        ))}
      </ol>
    );
  };

  const describeCell = (c: ReadingPlans.CalendarDay) => {
    const parts = [labels.formatDayHeading(c.date), labels.monthCalendar.states[c.state]];
    if (c.today) parts.push(labels.monthCalendar.today);
    return parts.join(', ');
  };
  const pageDir = typeof document !== 'undefined' && document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';

  // ---- The readings of the selected date (Week and Month) ---------------------------------------------------
  const dayPanel = (c: ReadingPlans.AgendaDate | null) => (
    <section className="flex flex-col gap-sm" data-testid="calendar-day" aria-label={c ? labels.formatDayHeading(c.date) : undefined}>
      {c ? (
        <>
          {dayHeading(c)}
          {c.entries.length === 0 ? (
            <p className="m-0 text-sm kth-text-muted">
              {c.state === 'rest' ? tx('readingPlans.agenda.rest', 'Rest day') : tx('readingPlans.calendar.nothing', 'No reading on this date.')}
            </p>
          ) : c.entries.map((e) => {
            const p = byId.get(e.enrollmentId);
            if (!p) return null;
            const done = ReadingPlans.isDayDone(p.detail.plan, p.progress, e.day);
            return (
              <div key={`${e.enrollmentId}:${e.day}`} className="flex flex-col gap-xs">
                <div className="flex flex-wrap items-baseline gap-sm">
                  <span className="text-sm font-medium me-auto">
                    {several ? `${p.displayName} · ` : ''}{t('readingPlans.home.day', { day: e.day })}
                  </span>
                  <button type="button" className="kth-link text-sm" onClick={() => onToggleDay(e.enrollmentId, e.day, !done)}>
                    {done ? labels.todayCard.markDayUnread : tx('readingPlans.home.markDayN', `Mark Day ${e.day} read`, { day: e.day })}
                  </button>
                </div>
                <ul className="m-0 p-0 list-none flex flex-col gap-xs">{entryRows(e)}</ul>
              </div>
            );
          })}
        </>
      ) : null}
    </section>
  );

  // ---- Week: seven date blocks (the Month calendar's cells, one row and larger); the selected date's readings below.
  const weekView = () => {
    const range = ReadingPlans.weekRange(weekAnchor, weekStart);
    const cells: ReadingPlans.CalendarDay[] = ReadingPlans.agenda(inputs, range.from, range.to, todayDate, rolloverHour)
      .map((d) => ({ ...d, inMonth: true }));
    const selected = cells.find((c) => c.date === selectedDate) ?? null;
    const goWeek = (by: number) => { const from = addDays(range.from, 7 * by); setWeekAnchor(from); setSelectedDate(from); };
    return (
      <div className="flex flex-col gap-md" data-testid="agenda-week">
        <ReadingPlanMonthCalendar
          size="week"
          cells={cells}
          monthLabel={`${labels.formatDate(range.from)} – ${labels.formatDate(range.to)}`}
          weekdayNames={labels.weekdayNames}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          onPreviousMonth={() => goWeek(-1)}
          onNextMonth={() => goWeek(1)}
          onThisMonth={() => { setWeekAnchor(todayDate); setSelectedDate(todayDate); }}
          formatDayNumber={labels.formatDayNumber}
          describe={describeCell}
          labels={{
            ...labels.monthCalendar,
            grid: tx('readingPlans.calendar.weekGrid', 'Reading week'),
            previousMonth: tx('readingPlans.agenda.prevWeek', 'Previous week'),
            nextMonth: tx('readingPlans.agenda.nextWeek', 'Next week'),
          }}
          dir={pageDir}
        />
        {dayPanel(selected)}
      </div>
    );
  };

  // ---- Month ------------------------------------------------------------------------------------------------
  const monthView = () => {
    const cells = ReadingPlans.monthCalendar(inputs, month, todayDate, rolloverHour, weekStart);
    const cell = cells.find((c) => c.date === selectedDate) ?? null;
    return (
      <div className="flex flex-wrap items-start gap-md" data-testid="agenda-month">
        <div style={{ flex: '1 1 17rem', maxInlineSize: '22rem' }}>
          <ReadingPlanMonthCalendar
            size="compact"
            cells={cells}
            monthLabel={labels.formatMonth(month)}
            weekdayNames={labels.weekdayNames}
            selectedDate={selectedDate}
            onSelectDate={(date) => { setSelectedDate(date); if (monthOf(date) !== month) setMonth(monthOf(date)); }}
            onPreviousMonth={() => { const m = addMonths(month, -1); setMonth(m); setSelectedDate(`${m}-01`); }}
            onNextMonth={() => { const m = addMonths(month, 1); setMonth(m); setSelectedDate(`${m}-01`); }}
            onThisMonth={() => { setMonth(monthOf(todayDate)); setSelectedDate(todayDate); }}
            formatDayNumber={labels.formatDayNumber}
            describe={describeCell}
            labels={labels.monthCalendar}
            dir={pageDir}
          />
        </div>
        <div style={{ flex: '1 1 15rem', minInlineSize: 0 }}>{dayPanel(cell)}</div>
      </div>
    );
  };

  return (
    <>
      <SegmentedControl
        label={tx('readingPlans.home.view.label', 'Show')}
        value={view}
        onChange={(id) => setView(id as AgendaView)}
        options={[
          { id: 'list', label: tx('readingPlans.agenda.view.list', 'List') },
          { id: 'week', label: tx('readingPlans.home.view.week', 'Week') },
          { id: 'month', label: tx('readingPlans.home.view.month', 'Month') },
        ]}
      />
      {view === 'list' ? listView() : view === 'week' ? weekView() : monthView()}
    </>
  );
};

export default AgendaTab;
