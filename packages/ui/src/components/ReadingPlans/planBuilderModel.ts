/**
 * The guided plan builder's choices and how they become plan days (task 0281, round 3). Pure: the steps in
 * `ReadingPlanGuidedBuilder` only edit a `GuidedChoices`; `buildGuidedPlan` hands it to the core builder.
 *
 * Step 1 picks ready-made groups and/or single books (in the order picked) and an order. Step 2 sets the length:
 * a number of days, a finish date (counting only the chosen weekdays) or chapters a day. Step 3 chooses one stream
 * or one stream per pick (both testaments when one pick covers both), read together or on alternate days, and where
 * a day may end: chapters, paragraphs or verses.
 */
import { ReadingPlans } from '@bible/core/browser';

export type GroupKey =
  | 'bible' | 'ot' | 'nt' | 'law' | 'history' | 'wisdom' | 'psalms' | 'proverbs' | 'psalmsProverbs' | 'majorProphets' | 'minorProphets' | 'prophets'
  | 'gospels' | 'gospelsActs' | 'pauline' | 'general' | 'epistles';

/** Ready-made groups, as inclusive book ranges, in the order the builder shows them. */
export const PLAN_GROUPS: readonly { key: GroupKey; from: number; to: number }[] = [
  { key: 'bible', from: 1, to: 66 },
  { key: 'ot', from: 1, to: 39 },
  { key: 'nt', from: 40, to: 66 },
  { key: 'law', from: 1, to: 5 },
  { key: 'history', from: 6, to: 17 },
  { key: 'wisdom', from: 18, to: 22 },
  { key: 'psalms', from: 19, to: 19 },
  { key: 'proverbs', from: 20, to: 20 },
  { key: 'psalmsProverbs', from: 19, to: 20 },
  { key: 'prophets', from: 23, to: 39 },
  { key: 'majorProphets', from: 23, to: 27 },
  { key: 'minorProphets', from: 28, to: 39 },
  { key: 'gospels', from: 40, to: 43 },
  { key: 'gospelsActs', from: 40, to: 44 },
  { key: 'epistles', from: 45, to: 65 },
  { key: 'pauline', from: 45, to: 57 },
  { key: 'general', from: 58, to: 65 },
];

export type PickItem = { kind: 'group'; key: GroupKey } | { kind: 'book'; book: number };

export type GuidedOrder = 'as-picked' | 'canonical' | 'chronological';
export type GuidedLength = 'days' | 'endDate' | 'perDay';
export type GuidedStreams = 'one' | 'several';
export type GuidedSplit = ReadingPlans.BuilderSplit;

export interface GuidedChoices {
  picks: PickItem[];
  /**
   * Single-book mode: `picks` are single books, chosen one by one, and groups are locked until the choice is
   * cleared. Changing a single book while groups are chosen switches to it, starting from the books they cover.
   */
  manual: boolean;
  order: GuidedOrder;
  length: GuidedLength;
  /** Text of the number inputs (kept as typed; read with `wholeNumber`). */
  days: string;
  endDate: string;
  perDay: string;
  /** Weekdays counted towards a finish date. */
  weekdays: ReadingPlans.Weekday[];
  streams: GuidedStreams;
  trackMode: ReadingPlans.BuilderTrackMode;
  split: GuidedSplit;
}

export const DEFAULT_GUIDED_CHOICES: GuidedChoices = {
  picks: [],
  manual: false,
  order: 'canonical',
  length: 'days',
  days: '365',
  endDate: '',
  perDay: '3',
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  streams: 'one',
  trackMode: 'together',
  split: 'chapter',
};

/** A whole number of at least 1, or null for blank or invalid text. */
export function wholeNumber(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}

export function samePick(a: PickItem, b: PickItem): boolean {
  return a.kind === b.kind && (a.kind === 'group' ? a.key === (b as typeof a).key : a.book === (b as typeof a).book);
}

/** Every book the picks cover, each once, in the order picked (each pick's books in Bible order). */
export function coveredBooks(picks: readonly PickItem[]): number[] {
  return streamBooks(picks);
}

/**
 * Turn one single book on or off. From groups this switches to single-book mode, starting from the books the
 * groups cover (so the reader can start from a group and then adjust it).
 */
export function toggleBook(c: GuidedChoices, book: number): GuidedChoices {
  const books = coveredBooks(c.picks);
  const next = books.includes(book) ? books.filter((b) => b !== book) : [...books, book];
  const picks: PickItem[] = next.map((b) => ({ kind: 'book', book: b }));
  return { ...c, picks, manual: picks.length > 0, order: c.order === 'as-picked' && picks.length < 2 ? 'canonical' : c.order };
}

/** Add the pick at the end, or remove it when it is already there. */
export function togglePick(picks: readonly PickItem[], item: PickItem): PickItem[] {
  return picks.some((p) => samePick(p, item)) ? picks.filter((p) => !samePick(p, item)) : [...picks, item];
}

export function pickBooks(item: PickItem): number[] {
  if (item.kind === 'book') return [item.book];
  const g = PLAN_GROUPS.find((x) => x.key === item.key);
  return g ? Array.from({ length: g.to - g.from + 1 }, (_, i) => g.from + i) : [];
}

/** One stream's books: each pick's books in Bible order, picks in the order picked, no book twice. */
function streamBooks(picks: readonly PickItem[]): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const p of picks) for (const b of pickBooks(p)) if (!seen.has(b)) { seen.add(b); out.push(b); }
  return out;
}

/** Books as scope ranges, consecutive books folded together (kept in the given order). */
export function booksToScope(books: readonly number[]): ReadingPlans.ScopeRange[] {
  const out: ReadingPlans.ScopeRange[] = [];
  let from = -1;
  let prev = -1;
  for (const b of books) {
    if (from !== -1 && b === prev + 1) { prev = b; continue; }
    if (from !== -1) out.push(ReadingPlans.booksRange(from, prev));
    from = b;
    prev = b;
  }
  if (from !== -1) out.push(ReadingPlans.booksRange(from, prev));
  return out;
}

export interface StreamPlan {
  /** What each stream reads; a stream's name is its picks' names (the UI names them). */
  streams: { picks: PickItem[]; books: number[] }[];
}

/** Most streams a plan may have (the plan format's track limit). */
export const MAX_STREAMS = 8;

/**
 * The streams "several" would make, or null when only one makes sense: one per pick (2-8 picks, each book in the
 * smallest pick that holds it), or, for a
 * single pick that covers both testaments, the Old and the New Testament.
 */
export function severalStreams(picks: readonly PickItem[], manual = false): StreamPlan | null {
  if (manual) {
    // Single books: the Old and the New Testament books, when there are both.
    const books = streamBooks(picks);
    const ot = books.filter((b) => b <= 39);
    const nt = books.filter((b) => b >= 40);
    if (ot.length === 0 || nt.length === 0) return null;
    return { streams: [{ picks: [{ kind: 'group', key: 'ot' }], books: ot }, { picks: [{ kind: 'group', key: 'nt' }], books: nt }] };
  }
  if (picks.length >= 2 && picks.length <= MAX_STREAMS) {
    // A book is read once, in the stream of the smallest pick that holds it (the earlier pick on a tie): Old
    // Testament + Psalms + New Testament reads the Psalms only in their own stream; Wisdom + Psalms leaves Wisdom
    // without the Psalms; Psalms + "Psalms and Proverbs" leaves the second with Proverbs. A pick left with no books
    // makes no stream.
    const sets = picks.map(pickBooks);
    const owned = sets.map(() => [] as number[]);
    for (let book = 1; book <= 66; book++) {
      let owner = -1;
      sets.forEach((set, i) => {
        if (set.includes(book) && (owner < 0 || set.length < sets[owner].length)) owner = i;
      });
      if (owner >= 0) owned[owner].push(book);
    }
    const streams = picks.flatMap((p, i) => (owned[i].length > 0 ? [{ picks: [p], books: sets[i].filter((b) => owned[i].includes(b)) }] : []));
    return streams.length >= 2 ? { streams } : null;
  }
  if (picks.length === 1) {
    const books = pickBooks(picks[0]);
    const ot = books.filter((b) => b <= 39);
    const nt = books.filter((b) => b >= 40);
    if (ot.length > 0 && nt.length > 0) {
      return { streams: [{ picks: [{ kind: 'group', key: 'ot' }], books: ot }, { picks: [{ kind: 'group', key: 'nt' }], books: nt }] };
    }
  }
  return null;
}

/** The streams the choices make: several when chosen and possible, else one. */
export function streamsOf(c: GuidedChoices): StreamPlan {
  const several = c.streams === 'several' ? severalStreams(c.picks, c.manual) : null;
  return several ?? { streams: [{ picks: c.picks, books: streamBooks(c.picks) }] };
}

export function chapterTotal(books: readonly number[]): number {
  return books.reduce((n, b) => n + ReadingPlans.chapterCount(b), 0);
}

export type GuidedProblem = 'nothingPicked' | 'badDays' | 'badDate' | 'badPerDay' | ReadingPlans.PlanBuildError['code'];

export type GuidedResult =
  | { ok: true; days: ReadingPlans.PlanDay[]; avgMinutes: number; maxMinutes: number; asked: number | null; streamCount: number }
  | { ok: false; problem: GuidedProblem };

/** The core builder spec for the choices (null with a reason when a choice is missing or not valid). */
export function guidedSpec(c: GuidedChoices, today: string): { spec: ReadingPlans.BuilderSpec; asked: number | null } | { problem: GuidedProblem } {
  const plan = streamsOf(c);
  if (plan.streams.every((s) => s.books.length === 0)) return { problem: 'nothingPicked' };
  let pace: ReadingPlans.BuilderPace;
  let asked: number | null = null;
  if (c.length === 'days') {
    const n = wholeNumber(c.days);
    if (n === null) return { problem: 'badDays' };
    pace = { by: 'days', days: n };
    asked = n;
  } else if (c.length === 'endDate') {
    if (!ReadingPlans.isIsoDate(c.endDate) || c.endDate < today) return { problem: 'badDate' };
    pace = { by: 'endDate', startDate: today, endDate: c.endDate };
    asked = ReadingPlans.countReadingDays(today, c.endDate, c.weekdays);
  } else {
    // Chapters a day across all streams: the plan is as long as the chapters need.
    const per = wholeNumber(c.perDay);
    if (per === null) return { problem: 'badPerDay' };
    const chapters = plan.streams.reduce((n, s) => n + chapterTotal(s.books), 0);
    pace = { by: 'days', days: Math.max(1, Math.ceil(chapters / per)) };
  }
  // "As picked" keeps the picks' order; "Bible order" sorts and merges; chronological follows the shipped order.
  const order: ReadingPlans.BuilderOrder = c.order === 'as-picked' ? 'as-listed' : c.order;
  const base = { name: 'plan', order, pace, split: c.split, readingDays: c.weekdays };
  if (plan.streams.length === 1) {
    return { spec: { ...base, scope: booksToScope(plan.streams[0].books) }, asked };
  }
  return {
    spec: {
      ...base,
      scope: [],
      trackMode: c.trackMode,
      evenDays: true,
      tracks: plan.streams.map((s, i) => ({ id: `s${i + 1}`, name: `s${i + 1}`, scope: booksToScope(s.books) })),
    },
    asked,
  };
}

/** Build the plan days for the choices; days carry no track ids (they are ordinary days to edit). */
export function buildGuidedPlan(c: GuidedChoices, today: string): GuidedResult {
  const made = guidedSpec(c, today);
  if ('problem' in made) return { ok: false, problem: made.problem };
  try {
    const built = ReadingPlans.buildPlanDays(made.spec);
    const days = built.map((d) => ({ readings: d.readings.map((r) => ({ start: r.start, end: r.end })) }));
    const perDay = days.map((d) => d.readings.reduce((n, r) => n + ReadingPlans.countVerses(r.start, r.end), 0));
    const total = perDay.reduce((a, b) => a + b, 0);
    return {
      ok: true,
      days,
      avgMinutes: ReadingPlans.estimateMinutes(total / Math.max(1, days.length)),
      maxMinutes: ReadingPlans.estimateMinutes(Math.max(0, ...perDay)),
      asked: made.asked,
      streamCount: made.spec.tracks?.length ?? 1,
    };
  } catch (e) {
    return { ok: false, problem: e instanceof ReadingPlans.PlanBuildError ? e.code : 'invalid_pace' };
  }
}
