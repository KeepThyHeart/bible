/**
 * Today's queue (task 0219): which verses to practise now, in what order.
 *
 * Pure and DOM-free; `now` always arrives as an argument. "Done today" is
 * derived from attempt timestamps (`lastPractisedAt`), never stored.
 */

import type { PassageView, Rung, RungView } from './types';
import { RUNG_ORDER } from './types';
import { isActivitySatisfied, isOptionalRung, WELL_LEARNED_LEVEL } from './ladder';
import { localDayStart } from './status';
import type { PracticeSettings } from './practiceSettings';

/** Most brand-new verses started per local day. */
export const MAX_NEW_PER_DAY = 3;
/** Rough practice time per verse, used for the minutes estimate. */
export const SECONDS_PER_VERSE = 30;

/** Midnight local time for the day containing `ms` (one function, shared with `status.ts`). */
export const startOfLocalDay = localDayStart;

export function startOfNextLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * The activity a verse's Practice button should start: the applicable one due
 * soonest; else the first applicable one below level 4; else the hardest one.
 * Null when nothing applies.
 */
export function suggestedRung(rungs: readonly RungView[], now: number): Rung | null {
  return pickSuggestedRung(
    rungs.filter((r) => r.applicable).map((r) => ({ rung: r.rung, dueAt: r.dueAt, level: r.level })),
    now,
  );
}

/**
 * The one rule behind every "which activity next" decision (Today's queue, the
 * verse page, Add and start): the candidate due soonest; else the first in
 * ladder order below level 4; else the hardest. Optional rungs (recite) are
 * ignored. Pass only the applicable candidates.
 */
export function pickSuggestedRung(
  candidates: readonly { rung: Rung; dueAt: number | null; level: number }[],
  now: number,
): Rung | null {
  const applicable = candidates.filter((r) => !isOptionalRung(r.rung));
  if (applicable.length === 0) return null;

  const due = applicable.filter((r) => r.dueAt !== null && r.dueAt <= now);
  if (due.length > 0) {
    due.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
    return due[0]!.rung;
  }

  for (const rung of RUNG_ORDER) {
    const rv = applicable.find((r) => r.rung === rung);
    if (rv && rv.level < WELL_LEARNED_LEVEL) return rv.rung;
  }
  return applicable[applicable.length - 1]!.rung;
}

export type VerseStatus = 'new' | 'learning' | 'known';

export interface VerseStatusInfo {
  status: VerseStatus;
  /** Min dueAt over applicable non-optional rungs; null if none scheduled. */
  nextReviewAt: number | null;
  /** Any applicable non-optional rung with dueAt <= now. */
  dueNow: boolean;
  /** Any non-optional rung practised at or after the start of today. */
  doneToday: boolean;
  /** Not new, and its first practice was today. */
  startedToday: boolean;
  /** The suggested rung has a resume point. */
  paused: boolean;
}

export function verseStatus(
  pv: PassageView,
  now: number,
  dayStart: number = startOfLocalDay(now),
): VerseStatusInfo {
  const core = pv.rungs.filter((r) => !isOptionalRung(r.rung));
  const applicable = core.filter((r) => r.applicable);

  const status: VerseStatus = core.every((r) => r.attempts === 0)
    ? 'new'
    : pv.wellLearned
      ? 'known'
      : 'learning';

  let nextReviewAt: number | null = null;
  let dueNow = false;
  for (const r of applicable) {
    if (r.dueAt === null) continue;
    if (nextReviewAt === null || r.dueAt < nextReviewAt) nextReviewAt = r.dueAt;
    if (r.dueAt <= now) dueNow = true;
  }

  const doneToday = core.some((r) => (r.lastPractisedAt ?? 0) >= dayStart && r.lastPractisedAt != null);

  let first: number | null = null;
  for (const r of core) {
    if (r.firstPractisedAt == null) continue;
    if (first === null || r.firstPractisedAt < first) first = r.firstPractisedAt;
  }
  const startedToday = status !== 'new' && first !== null && first >= dayStart;

  const sug = suggestedRung(pv.rungs, now);
  const paused = sug !== null && (pv.rungs.find((r) => r.rung === sug)?.resume ?? null) !== null;

  return { status, nextReviewAt, dueNow, doneToday, startedToday, paused };
}

/** Verses first practiced today; pass the all-lists passages for the global new-verse cap. */
export function countStartedToday(passages: readonly PassageView[], now: number): number {
  const dayStart = startOfLocalDay(now);
  return passages.filter((pv) => verseStatus(pv, now, dayStart).startedToday).length;
}

export interface TodayItem {
  passageId: number;
  reference: string;
  moduleId: string;
  verseCount: number;
  kind: 'review' | 'new';
  rung: Rung;
  dueAt: number | null;
  paused: boolean;
}

export interface TodayQueue {
  /** Remaining today, in order. */
  items: TodayItem[];
  /** Verses (not passages) due for review and still to do today. */
  reviewCount: number;
  /** Verses (not passages) in today's new items. */
  newCount: number;
  /** Verses in scope done today. */
  doneToday: number;
  /** Verses in scope. */
  totalVerses: number;
  /** First new verse not in `items` ("Learn a new verse"). */
  nextNewAvailable: TodayItem | null;
  /** Earliest future local day with reviews, and how many verses (not passages) share it. */
  upcoming: { day: number; count: number } | null;
  /** Rough estimate; 0 when items is empty. */
  minutes: number;
}

interface Entry {
  pv: PassageView;
  info: VerseStatusInfo;
  rung: Rung | null;
}

function toItem(e: Entry, kind: 'review' | 'new'): TodayItem {
  const rv = e.pv.rungs.find((r) => r.rung === e.rung);
  return {
    passageId: e.pv.passage.id,
    reference: e.pv.passage.reference,
    moduleId: e.pv.passage.moduleId,
    verseCount: e.pv.passage.verseCount,
    kind,
    rung: e.rung!,
    dueAt: rv?.dueAt ?? null,
    paused: e.info.paused,
  };
}

function byDueThenAdded(a: Entry, b: Entry): number {
  const ad = a.info.nextReviewAt ?? Infinity;
  const bd = b.info.nextReviewAt ?? Infinity;
  if (ad !== bd) return ad < bd ? -1 : 1;
  return byAdded(a, b);
}

function byAdded(a: Entry, b: Entry): number {
  if (a.pv.passage.addedAt !== b.pv.passage.addedAt) return a.pv.passage.addedAt - b.pv.passage.addedAt;
  return a.pv.passage.id - b.pv.passage.id;
}

function byPosition(a: Entry, b: Entry): number {
  const ap = a.pv.passage.position ?? Infinity;
  const bp = b.pv.passage.position ?? Infinity;
  if (ap !== bp) return ap < bp ? -1 : 1;
  return byAdded(a, b);
}

/**
 * New verses in Today order (design 4e): one sequence per list, ordered by `position` (unset last), then
 * `addedAt`, then id; then a k-way merge that always takes the head with the oldest `addedAt` (ties: id).
 * Until a list is reordered this is exactly "oldest added first".
 */
function mergeNewByList(news: readonly Entry[]): Entry[] {
  const lists = new Map<number, Entry[]>();
  for (const e of news) {
    const seq = lists.get(e.pv.passage.collectionId);
    if (seq) seq.push(e);
    else lists.set(e.pv.passage.collectionId, [e]);
  }
  const seqs = [...lists.values()].map((seq) => seq.sort(byPosition));
  const heads = seqs.map(() => 0);
  const out: Entry[] = [];
  for (;;) {
    let best = -1;
    for (let i = 0; i < seqs.length; i++) {
      if (heads[i]! >= seqs[i]!.length) continue;
      if (best === -1 || byAdded(seqs[i]![heads[i]!]!, seqs[best]![heads[best]!]!) < 0) best = i;
    }
    if (best === -1) return out;
    out.push(seqs[best]![heads[best]!++]!);
  }
}

const verseSum = (entries: readonly Entry[]): number => entries.reduce((n, e) => n + e.pv.passage.verseCount, 0);

/** Takes from `a` and `b` in turn (`a` first); when one runs out, the rest of the other follows. */
function alternate<T>(a: readonly T[], b: readonly T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (i < a.length) out.push(a[i]!);
    if (i < b.length) out.push(b[i]!);
  }
  return out;
}

/** Verse counts (not passages) for Home's three cards. `review` overlaps the other two. */
export interface VerseTotals {
  /** New or still being learned. */
  toLearn: number;
  /** Due for review and not practised yet today (the Today queue's reviews). */
  toReview: number;
  learned: number;
}

export function verseTotals(passages: readonly PassageView[], now: number): VerseTotals {
  const dayStart = startOfLocalDay(now);
  const totals: VerseTotals = { toLearn: 0, toReview: 0, learned: 0 };
  for (const pv of passages) {
    const info = verseStatus(pv, now, dayStart);
    const n = pv.passage.verseCount;
    if (info.status === 'known') totals.learned += n;
    else totals.toLearn += n;
    if (info.status !== 'new' && info.dueNow && !info.doneToday) totals.toReview += n;
  }
  return totals;
}

/**
 * Today's queue. With `mix` (a run inside one list) verses still being learned but not due join it,
 * and reviews alternate with learning. The queue is recomputed after every verse, so which side
 * leads follows how many verses the run has already finished or skipped (`skipped` holds both).
 */
export function todayQueue(
  passages: readonly PassageView[],
  now: number,
  opts: { dayStart?: number; skipped?: ReadonlySet<number>; startedToday?: number; mix?: boolean } = {},
): TodayQueue {
  const dayStart = opts.dayStart ?? startOfLocalDay(now);
  const skipped = opts.skipped;
  const entries: Entry[] = passages.map((pv) => ({
    pv,
    info: verseStatus(pv, now, dayStart),
    rung: suggestedRung(pv.rungs, now),
  }));
  const open = entries.filter(
    (e) => e.rung !== null && !e.info.doneToday && !(skipped?.has(e.pv.passage.id) ?? false),
  );

  const reviews = open.filter((e) => e.info.dueNow && e.info.status !== 'new').sort(byDueThenAdded);
  const news = mergeNewByList(open.filter((e) => e.info.status === 'new'));
  // Callers that see only one list pass the count across all lists.
  const startedToday = opts.startedToday ?? entries.filter((e) => e.info.startedToday).length;
  const room = Math.max(0, MAX_NEW_PER_DAY - startedToday);

  const reviewItems = reviews.map((e) => toItem(e, 'review'));
  const newItems = news.slice(0, room).map((e) => toItem(e, 'new'));
  let items = [...reviewItems, ...newItems];
  if (opts.mix) {
    const learning = learningEntries(open).map((e) => toItem(e, 'review'));
    const learn = [...learning, ...newItems];
    items = (skipped?.size ?? 0) % 2 === 0 ? alternate(reviewItems, learn) : alternate(learn, reviewItems);
  }
  const nextNew = news[room];

  // Upcoming: earliest future day with reviews among non-new verses.
  const days = new Map<number, number>();
  for (const e of entries) {
    if (e.info.status === 'new') continue;
    let day: number | null = null;
    if (e.info.doneToday && e.info.dueNow) day = startOfNextLocalDay(now);
    else if (e.info.nextReviewAt !== null && e.info.nextReviewAt > now) {
      day = startOfLocalDay(e.info.nextReviewAt);
    }
    if (day !== null) days.set(day, (days.get(day) ?? 0) + e.pv.passage.verseCount);
  }
  let upcoming: TodayQueue['upcoming'] = null;
  for (const [day, count] of days) {
    if (upcoming === null || day < upcoming.day) upcoming = { day, count };
  }

  const minutes = items.length
    ? Math.max(
        1,
        Math.round((items.reduce((s, i) => s + Math.min(i.verseCount, 12), 0) * SECONDS_PER_VERSE) / 60),
      )
    : 0;

  return {
    items,
    reviewCount: verseSum(reviews),
    newCount: verseSum(news.slice(0, room)),
    doneToday: entries.filter((e) => e.info.doneToday).length,
    totalVerses: passages.length,
    nextNewAvailable: nextNew ? toItem(nextNew, 'new') : null,
    upcoming,
    minutes,
  };
}

/**
 * The first applicable core activity, in ladder order, that is not yet satisfied (its own level 4,
 * or carried down from a harder one). Null when every one is satisfied or none applies. This is
 * what "keep learning this verse" should open: never an activity the verse has already finished.
 */
export function nextUnfinishedRung(rungs: readonly RungView[]): Rung | null {
  for (const rung of RUNG_ORDER) {
    if (isOptionalRung(rung)) continue;
    const rv = rungs.find((r) => r.rung === rung);
    if (!rv || !rv.applicable) continue;
    if (!isActivitySatisfied(rungs, rung)) return rung;
  }
  return null;
}

/** Share of applicable core activities satisfied, 0..1 (0 with none). */
function finishedFraction(rungs: readonly RungView[]): number {
  const core = rungs.filter((r) => r.applicable && !isOptionalRung(r.rung));
  if (core.length === 0) return 0;
  return core.filter((r) => isActivitySatisfied(rungs, r.rung)).length / core.length;
}

/** Started, not learned and not due: closest to finished first, each at its next unfinished activity. */
function learningEntries(entries: readonly Entry[]): Entry[] {
  return entries
    .filter((e) => e.info.status === 'learning' && !e.info.dueNow)
    .map((e) => ({ e: { ...e, rung: nextUnfinishedRung(e.pv.rungs) ?? e.rung }, done: finishedFraction(e.pv.rungs) }))
    .sort((a, b) => b.done - a.done || byPosition(a.e, b.e))
    .map((x) => x.e);
}

/**
 * The "Practice more" order (once today is done, or any time the user wants to keep going), minus
 * `visited`. It clears as much as possible without breaking the spacing:
 *
 *   1. every started verse that is due now (even if done today), earliest due first, at its due
 *      activity;
 *   2. verses still being learned (started, not learned) that are not due, closest to finished
 *      first (ties: list position, then oldest added), at their next unfinished activity;
 *   3. verses not started yet, in Today's new-verse order. No daily new-verse cap here: the cap
 *      paces the default queue, and this is the user choosing to do more.
 *
 * Learned verses whose next review is not due are left out: practising them early would only
 * spin wheels (and push their schedule on). When only those remain the order is empty and the
 * caller shows the all-caught-up state.
 */
export function anywayOrder(
  passages: readonly PassageView[],
  now: number,
  visited: ReadonlySet<number>,
  includeLearned = false,
): TodayItem[] {
  const dayStart = startOfLocalDay(now);
  const entries: Entry[] = passages
    .filter((pv) => !visited.has(pv.passage.id))
    .map((pv) => ({ pv, info: verseStatus(pv, now, dayStart), rung: suggestedRung(pv.rungs, now) }))
    .filter((e) => e.rung !== null);
  const due = entries.filter((e) => e.info.status !== 'new' && e.info.dueNow).sort(byDueThenAdded);
  const learning = learningEntries(entries);
  const fresh = mergeNewByList(entries.filter((e) => e.info.status === 'new'));
  // "Practice anyway" (a list's own button): learned verses not yet due come last, soonest review first.
  const rest = includeLearned
    ? entries.filter((e) => e.info.status !== 'new' && e.info.status !== 'learning' && !e.info.dueNow).sort(byDueThenAdded)
    : [];
  return [...due, ...learning, ...rest].map((e) => toItem(e, 'review')).concat(fresh.map((e) => toItem(e, 'new')));
}

// ---------------------------------------------------------------------------
// The timed run (task 0287): Auto and Custom
// ---------------------------------------------------------------------------

export interface RunOptions {
  settings: Pick<PracticeSettings, 'mode' | 'verses' | 'activities'>;
  /** A list page: only this list, paused or not. Absent: Home, which skips paused lists (Custom may include them). */
  listId?: number;
  /** Custom on Home: the lists to draw from (see `resolvePracticeLists`). */
  lists?: ReadonlySet<number>;
  /** Lists that are paused (Auto and Home counts skip them). */
  paused?: ReadonlySet<number>;
  /** Items already served in this run: `"{passageId}:{rung}"` keys. */
  visited?: ReadonlySet<string>;
  /** Verses started today across every list (the new-verse cap). */
  startedToday?: number;
}

/** The key a run records for a served item. */
export const runKey = (passageId: number, rung: Rung): string => `${passageId}:${rung}`;

function visitedPassageIds(visited: ReadonlySet<string>): Set<number> {
  const out = new Set<number>();
  for (const k of visited) out.add(Number(k.slice(0, k.indexOf(':'))));
  return out;
}

/** The pool a run draws from. */
function runPool(passages: readonly PassageView[], opts: RunOptions): PassageView[] {
  if (opts.listId !== undefined) return passages.filter((pv) => pv.passage.collectionId === opts.listId);
  if (opts.settings.mode === 'custom' && opts.lists) return passages.filter((pv) => opts.lists!.has(pv.passage.collectionId));
  const paused = opts.paused;
  return paused && paused.size > 0 ? passages.filter((pv) => !paused.has(pv.passage.collectionId)) : [...passages];
}

/**
 * What a run serves next, in order, minus what it already served.
 *
 * Auto: due reviews, new verses (up to three a day over all lists), then verses still being learned, then
 * more new verses (`todayQueue`, then `anywayOrder`); a verse comes up once. Learned verses that are not
 * due are left alone. Inside one list, reviews alternate with learning.
 *
 * Custom: the verse order of its Verses choice, each verse once per checked activity that applies to it.
 */
export function runQueue(passages: readonly PassageView[], now: number, opts: RunOptions): TodayItem[] {
  const visited = opts.visited ?? new Set<string>();
  const pool = runPool(passages, opts);
  if (opts.settings.mode === 'auto') {
    const seen = visitedPassageIds(visited);
    const q = todayQueue(pool, now, {
      skipped: seen,
      mix: opts.listId !== undefined,
      ...(opts.startedToday !== undefined ? { startedToday: opts.startedToday } : {}),
    });
    const head = q.items;
    const have = new Set([...seen, ...head.map((i) => i.passageId)]);
    const tail = anywayOrder(pool, now, have);
    return [...head, ...tail];
  }
  return customRunQueue(pool, now, opts, visited);
}

function customRunQueue(pool: readonly PassageView[], now: number, opts: RunOptions, visited: ReadonlySet<string>): TodayItem[] {
  const dayStart = startOfLocalDay(now);
  const entries: Entry[] = pool.map((pv) => ({ pv, info: verseStatus(pv, now, dayStart), rung: null }));
  const due = entries.filter((e) => e.info.status !== 'new' && e.info.dueNow).sort(byDueThenAdded);
  const learning = (all: boolean): Entry[] =>
    entries
      .filter((e) => e.info.status === 'learning' && (all || !e.info.dueNow))
      .sort((a, b) => finishedFraction(b.pv.rungs) - finishedFraction(a.pv.rungs) || byPosition(a, b));
  const fresh = mergeNewByList(entries.filter((e) => e.info.status === 'new'));
  const known = entries.filter((e) => e.info.status === 'known' && !e.info.dueNow).sort(byDueThenAdded);
  const startedToday = opts.startedToday ?? entries.filter((e) => e.info.startedToday).length;
  const room = Math.max(0, MAX_NEW_PER_DAY - startedToday);

  let order: { e: Entry; kind: 'review' | 'new' }[];
  const rev = (xs: Entry[]) => xs.map((e) => ({ e, kind: 'review' as const }));
  const nw = (xs: Entry[]) => xs.map((e) => ({ e, kind: 'new' as const }));
  switch (opts.settings.verses) {
    case 'review':
      order = [...rev(due), ...rev(known)];
      break;
    case 'new': {
      const learningAll = learning(true);
      order = [...nw(fresh.slice(0, room)), ...rev(learningAll), ...nw(fresh.slice(room))];
      break;
    }
    default: {
      const dueIds = new Set(due.map((e) => e.pv.passage.id));
      order = [...rev(due), ...rev(learning(false).filter((e) => !dueIds.has(e.pv.passage.id))), ...nw(fresh), ...rev(known)];
    }
  }

  const rungs = RUNG_ORDER.filter((r) => opts.settings.activities.includes(r));
  const out: TodayItem[] = [];
  for (const { e, kind } of order) {
    for (const rung of rungs) {
      const rv = e.pv.rungs.find((r) => r.rung === rung);
      if (!rv || !rv.applicable) continue;
      if (visited.has(runKey(e.pv.passage.id, rung))) continue;
      out.push({ ...toItem({ ...e, rung }, kind), rung });
    }
  }
  return out;
}

/**
 * The numbers on the Start practicing card, by verse count. `review` is verses that are due: a started verse
 * with a review due now and nothing practised yet today (the one definition shared with the list cards and the
 * badge); a partly learned passage counts. `more` is verses the run serves that are not due (still learning, or
 * already done today; in Auto, the verses served after the day's queue); `new` is new verses.
 */
export function runCounts(
  passages: readonly PassageView[],
  now: number,
  opts: RunOptions,
): { review: number; new: number; more: number } {
  if (opts.settings.mode === 'auto') {
    const q = todayQueue(runPool(passages, opts), now, {
      mix: opts.listId !== undefined,
      ...(opts.startedToday !== undefined ? { startedToday: opts.startedToday } : {}),
    });
    // `more`: whatever else the run serves (verses still being learned, more new verses), so the counts
    // and `runQueue` always agree on whether there is anything to practice.
    const total = runQueue(passages, now, { ...opts, visited: new Set() }).reduce((n, i) => n + i.verseCount, 0);
    const more = Math.max(0, total - q.reviewCount - q.newCount);
    return { review: q.reviewCount, new: q.newCount, more };
  }
  const items = runQueue(passages, now, { ...opts, visited: new Set() });
  const dayStart = startOfLocalDay(now);
  const byId = new Map(passages.map((pv) => [pv.passage.id, pv] as const));
  const seen = new Set<number>();
  const out = { review: 0, new: 0, more: 0 };
  for (const i of items) {
    if (seen.has(i.passageId)) continue;
    seen.add(i.passageId);
    if (i.kind === 'new') {
      out.new += i.verseCount;
      continue;
    }
    const info = byId.get(i.passageId) ? verseStatus(byId.get(i.passageId)!, now, dayStart) : null;
    out[info && info.dueNow && !info.doneToday ? 'review' : 'more'] += i.verseCount;
  }
  return out;
}
