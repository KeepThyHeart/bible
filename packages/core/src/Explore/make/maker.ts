/**
 * The state every maker of one section run shares (design-content.md section 2, "Every maker"): which verses, lines
 * and answers were used, the caps on them, the rng, and the builders of choice questions. The makers themselves are
 * functions in blanks.ts, slips.ts, topic.ts, furthest.ts, order.ts, list.ts, choice.ts and gap.ts that take a `Maker`.
 *
 * Question ids: `blanks.1008022.tap.2`, `blanks.1008022.none`, `slips.1012003.1`, `topic.t01.1001002`,
 * `furthest.1001003-1001004-1001006-1007002`, `order.e02-e07-e11`, `verse_order.1008004-1008006-...`,
 * `who_said.s1009013`, `place.1008004`, `sort.list.e01-e04-...`, `number.1006015.n-50`. `absorb` reads them back, so a later step (or a review)
 * of the same section starts with the counts the earlier ones left. Ids of makers that no longer exist are ignored.
 */
import { mulberry32, shuffled } from '../../Exercises/rng';
import type { Rng } from '../../Exercises/rng';
import type { CatalogEntry, ExploreQuote, ListItem } from '../content';
import type { ChoicePlay, RichText, ShownVerse } from '../play';
import { rangesContain } from '../ranges';
import type { VerseRange } from '../types';
import type { MakeEnv, MakerName } from './env';
import { fullLabel } from '../../Quiz/Practice/book';
import { Lexicon, fold, formsFor, hash3, hits as formHits } from './lex';
import type { FormHit } from './lex';
import { bare, capFirst } from './rich';
import type { Verse, VerseStore } from './rich';
import { countWords, one } from './shared';
import { hasGluedWords, vocabulary } from './glue';

export interface Opt { text: string; rich?: RichText; /** `topic`: the reference printed before the choice. */ ref?: string }

/** A list line with its words. */
export type Line = ListItem & { text: string };

export interface MakerOptions {
  seed: number;
  /** Ids of questions already made in this section (earlier steps, earlier runs): their counts carry over. */
  exclude?: Iterable<string>;
  /** The harder forms (reviews, replays, returned questions). */
  harder?: boolean;
  /** Section reviews: only the third of the verses, lines and entries whose id hashes to this. */
  part?: 0 | 1 | 2;
  /** Verses of the official version (`env.fill`); omitted when it is the open version's store. */
  fillStore?: VerseStore;
  /** `blanks` takes verses with weight-3 names first (the names recipe). */
  namesFirst?: boolean;
}

/** Where the words of a blank, slip or number come from: the official version, or the open one when that is not at hand. */
export interface Source { verse: Verse; label: string; official: boolean }

/** What is worked out from every verse of a store, kept until more verses are loaded (a run builds many makers). */
interface Facts { n: number; glued?: ReadonlySet<number>; names?: ReadonlySet<string> }
const factsOf = new WeakMap<VerseStore, Facts>();
function facts(store: VerseStore): Facts {
  const n = store.size;
  let f = factsOf.get(store);
  if (!f || f.n !== n) factsOf.set(store, (f = { n }));
  return f;
}

function gluedOf(store: VerseStore): ReadonlySet<number> {
  const f = facts(store);
  if (f.glued) return f.glued;
  const every = store.all(), known = vocabulary(every);
  return (f.glued = new Set(every.filter((v) => hasGluedWords(v, known)).map((v) => v.id)));
}

function namesOf(store: VerseStore, small: ReadonlySet<string>): ReadonlySet<string> {
  const f = facts(store);
  if (f.names) return f.names;
  const names = new Set<string>(), lower = new Set<string>();
  for (const v of store.all()) {
    const ws = v.text.split(/\s+/);
    ws.forEach((w, i) => {
      const core = bare(w);
      if (/^\p{Ll}/u.test(core)) lower.add(fold(core));
      else if (i > 0 && /[\p{L}\p{N}]$/u.test(ws[i - 1]!) && /^\p{Lu}/u.test(core) && !small.has(fold(core))) names.add(fold(core));
    });
  }
  for (const w of lower) names.delete(w);
  return (f.names = names);
}

/** More verses than this, and the passage is an overview. */
const LONG_PASSAGE = 150;

export class Maker {
  readonly rng: Rng;
  readonly lx: Lexicon;
  readonly verses: Verse[];
  readonly byId: Map<number, Verse>;
  readonly list: Line[];
  readonly kind: 'events' | 'thoughts';
  readonly entries: CatalogEntry[];
  readonly numbers: CatalogEntry[];
  readonly quotes: ExploreQuote[];
  readonly uuid: string;
  readonly harder: boolean;
  readonly part?: 0 | 1 | 2;
  /** True when the version has no rows in the catalog at all but has its language: entries try every known form. */
  readonly tryAll: boolean;
  readonly maxShown: number;
  readonly maxEvent: number;
  readonly maxAnswer: number;
  readonly anchors: Map<string, Verse | undefined>;
  readonly noBlank: readonly VerseRange[];
  readonly noPlace: readonly VerseRange[];
  readonly noOrder: readonly VerseRange[];
  /** Verses printed as context in this step: not asked in the same step. */
  stepContext = new Set<number>();
  /** Verses this step prints whole among verses to order: no question whose answer stands in them. */
  stepPrinted = new Set<number>();
  /** Verses the step's written questions teach: no topic on them. */
  told: readonly VerseRange[] = [];
  /** Verses `blanks` leaves out in this step. */
  noAsk = new Set<number>();
  /** Verses filled in so far in this section, and whether a verse much like one of them is left out (see `repeats`). */
  readonly filled: number[] = [];
  noRepeat = false;
  /** Each verse is filled in once. */
  once = false;
  /** Numbers the step's title tells: not asked in it. */
  titleNumbers: ReadonlySet<number> = new Set();
  /** Verses with words run together at a supplied span: no text maker uses them. */
  readonly glued: ReadonlySet<number>;
  /** The same for the official version's text. */
  readonly gluedFill: ReadonlySet<number>;

  /** Rebuilding a question from its id: the number or topic it was made on, the blanks or slips variant (the makers take only that one). */
  want?: { number?: string; variant?: number; topic?: { key: string; verse: number } };
  /** The store of the official version (the open one's when they are the same). */
  readonly fillStore: VerseStore;
  readonly namesFirst: boolean;
  /** Verse sets of the `verse_order` questions made so far in this section. */
  readonly sets: number[][] = [];
  /** Verse sets of the `order` questions that showed the verses of their lines. */
  readonly listSets: number[][] = [];

  used = new Set<string>();
  shown = new Map<number, number>();
  answers = new Map<string, number>();
  events = new Map<string, number>();
  stepShown = new Map<number, number>();
  stepAnswers = new Set<string>();
  stepEvents = new Set<string>();

  constructor(readonly env: MakeEnv, readonly store: VerseStore, o: MakerOptions) {
    this.rng = mulberry32(o.seed);
    this.lx = new Lexicon(env.smallWords);
    this.harder = !!o.harder;
    this.part = o.part;
    this.fillStore = o.fillStore ?? store;
    this.namesFirst = !!o.namesFirst;
    this.uuid = env.bibleUuid;
    this.verses = store.list(env.section.ranges);
    this.byId = new Map(this.verses.map((v) => [v.id, v]));
    this.noBlank = env.section.noBlank ?? [];
    this.noPlace = env.section.noPlace ?? [];
    // A line whose place cannot be told for sure takes its verses with it.
    this.noOrder = [...(env.section.noOrder ?? []), ...(env.list?.items ?? []).filter((e) => e.unordered).map((e) => ({ start: e.verseStart, end: e.verseEnd }))];
    // The vocabulary is every verse the store holds (the whole badge once `prepare` ran), not this section's alone.
    this.glued = gluedOf(store);
    this.gluedFill = env.fill && this.fillStore !== store ? gluedOf(this.fillStore) : this.glued;
    const items = env.list?.items ?? [];
    // A list is used only when every line has words in the language asked.
    this.list = items.every((i) => !!i.text?.trim()) ? (items as Line[]) : [];
    this.kind = env.list?.type ?? 'events';
    const all = env.catalog?.entries ?? [];
    this.entries = all.filter((e) => e.type !== 'number');
    this.numbers = all.filter((e) => e.type === 'number' && typeof e.value === 'number');
    this.quotes = [...(env.quotes ?? []), ...(env.catalog?.quotes ?? []).filter((q) => !(env.quotes ?? []).some((x) => x.verseId === q.verseId))];
    this.tryAll = !!env.formsFallback && !all.some((e) => this.uuid in e.forms);
    this.maxShown = Math.max(3, Math.ceil(110 / Math.max(1, this.verses.length)));
    this.maxEvent = Math.max(4, Math.ceil(36 / Math.max(1, this.list.length)));
    this.maxAnswer = this.verses.length < 25 ? 3 : 2;
    this.anchors = new Map(this.list.map((e) => [e.key, this.anchor(e)]));
    for (const id of o.exclude ?? []) this.absorb(id);
  }

  /** Names of the text the blanks and slips are asked from (folded): capital inside a sentence, never seen in lower case. */
  get names(): ReadonlySet<string> { return namesOf(this.fillStore, this.lx.small); }

  // ---- section helpers ----
  /** The ranges a step asks about; empty = the whole passage. */
  range(r: readonly VerseRange[]): readonly VerseRange[] { return r.length ? r : this.env.section.ranges; }
  /** A verse may be shown again: under the section's cap and not twice in this step. */
  room(id: number): boolean { return (this.shown.get(id) ?? 0) < this.maxShown && (this.stepShown.get(id) ?? 0) < 2; }
  pickable(id: number): boolean { return !rangesContain(this.noBlank, id) && !this.glued.has(id); }
  /** `pickable` for a verse as `source` gives it. */
  pickableIn(src: Source): boolean { return !rangesContain(this.noBlank, src.verse.id) && !(src.official ? this.gluedFill : this.glued).has(src.verse.id); }
  inPart(key: string | number): boolean { return this.part === undefined || hash3(key) === this.part; }
  in(range: readonly VerseRange[]): Verse[] {
    const all = this.verses.filter((v) => rangesContain(range, v.id));
    if (!this.long) return all;
    const main = all.filter((v) => this.main.has(v.id));
    return main.length >= 6 ? main : all;
  }
  /** An overview of many chapters asks only about the verses its list, topics and key verses name, not about any verse in them. */
  private get long(): boolean { return this.verses.length > LONG_PASSAGE; }
  private get main(): ReadonlySet<number> {
    if (!this._main) {
      const ranges = [...this.list.map((e) => ({ start: e.verseStart, end: e.verseEnd })), ...this.env.section.keyVerses];
      this._main = new Set([...(this.env.topics ?? []).flatMap((t) => t.verses), ...this.verses.filter((v) => rangesContain(ranges, v.id)).map((v) => v.id)]);
    }
    return this._main;
  }
  private _main?: ReadonlySet<number>;
  /** In a long passage: how near a verse lies to one filled in already, in steps of ten verses (far ones come first). */
  crowd(id: number): number {
    if (!this.long || !this.filled.length) return 0;
    return -Math.min(20, Math.floor(Math.min(...this.filled.map((f) => Math.abs(this.index(f) - this.index(id)))) / 10));
  }
  index(id: number): number { return this.verses.findIndex((v) => v.id === id); }
  prompt(id: string): string | undefined { return this.env.prompts(id); }

  /** Verses fit to be shown, least shown first. */
  pool(range: readonly VerseRange[], maker: string, min = 7): Verse[] {
    return shuffled(this.in(range), this.rng)
      .filter((v) => this.pickable(v.id) && this.inPart(v.id) && this.countWords(v.text) >= min && !this.used.has(`${maker}:${v.id}`) && (this.shown.get(v.id) ?? 0) < this.maxShown && (this.stepShown.get(v.id) ?? 0) < 2)
      .sort((a, b) => ((this.stepShown.get(a.id) ?? 0) - (this.stepShown.get(b.id) ?? 0)) || ((this.shown.get(a.id) ?? 0) - (this.shown.get(b.id) ?? 0)));
  }
  /** Most of the words this verse would ask were asked in one verse before: light and darkness, day and night, and again. */
  repeats(id: number): boolean {
    const marks = this.env.fill?.blanks.verses ?? {};
    const of = (v: number) => new Set((marks[v] ?? []).filter((k) => k.weight > 1).map((k) => fold(k.word).replace(/s$/, '')).filter((w) => w !== 'god' && w !== 'lord'));
    const mine = of(id);
    return mine.size > 1 && this.filled.some((v) => { const o = of(v); return [...mine].filter((w) => o.has(w)).length >= mine.size * 0.6; });
  }
  countWords(s: string): number { return countWords(s); }
  saw(id: number, maker: string): void {
    this.used.add(`${maker}:${id}`);
    this.shown.set(id, (this.shown.get(id) ?? 0) + 1);
    this.stepShown.set(id, (this.stepShown.get(id) ?? 0) + 1);
  }
  startStep(): void { this.stepShown = new Map(); this.stepAnswers = new Set(); this.stepEvents = new Set(); this.stepContext = new Set(); this.stepPrinted = new Set(); }

  // ---- catalog ----
  root(e: { key: string; same?: string }): string { return e.same ?? e.key; }
  entry(key: string): CatalogEntry | undefined { return this.entries.find((e) => e.key === key); }
  formsOf(e: CatalogEntry): string[] { return formsFor(e, this.uuid, this.tryAll); }
  hits(e: CatalogEntry, text: string): FormHit[] { return formHits(e, text, this.uuid, this.tryAll); }

  // ---- list ----
  anchor(e: Line): Verse | undefined {
    const vs = this.verses.filter((v) => v.id >= e.verseStart && v.id <= e.verseEnd);
    const w = this.lx.content(e.text).map((x) => x.replace(/(ing|ed|es|s)$/, ''));
    return vs.map((v, i) => ({ v, n: w.filter((x) => this.lx.content(v.text).some((y) => y.startsWith(x))).length - i * 0.1 })).sort((a, b) => b.n - a.n)[0]?.v;
  }
  anchorId(e: Line): number { return this.anchors.get(e.key)?.id ?? e.verseStart; }
  apart(a: Line, b: Line): boolean { return a.verseEnd < b.verseStart || b.verseEnd < a.verseStart; }
  ordered(): Line[] { return this.list.filter((e) => !e.unordered); }

  // ---- ids read back ----
  /** Counts a question id of this section made earlier. Ids of removed makers and unknown ids are ignored. */
  absorb(id: string): void {
    const [maker, a, b, c] = id.split('.') as [string, string | undefined, string | undefined, string | undefined];
    const verse = (s?: string) => (s && /^\d+$/.test(s) ? Number(s) : undefined);
    const bump = <K>(m: Map<K, number>, k: K, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
    const sawVerse = (v: number | undefined, m: string) => { if (v !== undefined) { this.used.add(`${m}:${v}`); bump(this.shown, v); } };
    switch (maker as MakerName) {
      case 'blanks': {
        const v = verse(a);
        if (v === undefined) break;
        this.filled.push(v);
        if ((b === 'tap' || b === 'more') && /^[123]$/.test(c ?? '')) { this.used.add(`blanks-${b}:${v}:${c}`); bump(this.shown, v); } else if (b === 'none' || b === 'verse') { this.used.add(`blanks-${b}:${v}`); bump(this.shown, v); }
        break;
      }
      case 'slips': { const v = verse(a); if (v !== undefined && /^[12]$/.test(b ?? '')) { this.used.add(`slips:${v}:${b}`); bump(this.shown, v); } break; }
      case 'topic': { const v = verse(b); if (a && v !== undefined) { this.used.add(`topic:${a}.${v}`); bump(this.answers, `topic:${a}`); bump(this.shown, v); } break; }
      case 'furthest': {
        const ids = (a ?? '').split('-').map(Number);
        if (ids.length === 4 && ids.every((x) => Number.isInteger(x) && x > 0)) { this.used.add(`furthest:${ids.slice(0, 3).join('-')}`); ids.forEach((x) => bump(this.shown, x, 0.5)); }
        break;
      }
      case 'number': sawVerse(verse(a), 'number'); if (b) bump(this.answers, b); break;
      case 'place': sawVerse(verse(a), 'place'); break;
      case 'who_said': if (a) { const q = this.quotes.find((x) => x.key === a); this.used.add('who_said'); this.used.add(`who:${q?.verseId}`); if (q) { bump(this.answers, `said:${q.speaker}`); bump(this.shown, q.verseId); } } break;
      case 'verse_order': {
        const ids = (a ?? '').split('-').map(verse).filter((x): x is number => x !== undefined);
        if (ids.length >= 3) { this.sets.push(ids); for (const v of ids) bump(this.shown, v, 0); }
        break;
      }
      case 'sort': {
        if (!a || !b) break;
        this.used.add(`sort:${a}.${b}`);
        for (const k of b.split('-')) if (a === 'list') bump(this.events, k, 0.5); else if (a === 'verses') bump(this.shown, Number(k));
        break;
      }
      case 'part': if (a) { this.used.add(`part:${a}`); bump(this.events, a, 0.5); const g = this.list.find((e) => e.key === a)?.group; if (g) bump(this.answers, `part:${g}`); } break;
      case 'order': {
        const keys = (a ?? '').split('-'), lines = keys.map((k) => this.list.find((e) => e.key === k));
        for (const k of keys) bump(this.events, k, 0.5);
        if (a) this.used.add(`order:${keys.join()}`);
        if (lines.every((e) => e && e.verseStart === e.verseEnd)) this.listSets.push(lines.map((e) => e!.verseStart));
        break;
      }
      default: break;
    }
  }

  // ---- where words come from ----
  get label(): string { return this.env.versionLabel ?? this.env.translation; }
  /** The verse as `blanks`, `slips` and `number` ask it: the official version's text when it has the verse, else the open version's. */
  source(id: number): Source | undefined {
    const f = this.env.fill ? this.fillStore.get(id) : undefined;
    if (f) return { verse: f, label: this.env.fill!.label, official: true };
    const v = this.byId.get(id) ?? this.store.get(id);
    return v ? { verse: v, label: this.label, official: false } : undefined;
  }
  /** "Genesis 1:1, KJV". */
  refOf(id: number, label: string = this.label): string { return `${fullLabel(one(id), (b) => (this.env.bookName ? this.env.bookName(b) : String(b)))}, ${label}`; }
  bookName(b: number): string { return this.env.bookName ? this.env.bookName(b) : String(b); }

  // ---- question builders ----
  /**
   * A choice question: right and wrong choices shuffled; null when the prompt has no text in the language or two
   * choices read the same.
   */
  choice(o: {
    maker: MakerName; kind?: ChoicePlay['kind']; tier: number; prompt: string; id: string; verses: number[];
    right: Opt; wrong: Opt[]; passage?: RichText; show?: ShownVerse[]; typed?: string[]; capitalize?: boolean; topic?: string; why?: string;
  }): ChoicePlay | null {
    const ask = this.prompt(o.prompt);
    if (!ask) return null;
    const cap = (x: Opt): Opt => (o.capitalize ? { text: capFirst([{ t: x.text }])[0]!.t, ...(x.rich ? { rich: capFirst(x.rich) } : {}) } : x);
    const all = [cap(o.right), ...o.wrong.map(cap)];
    if (new Set(all.map((x) => fold(x.text))).size !== all.length || all.some((x) => !x.text.trim())) return null;
    const order = shuffled(all.map((_, i) => i), this.rng);
    const choices = order.map((i) => all[i]!);
    const rich = choices.some((c) => c.rich);
    const typed = o.typed && o.typed.length > 0 && this.harder;
    return {
      id: o.id, kind: o.kind ?? 'choice', form: 'choice', tier: o.tier, maker: o.maker, prompt: o.prompt,
      verses: o.verses.map(one), ask, choices: choices.map((c) => c.text), correct: order.indexOf(0),
      ...(rich ? { choicesRich: choices.map((c) => c.rich ?? [{ t: c.text }]) } : {}),
      ...(choices.every((c) => c.ref) ? { choiceRefs: choices.map((c) => c.ref!) } : {}),
      ...(o.topic ? { topic: o.topic } : {}),
      ...(o.why ? { why: o.why } : {}),
      ...(o.passage ? { passage: o.passage } : {}),
      ...(o.show ? { show: o.show } : {}),
      ...(typed ? { mode: 'typed' as const, typed: o.typed, harder: true } : this.harder ? { harder: true } : {}),
    };
  }
}
