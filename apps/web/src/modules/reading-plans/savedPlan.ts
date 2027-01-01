/**
 * A plan followed in this browser: the saved record and everything computed from it. Pure (no storage, no UI).
 * Nothing here is an account or the personal-content database: it is a small `localStorage` record (`planStore.ts`).
 *
 * Three separate things, never mixed up:
 * - what was listened to (`done`, and the last one while it is still `tentative`);
 * - where to go on: always the next day not listened to, never skipped ahead by the date (`nextDay`);
 * - the dates: `anchor` says which plan day one calendar date was, so a plan can be "3 days behind" (`behindDays`).
 */
import { ReadingPlans } from '@bible/core/browser';
import type { AudioPassage } from '@bible/audio';

type Reading = ReadingPlans.Reading;
type IsoDate = ReadingPlans.IsoDate;
type Weekday = ReadingPlans.Weekday;

export interface ReadingRef { day: number; reading: number }

export interface SavedPlan {
  /** A stock plan's id (`chronological-1y`), or `c-<8 hex>` for one that came in a link. Also its route. */
  key: string;
  /** Stock plans: the version the days were counted in. */
  version: number;
  /** A plan that came in a link: its name, length and the days received so far. */
  custom?: { name: string; dayCount: number; days: Record<number, Reading[]> };
  pacing: ReadingPlans.Pacing;
  readingDays: Weekday[];
  /** On `date` the plan was on `day`. */
  anchor: { date: IsoDate; day: number };
  /** Following began here: earlier days are neither missed nor listened to. */
  startDay: number;
  /** Day to reading indexes listened to (or checked by hand). */
  done: Record<number, number[]>;
  /** The reading last played to its end: counted as done, but easily taken back until the next one starts. */
  tentative: ReadingRef | null;
  /** When something was last marked. */
  last: IsoDate | null;
}

/** The plan's content, wherever it comes from. */
export interface PlanContent {
  dayCount: number;
  /** A day's readings; null when a linked plan's days have not been received. */
  day(n: number): readonly Reading[] | null;
  tracks?: ReadingPlans.PlanTrack[];
}

export const customKey = (id: string): string => `c-${id}`;

/** Null when this app no longer has the plan in the version that was followed. */
export function contentOf(plan: Pick<SavedPlan, 'key' | 'version' | 'custom'>): PlanContent | null {
  const { custom } = plan;
  if (custom) return { dayCount: custom.dayCount, day: (n) => custom.days[n] ?? null };
  const def = ReadingPlans.getStockPlan(ReadingPlans.stockPlanKey(plan.key));
  if (!def || def.version !== plan.version) return null;
  return { dayCount: def.days.length, day: (n) => def.days[n - 1]?.readings ?? null, tracks: def.tracks };
}

// ---- reading it ---------------------------------------------------------------------------------

export function isReadingDone(plan: SavedPlan, { day, reading }: ReadingRef): boolean {
  return plan.done[day]?.includes(reading) ?? false;
}

export function isTentative(plan: SavedPlan, { day, reading }: ReadingRef): boolean {
  return plan.tentative?.day === day && plan.tentative.reading === reading;
}

export function isDayDone(plan: SavedPlan, content: PlanContent, day: number): boolean {
  const count = content.day(day)?.length ?? 0;
  const done = plan.done[day];
  return count > 0 && !!done && done.length >= count;
}

/** The first day from the start not fully listened to; null when the plan is finished. */
export function nextDay(plan: SavedPlan, content: PlanContent): number | null {
  for (let d = plan.startDay; d <= content.dayCount; d++) if (!isDayDone(plan, content, d)) return d;
  return null;
}

/** The last day of the unbroken run listened to from the start, or null. */
export function listenedThrough(plan: SavedPlan, content: PlanContent): number | null {
  const next = nextDay(plan, content) ?? content.dayCount + 1;
  return next > plan.startDay ? next - 1 : null;
}

/** The plan day a fixed schedule is on at `today` (on a rest day, the last reading day's). */
export function scheduledDay(plan: SavedPlan, content: PlanContent, today: IsoDate): number {
  const { date, day } = plan.anchor;
  const days = new Set(plan.readingDays);
  let n = day;
  const ahead = ReadingPlans.daysBetween(date, today);
  for (let i = 1; i <= ahead && n < content.dayCount; i++) if (days.has(ReadingPlans.weekdayOf(ReadingPlans.addDays(date, i)))) n++;
  return Math.min(n, content.dayCount);
}

/** Days before today's that are not listened to, oldest first. Empty for a flexible plan: nothing is ever behind. */
export function missedDays(plan: SavedPlan, content: PlanContent, today: IsoDate): number[] {
  if (plan.pacing !== 'fixed') return [];
  const out: number[] = [];
  const end = scheduledDay(plan, content, today);
  for (let d = plan.startDay; d < end; d++) if (!isDayDone(plan, content, d)) out.push(d);
  return out;
}

/** The first reading of a day not listened to (0 when all are: listening again starts at the beginning). */
export function firstUndone(plan: SavedPlan, content: PlanContent, day: number): number {
  const readings = content.day(day) ?? [];
  const i = readings.findIndex((_, reading) => !isReadingDone(plan, { day, reading }));
  return i < 0 ? 0 : i;
}

/** The first plan day at or after which a verse is read, or null. */
export function findDayOfVerse(content: PlanContent, verseId: number): number | null {
  for (let d = 1; d <= content.dayCount; d++) {
    if (content.day(d)?.some((r) => r.start <= verseId && verseId <= r.end)) return d;
  }
  return null;
}

// ---- changing it (each returns a new record) ------------------------------------------------------

export function startPlan(
  base: Pick<SavedPlan, 'key' | 'version' | 'custom'>, day: number, today: IsoDate,
  schedule: { pacing: ReadingPlans.Pacing; readingDays: readonly Weekday[]; todaysDay?: number } = { pacing: 'fixed', readingDays: ReadingPlans.ALL_WEEKDAYS },
): SavedPlan {
  return {
    ...base, pacing: schedule.pacing, readingDays: [...schedule.readingDays],
    anchor: { date: today, day: schedule.todaysDay ?? day }, startDay: day, done: {}, tentative: null, last: null,
  };
}

/** "Today is day N": go on from there. What was listened to from that day on is cleared, so it can be heard again. */
export function goToDay(plan: SavedPlan, day: number, today: IsoDate): SavedPlan {
  const done = Object.fromEntries(Object.entries(plan.done).filter(([d]) => Number(d) < day));
  const tentative = plan.tentative && plan.tentative.day < day ? plan.tentative : null;
  return { ...plan, startDay: day, anchor: { date: today, day }, done, tentative };
}

/** Behind, and the dates give way: the next unheard day becomes today's. Nothing listened to changes. */
export function moveDatesToNext(plan: SavedPlan, content: PlanContent, today: IsoDate): SavedPlan {
  const day = nextDay(plan, content);
  return day === null ? plan : { ...plan, anchor: { date: today, day } };
}

export function markReading(plan: SavedPlan, ref: ReadingRef, on: boolean, today: IsoDate): SavedPlan {
  const had = plan.done[ref.day] ?? [];
  const list = on ? [...new Set([...had, ref.reading])].sort((a, b) => a - b) : had.filter((r) => r !== ref.reading);
  const done = { ...plan.done };
  if (list.length) done[ref.day] = list; else delete done[ref.day];
  return { ...plan, done, last: on ? today : plan.last, tentative: isTentative(plan, ref) ? null : plan.tentative };
}

export function markDays(plan: SavedPlan, content: PlanContent, days: readonly number[], today: IsoDate): SavedPlan {
  const done = { ...plan.done };
  for (const d of days) done[d] = (content.day(d) ?? []).map((_, i) => i);
  return { ...plan, done, last: today, tentative: null };
}

/** Played to its end: done, but tentative until the next reading starts. An already settled one stays settled. */
export function readingFinished(plan: SavedPlan, ref: ReadingRef, today: IsoDate): SavedPlan {
  if (isReadingDone(plan, ref)) return { ...plan, last: today };
  return { ...markReading(plan, ref, true, today), tentative: ref };
}

/** Another reading has started: the tentative one is settled. The same one again leaves it open. */
export function readingStarted(plan: SavedPlan, ref: ReadingRef): SavedPlan {
  return plan.tentative && !isTentative(plan, ref) ? { ...plan, tentative: null } : plan;
}

// ---- passages for the player ----------------------------------------------------------------------

/** A reading as the player's passage. Verse numbers are given unless whole chapters are read. */
export function toPassage(r: Reading): AudioPassage {
  const a = ReadingPlans.splitVid(r.start);
  const z = ReadingPlans.splitVid(r.end);
  const p: AudioPassage = { book: a.book, chapter: a.chapter };
  if (z.chapter !== a.chapter) p.endChapter = z.chapter;
  if (!ReadingPlans.isWholeChapters(r)) { p.verse = a.verse; p.endVerse = z.verse; }
  return p;
}

const TAG = /^plan:([a-z0-9-]{1,60}):(\d{1,4})$/;
export const planTag = (key: string, day: number): string => `plan:${key}:${day}`;
export function parsePlanTag(tag: string | undefined): { key: string; day: number } | null {
  const m = TAG.exec(tag ?? '');
  return m ? { key: m[1], day: Number(m[2]) } : null;
}

// ---- links ---------------------------------------------------------------------------------------

export type LinkOutcome =
  | { kind: 'saved'; plan: SavedPlan }
  /** This browser already has a place in the plan: `kept` goes on from it, `moved` takes the link's. */
  | { kind: 'choose'; here: number | null; link: number; kept: SavedPlan; moved: SavedPlan }
  | { kind: 'unknown' };

/** What opening a link does, given the record already here (if any). */
export function openLink(link: ReadingPlans.PlanLink, existing: SavedPlan | undefined, today: IsoDate): LinkOutcome {
  let base: Pick<SavedPlan, 'key' | 'version' | 'custom'>;
  if (link.kind === 'stock') {
    if (!ReadingPlans.resolveStockLink(link)) return { kind: 'unknown' };
    base = { key: link.id, version: link.version };
  } else {
    const days: Record<number, Reading[]> = { ...existing?.custom?.days };
    link.days.forEach((readings, i) => { days[link.firstDay + i] = readings; });
    base = { key: customKey(link.id), version: 1, custom: { name: link.name, dayCount: link.dayCount, days } };
  }
  const schedule = { pacing: link.pacing, readingDays: link.readingDays, todaysDay: link.today };
  const fresh = startPlan(base, link.day, today, schedule);
  const same = existing && existing.version === base.version ? existing : undefined;
  if (!same) return { kind: 'saved', plan: fresh };
  // A day whose readings changed (the plan was edited) is no longer known to be listened to.
  const done = { ...same.done };
  if (base.custom) {
    for (const d of Object.keys(done).map(Number)) {
      if (JSON.stringify(same.custom?.days[d]) !== JSON.stringify(base.custom.days[d])) delete done[d];
    }
  }
  const tentative = same.tentative && done[same.tentative.day] ? same.tentative : null;
  const kept: SavedPlan = { ...same, ...base, done, tentative, pacing: link.pacing, readingDays: [...link.readingDays], anchor: fresh.anchor };
  const here = nextDay(kept, contentOf(kept)!);
  if (here === link.day) return { kind: 'saved', plan: kept };
  return { kind: 'choose', here, link: link.day, kept, moved: goToDayFromLink(kept, fresh) };
}

/** The link's place wins, but days listened to before it stay recorded. */
function goToDayFromLink(kept: SavedPlan, fresh: SavedPlan): SavedPlan {
  const moved = goToDay(kept, fresh.startDay, fresh.anchor.date);
  return { ...moved, anchor: fresh.anchor };
}

// ---- storage shape -------------------------------------------------------------------------------

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isDay = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 10_000;
const isIndex = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < 100;

function readDays(raw: unknown): Record<number, Reading[]> | null {
  if (!isObject(raw)) return null;
  const out: Record<number, Reading[]> = {};
  for (const [d, list] of Object.entries(raw)) {
    if (!isDay(Number(d)) || !Array.isArray(list) || list.length === 0) return null;
    const readings: Reading[] = [];
    for (const r of list) {
      if (!isObject(r) || !ReadingPlans.isValidVerseId(r.start as number) || !ReadingPlans.isValidVerseId(r.end as number)) return null;
      readings.push({ start: r.start as number, end: r.end as number });
    }
    out[Number(d)] = readings;
  }
  return out;
}

/** Storage can hold anything: a record that does not check out is dropped (null). */
export function readSavedPlan(raw: unknown): SavedPlan | null {
  if (!isObject(raw) || typeof raw.key !== 'string' || !/^[a-z0-9-]{1,60}$/.test(raw.key)) return null;
  if (!isDay(raw.version) || !isDay(raw.startDay) || !isObject(raw.anchor) || !isDay(raw.anchor.day)) return null;
  if (!ReadingPlans.isIsoDate(raw.anchor.date)) return null;
  const plan: SavedPlan = {
    key: raw.key, version: raw.version, pacing: raw.pacing === 'flexible' ? 'flexible' : 'fixed',
    readingDays: Array.isArray(raw.readingDays) ? ReadingPlans.ALL_WEEKDAYS.filter((d) => (raw.readingDays as unknown[]).includes(d)) : [],
    anchor: { date: raw.anchor.date, day: raw.anchor.day }, startDay: raw.startDay, done: {}, tentative: null,
    last: ReadingPlans.isIsoDate(raw.last) ? raw.last : null,
  };
  if (plan.readingDays.length === 0) plan.readingDays = [...ReadingPlans.ALL_WEEKDAYS];
  if (raw.custom !== undefined) {
    if (!isObject(raw.custom) || typeof raw.custom.name !== 'string' || !isDay(raw.custom.dayCount)) return null;
    const days = readDays(raw.custom.days);
    if (!days) return null;
    plan.custom = { name: raw.custom.name.slice(0, 100), dayCount: raw.custom.dayCount, days };
  }
  if (isObject(raw.done)) {
    for (const [d, list] of Object.entries(raw.done)) {
      const ok = Array.isArray(list) ? [...new Set(list.filter(isIndex))].sort((a, b) => a - b) : [];
      if (isDay(Number(d)) && ok.length) plan.done[Number(d)] = ok;
    }
  }
  if (isObject(raw.tentative) && isDay(raw.tentative.day) && isIndex(raw.tentative.reading)) {
    const ref = { day: raw.tentative.day, reading: raw.tentative.reading };
    if (isReadingDone(plan, ref)) plan.tentative = ref;
  }
  return plan;
}
