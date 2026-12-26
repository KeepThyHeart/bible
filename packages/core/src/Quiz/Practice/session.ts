/**
 * `PracticeSession`: endless practice over a book (or a selection of its passages). One question at a time,
 * cycling through the chosen activities and detail levels, broadest level first: no automatic stepping between
 * levels. A passage is complete when every activity the book supports has been passed there (first try, without
 * studying), at any level.
 */
import { mulberry32, weightedPick } from '../../Exercises/rng';
import type { Rng } from '../../Exercises/rng';
import {
  BlanksRun, OddRun, OrderRun, blankCandidates, defaultOrderMode, makeBlanks, makeOdd, makeOrder, studyRows,
} from './activities';
import type { GenContext, OrderItem, OrderMode, PracticeItem, PracticeRun } from './activities';
import type { PackText } from './packText';
import type { PassMap, PracticeProgressStore } from './progressStore';
import { DIFFICULTY_FIT_BOOST, GAP_ABOVE, MIN_ORDER_ITEMS, ORDER_FROM_START_ENABLED, RECENT_KEYS, WRITE_EVERY } from './rules';
import { ACTIVITY_IDS, DEFAULT_DIFFICULTY, DETAIL_LEVELS } from './types';
import { versesInChapter } from '../../ReadingPlans/versification';
import type { ActivityId, DetailLevel, Difficulty, PracticeBook, PracticePassage, StudyRow, VerseRange } from './types';

export interface SessionOptions {
  book: PracticeBook;
  text: PackText;
  store: PracticeProgressStore;
  passed: PassMap;
  /** Activities and levels to cycle through (Auto: all of them). */
  activities: readonly ActivityId[];
  levels: readonly DetailLevel[];
  /** Fill in the blanks difficulty (default Medium). */
  difficulty?: Difficulty;
  /** Selected passage keys; empty = the whole book. */
  selection: readonly string[];
  seed: number;
  /** Allow "Order from the start" (default {@link ORDER_FROM_START_ENABLED}). */
  orderFromStart?: boolean;
  bookName(book: number): string;
  now?: () => string;
}

/** The activities a book can ever pass: "Different passage" needs two passages. */
export function applicableActivities(book: PracticeBook): ActivityId[] {
  return ACTIVITY_IDS.filter((a) => a !== 'odd' || book.passages.length >= 2);
}

/** Verses in a range, by KJV counts (verse 999 = to the end of the chapter). */
function verseCount(r: VerseRange): number {
  const book = Math.floor(r.start / 1_000_000);
  const c1 = Math.floor(r.start / 1000) % 1000;
  const c2 = Math.floor(r.end / 1000) % 1000;
  let n = 0;
  for (let c = c1; c <= c2; c++) {
    const last = versesInChapter(book, c);
    const from = c === c1 ? r.start % 1000 : 1;
    const to = c === c2 ? Math.min(r.end % 1000, last) : last;
    n += Math.max(0, to - from + 1);
  }
  return n;
}

/**
 * The activities a passage can pass (complete = all of them). "Different passage" needs three verses of the
 * passage, so a passage shorter than that (Psalm 117) is complete without it.
 */
export function passageActivities(book: PracticeBook, passage: VerseRange): ActivityId[] {
  return applicableActivities(book).filter((a) => a !== 'odd' || verseCount(passage) >= 3);
}

export function isComplete(book: PracticeBook, passage: VerseRange, passed: ReadonlySet<ActivityId> | undefined): boolean {
  return !!passed && passageActivities(book, passage).every((a) => passed.has(a));
}

export class PracticeSession {
  readonly book: PracticeBook;
  readonly text: PackText;
  private readonly store: PracticeProgressStore;
  private readonly rng: Rng;
  private readonly now: () => string;
  private readonly bookName: (b: number) => string;
  private readonly passedMap: PassMap;
  private readonly combos: Array<{ activity: ActivityId; level: DetailLevel }>;
  private readonly pool: PracticePassage[];
  readonly difficulty: Difficulty;
  private readonly orderFromStart: boolean;
  private step = 0;
  private recent: string[] = [];
  private lastPassage: string | null = null;
  private run: PracticeRun | null = null;
  private studiedCurrent = false;
  private sinceWrite = 0;
  private orderOverride: OrderMode | null = null;
  private useTitlesPref = true;
  /** Passes made in this session (for the signed-out notice). */
  passes = 0;

  constructor(opts: SessionOptions) {
    this.book = opts.book;
    this.text = opts.text;
    this.store = opts.store;
    this.rng = mulberry32(opts.seed);
    this.now = opts.now ?? (() => new Date().toISOString());
    this.bookName = opts.bookName;
    this.difficulty = opts.difficulty ?? DEFAULT_DIFFICULTY;
    this.orderFromStart = opts.orderFromStart ?? ORDER_FROM_START_ENABLED;
    this.passedMap = new Map([...opts.passed].map(([k, v]) => [k, new Set(v)]));
    const acts = ACTIVITY_IDS.filter((a) => opts.activities.includes(a));
    const levels = DETAIL_LEVELS.filter((l) => opts.levels.includes(l));
    const A = acts.length ? acts : [...ACTIVITY_IDS];
    const L = levels.length ? levels : [...DETAIL_LEVELS];
    this.combos = L.flatMap((level) => A.map((activity) => ({ activity, level })));
    const chosen = new Set(opts.selection);
    const sel = this.book.passages.filter((p) => chosen.has(p.key));
    this.pool = sel.length ? sel : [...this.book.passages];
  }

  /** The current question's run (its item is `run.item`), or null before the first `next()` or when none can be made. */
  get current(): PracticeRun | null {
    return this.run;
  }

  /** The book has titles to show (otherwise verses always stand in). */
  get hasTitles(): boolean {
    return this.book.passages.some((p) => p.title || p.parts.some((x) => x.title));
  }

  /** Titles (true) or stand-in verses (false) on cards. */
  get useTitles(): boolean {
    return this.hasTitles && this.useTitlesPref;
  }

  setUseTitles(on: boolean): void {
    this.useTitlesPref = on;
  }

  get studied(): boolean {
    return this.studiedCurrent;
  }

  /** The current ordering's mode ('gap' = the easier step), or null when the question is not an ordering. */
  get orderMode(): OrderMode | null {
    return this.run instanceof OrderRun ? this.run.mode : null;
  }

  /** The current question is an ordering that can switch between its two modes. */
  get canSwitchOrderMode(): boolean {
    return this.orderFromStart && this.run instanceof OrderRun && this.run.item.cards.length > GAP_ABOVE;
  }

  /** Switch the current ordering between "fill a gap" and "order from the start" (starts that question over). */
  setOrderMode(mode: OrderMode): void {
    if (!this.canSwitchOrderMode) return;
    this.orderOverride = mode;
    if (this.run instanceof OrderRun) this.run = this.makeRun(this.run.item);
  }

  /** Make the next question (replacing the current one). Skipping is just calling this again. */
  next(): PracticeRun | null {
    this.studiedCurrent = false;
    const ctx: GenContext = { book: this.book, text: this.text, bookName: this.bookName, rng: this.rng, difficulty: this.difficulty };
    const recent = new Set(this.recent);
    for (let k = 0; k < this.combos.length; k++) {
      const combo = this.combos[(this.step + k) % this.combos.length]!;
      const item = this.generate(ctx, combo.activity, combo.level, recent);
      if (item) {
        this.step += k + 1;
        this.remember(item);
        this.run = this.makeRun(item);
        return this.run;
      }
    }
    this.step++;
    this.run = null;
    return null;
  }

  /** The Study pop-up's rows for the current question. Opening it means the question no longer counts as a pass. */
  study(): StudyRow[] {
    if (!this.run) return [];
    this.studiedCurrent = true;
    return studyRows(this.run.item, this.book, this.text, this.bookName, this.useTitles);
  }

  /** Activities passed in a passage (union over devices, plus this session). */
  passedIn(passageKey: string): ReadonlySet<ActivityId> {
    return this.passedMap.get(passageKey) ?? new Set();
  }

  /** Every passage with what has been passed there. */
  progress(): Array<{ passage: PracticePassage; passed: ActivityId[]; complete: boolean }> {
    return this.book.passages.map((passage) => {
      const set = this.passedIn(passage.key);
      return { passage, passed: ACTIVITY_IDS.filter((a) => set.has(a)), complete: isComplete(this.book, passage, set) };
    });
  }

  flush(): Promise<void> {
    return this.store.flush();
  }

  // --- internals ---

  private remember(item: PracticeItem): void {
    this.recent.push(item.key);
    if (this.recent.length > RECENT_KEYS) this.recent.shift();
    if (item.passageKey) this.lastPassage = item.passageKey;
  }

  private makeRun(item: PracticeItem): PracticeRun {
    const studied = () => this.studiedCurrent;
    const onPass = (keys: string[]) => this.recordPass(keys, item.activity);
    if (item.activity === 'order') {
      return new OrderRun(item, this.orderModeFor(item), this.rng, studied, onPass);
    }
    if (item.activity === 'odd') return new OddRun(item, studied, onPass);
    return new BlanksRun(item, studied, onPass);
  }

  private orderModeFor(item: OrderItem): OrderMode {
    if (!this.orderFromStart) return 'gap';
    const learned = item.learnedBy.every((k) => this.passedIn(k).has('order'));
    const byDefault = defaultOrderMode(item, learned);
    return item.cards.length > GAP_ABOVE ? this.orderOverride ?? byDefault : byDefault;
  }

  private recordPass(keys: string[], activity: ActivityId): void {
    const at = this.now();
    for (const key of keys) {
      const set = this.passedMap.get(key) ?? new Set<ActivityId>();
      set.add(activity);
      this.passedMap.set(key, set);
      this.store.addPass(this.book.id, key, activity, at);
      this.passes++;
    }
    if (++this.sinceWrite >= WRITE_EVERY) {
      this.sinceWrite = 0;
      void this.flush().catch(() => { /* kept queued; retried at the next flush */ });
    }
  }

  /** Passages with blanks at exactly the chosen difficulty (no widening), by `level:key`. Static per session. */
  private readonly blanksFit = new Map<string, boolean>();

  private fitsDifficulty(ctx: GenContext, level: DetailLevel, p: PracticePassage): boolean {
    const k = `${level}:${p.key}`;
    let hit = this.blanksFit.get(k);
    if (hit === undefined) {
      hit = blankCandidates(ctx, level, p, true).length > 0;
      this.blanksFit.set(k, hit);
    }
    return hit;
  }

  /**
   * Candidate passages for a question, weighted towards ones that still miss this activity, and for Fill in the
   * blanks towards ones that have verses at the chosen difficulty (the others still come up, a level wider).
   */
  private choosePassages(activity: ActivityId, ok: (p: PracticePassage) => boolean, boost?: (p: PracticePassage) => number): PracticePassage[] {
    const cands = this.pool.filter(ok);
    const out: PracticePassage[] = [];
    const weights = cands.map((p) => (this.passedIn(p.key).has(activity) ? 1 : 3) * (p.key === this.lastPassage && cands.length > 1 ? 0.2 : 1)
      * (boost?.(p) ?? 1));
    for (let t = 0; t < 3 && cands.length; t++) {
      const i = weightedPick(weights, this.rng);
      if (i < 0) break;
      out.push(cands[i]!);
      weights[i] = 0;
    }
    return out;
  }

  private generate(ctx: GenContext, activity: ActivityId, level: DetailLevel, recent: ReadonlySet<string>): PracticeItem | null {
    if (activity === 'order' && level === 0) {
      // The selection when it has enough passages to order, else the whole book.
      const list = this.pool.length >= MIN_ORDER_ITEMS ? this.pool : this.book.passages;
      return makeOrder(ctx, 0, list[0]!, list, recent);
    }
    const ok = activity === 'order' && level === 1 ? (p: PracticePassage) => p.parts.length >= MIN_ORDER_ITEMS : () => true;
    const boost = activity === 'blanks' && this.difficulty !== 'hard'
      ? (p: PracticePassage) => (this.fitsDifficulty(ctx, level, p) ? DIFFICULTY_FIT_BOOST : 1) : undefined;
    for (const p of this.choosePassages(activity, ok, boost)) {
      const item = activity === 'order' ? makeOrder(ctx, level, p, this.book.passages, recent)
        : activity === 'odd' ? makeOdd(ctx, level, p, recent)
          : makeBlanks(ctx, level, p, recent);
      if (item) return item;
    }
    return null;
  }
}
