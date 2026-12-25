/**
 * `PracticeService`: what each app's Practice tab talks to. Resolves a book to its installed pack (or to its
 * chapters), lists books and passages with their progress for the location pop-up, keeps the settings and opens
 * sessions. Runs in the renderer on both platforms.
 */
import { standIn } from './activities';
import { collectRatings, genericBook, packBook, rangeLabel, withParagraphParts, withRatings } from './book';
import type { BookRatings } from './book';
import { buildPackText } from './packText';
import type { PackText } from './packText';
import type { DeviceIdPort, PracticeRecordPort, PracticeTextPort } from './ports';
import { PracticeProgressStore } from './progressStore';
import { PracticeSession, isComplete, passageActivities } from './session';
import { ACTIVITY_IDS, DETAIL_LEVELS } from './types';
import type { ActivityId, DetailLevel, Difficulty, PackDef, PracticeBook, PracticeSettings } from './types';

export interface PracticeServiceOptions {
  text: PracticeTextPort;
  records: PracticeRecordPort;
  device: DeviceIdPort;
  /** Localized book name. */
  bookName(book: number): string;
  /** Chapters of a book in the default versification. */
  chapterCount(book: number): number;
  /** Installed packs (from quiz modules), strings in the UI language. Default: none (chapters as passages). */
  loadPacks?: () => Promise<readonly PackDef[]>;
  /** Use unreviewed packs (default true while the feature is behind its flag). */
  showDrafts?: boolean;
}

/** A book in the location pop-up's book list. */
export interface PracticeBookEntry {
  book: number;
  name: string;
  /** The practice book it opens (a pack may cover several books). */
  id: string;
  kind: 'pack' | 'generic';
  passages: number;
  complete: number;
  /** Passages with at least one pass. */
  started: number;
}

/** A passage in the location pop-up. */
export interface PracticePassageEntry {
  key: string;
  /** Chapter/verse reference. */
  ref: string;
  title?: string;
  /** Stand-in verse text (when a translation was given). */
  text?: string;
  passed: ActivityId[];
  /** Activities this book can pass (complete = all of them). */
  applicable: ActivityId[];
  complete: boolean;
}

export interface OpenOptions {
  book: number;
  translation: string;
  /** Passage keys; empty = whole book. */
  selection?: readonly string[];
  activities?: readonly ActivityId[];
  levels?: readonly DetailLevel[];
  /** Fill in the blanks difficulty (default Medium). */
  difficulty?: Difficulty;
  seed?: number;
}

export class PracticeService {
  readonly store: PracticeProgressStore;
  private packs: PracticeBook[] = [];
  private ratings = new Map<number, BookRatings>();
  private loaded = false;

  constructor(private readonly opts: PracticeServiceOptions) {
    this.store = new PracticeProgressStore(opts.records, opts.device);
  }

  /** Reload the installed packs (a failing source leaves chapters as passages for every book). */
  async refreshPacks(): Promise<PracticeBook[]> {
    let defs: readonly PackDef[] = [];
    try {
      defs = (await this.opts.loadPacks?.()) ?? [];
    } catch {
      defs = [];
    }
    const shown = defs.filter((d) => d && !(this.opts.showDrafts === false && d.reviewStatus !== 'approved'));
    // Ratings (well-known verses, no-blank ranges) combine by Bible book across every installed pack, including
    // packs that carry nothing else: those never become a practice book of their own, so they cannot hide a pack
    // with passages, and a book without one keeps its chapters (and its progress id).
    let ratings = new Map<number, BookRatings>();
    try { ratings = collectRatings(shown); } catch { /* malformed: no ratings */ }
    const seen = new Set<number>();
    const out: PracticeBook[] = [];
    for (const def of shown) {
      if (!def.passages?.length || !def.books?.length) continue;
      // One pack per book: the first installed pack that covers a book wins.
      if (def.books.some((b) => seen.has(b))) continue;
      try {
        out.push(withRatings(packBook(def, this.opts.bookName), ratings));
        def.books.forEach((b) => seen.add(b));
      } catch { /* malformed: skipped */ }
    }
    this.packs = out;
    this.ratings = ratings;
    this.loaded = true;
    return out;
  }

  private async ensurePacks(): Promise<void> {
    if (!this.loaded) await this.refreshPacks();
  }

  /** The practice book for a Bible book: the pack covering it, else its chapters. */
  bookFor(book: number): PracticeBook {
    const pack = this.packs.find((p) => p.books.includes(book));
    if (pack) return pack;
    if (!(book >= 1 && book <= 66)) throw new Error(`Unknown practice book: ${book}`);
    return withRatings(genericBook(book, this.opts.bookName(book), this.opts.chapterCount(book)), this.ratings);
  }

  /** The 66 books with their progress. */
  async listBooks(): Promise<PracticeBookEntry[]> {
    await this.refreshPacks();
    const all = await this.store.loadAllPassed();
    const out: PracticeBookEntry[] = [];
    for (let b = 1; b <= 66; b++) {
      const pb = this.bookFor(b);
      const passed = all.get(pb.id);
      out.push({
        book: b,
        name: this.opts.bookName(b),
        id: pb.id,
        kind: pb.kind,
        passages: pb.passages.length,
        complete: pb.passages.filter((p) => isComplete(pb, p, passed?.get(p.key))).length,
        started: pb.passages.filter((p) => (passed?.get(p.key)?.size ?? 0) > 0).length,
      });
    }
    return out;
  }

  private async loadText(pb: PracticeBook, translation: string): Promise<PackText> {
    const books = await Promise.all(pb.books.map((b) => this.opts.text.getBook(translation, b)));
    return buildPackText(pb, translation, books.flat());
  }

  /** The passages of a book with their progress (and stand-in verse text, when `translation` is given). */
  async passages(book: number, translation?: string): Promise<PracticePassageEntry[]> {
    await this.ensurePacks();
    const pb = this.bookFor(book);
    const [passed, text] = await Promise.all([
      this.store.loadPassed(pb.id),
      translation ? this.loadText(pb, translation).catch(() => null) : Promise.resolve(null),
    ]);
    return pb.passages.map((p) => {
      const set = passed.get(p.key);
      const t = text ? standIn(text, p)?.text : undefined;
      return {
        key: p.key,
        ref: rangeLabel(pb, p, this.opts.bookName),
        ...(p.title ? { title: p.title } : {}),
        ...(t ? { text: t } : {}),
        passed: ACTIVITY_IDS.filter((a) => set?.has(a)),
        applicable: passageActivities(pb, p),
        complete: isComplete(pb, p, set),
      };
    });
  }

  loadSettings(): Promise<PracticeSettings> {
    return this.store.loadSettings();
  }

  async saveSettings(s: PracticeSettings): Promise<void> {
    this.store.setSettings(s);
    await this.store.flush().catch(() => { /* retried at the next flush */ });
  }

  async open(o: OpenOptions): Promise<PracticeSession> {
    await this.ensurePacks();
    const base = this.bookFor(o.book);
    const [passed, text0] = await Promise.all([this.store.loadPassed(base.id), this.loadText(base, o.translation)]);
    if (text0.verses.length === 0) throw new Error(`No text for ${base.title} in ${o.translation}`);
    const pb = withParagraphParts(base, text0);
    const text = pb === base ? text0 : buildPackText(pb, o.translation, [...text0.verses]);
    return new PracticeSession({
      book: pb, text, store: this.store, passed,
      activities: o.activities ?? ACTIVITY_IDS,
      levels: o.levels ?? DETAIL_LEVELS,
      ...(o.difficulty ? { difficulty: o.difficulty } : {}),
      selection: o.selection ?? [],
      seed: o.seed ?? (Date.now() >>> 0),
      bookName: this.opts.bookName,
    });
  }
}
