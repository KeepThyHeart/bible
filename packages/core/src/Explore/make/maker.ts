/**
 * The state every maker of one section run shares (design-content.md section 2, "Every maker"): which verses, lines
 * and answers were used, the caps on them, the rng, and the builders of choice questions. Ported from `Maker` in
 * `round2/lib/makers.mjs`. The makers themselves are functions in gap.ts, list.ts, next.ts, pieces.ts, blanks.ts,
 * choice.ts and order.ts that take a `Maker`.
 *
 * Question ids: `name.1008004.ararat`, `number.1006015.n-50`, `next.1008004`, `tells.e11`, `which_verse.e11`,
 * `after.e11`, `before.e11`, `first.e03`, `last.e19`, `order.e02-e07-e11-e19`, `blanks.1008022.letters`,
 * `pieces.1008004`, `place.1008004`, `who_said.s1009013`, `verse_order.1008004-1008006-...`, `odd.flood.1004001`.
 * `absorb` reads them back, so a later step (or a review) of the same section starts with the counts the earlier
 * ones left.
 */
import { mulberry32, shuffled } from '../../Exercises/rng';
import type { Rng } from '../../Exercises/rng';
import type { CatalogEntry, ExploreQuote, ListItem } from '../content';
import type { ChoicePlay, RichText, ShownVerse } from '../play';
import { rangesContain } from '../ranges';
import type { VerseRange } from '../types';
import type { MakeEnv, MakerName } from './env';
import { Lexicon, fold, formsFor, hash3, hits as formHits } from './lex';
import type { FormHit } from './lex';
import { capFirst } from './rich';
import type { Verse, VerseStore } from './rich';
import { countWords, one } from './shared';
import { hasGluedWords, vocabulary } from './glue';

export interface Opt { text: string; rich?: RichText }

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
}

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
  /** Verses with words run together at a supplied span: no text maker uses them. */
  readonly glued: ReadonlySet<number>;

  /** Rebuilding a question from its id: the entry, number or line it was made on (the makers take only that one). */
  want?: { entry?: string; number?: string; line?: string };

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
    this.uuid = env.bibleUuid;
    this.verses = store.list(env.section.ranges);
    this.byId = new Map(this.verses.map((v) => [v.id, v]));
    this.noBlank = env.section.noBlank ?? [];
    this.noPlace = env.section.noPlace ?? [];
    // The vocabulary is every verse the store holds (the whole badge once `prepare` ran), not this section's alone.
    const every = store.all();
    const known = vocabulary(every);
    this.glued = new Set(every.filter((v) => hasGluedWords(v, known)).map((v) => v.id));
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

  // ---- section helpers ----
  /** The ranges a step asks about; empty = the whole passage. */
  range(r: readonly VerseRange[]): readonly VerseRange[] { return r.length ? r : this.env.section.ranges; }
  /** A verse may be shown again: under the section's cap and not twice in this step. */
  room(id: number): boolean { return (this.shown.get(id) ?? 0) < this.maxShown && (this.stepShown.get(id) ?? 0) < 2; }
  pickable(id: number): boolean { return !rangesContain(this.noBlank, id) && !this.glued.has(id); }
  inPart(key: string | number): boolean { return this.part === undefined || hash3(key) === this.part; }
  in(range: readonly VerseRange[]): Verse[] { return this.verses.filter((v) => rangesContain(range, v.id)); }
  index(id: number): number { return this.verses.findIndex((v) => v.id === id); }
  prompt(id: string): string | undefined { return this.env.prompts(id); }

  /** Verses fit to be shown, least shown first. */
  pool(range: readonly VerseRange[], maker: string, min = 7): Verse[] {
    return shuffled(this.in(range), this.rng)
      .filter((v) => this.pickable(v.id) && this.inPart(v.id) && this.countWords(v.text) >= min && !this.used.has(`${maker}:${v.id}`) && (this.shown.get(v.id) ?? 0) < this.maxShown && (this.stepShown.get(v.id) ?? 0) < 2)
      .sort((a, b) => ((this.stepShown.get(a.id) ?? 0) - (this.stepShown.get(b.id) ?? 0)) || ((this.shown.get(a.id) ?? 0) - (this.shown.get(b.id) ?? 0)));
  }
  countWords(s: string): number { return countWords(s); }
  saw(id: number, maker: string): void {
    this.used.add(`${maker}:${id}`);
    this.shown.set(id, (this.shown.get(id) ?? 0) + 1);
    this.stepShown.set(id, (this.stepShown.get(id) ?? 0) + 1);
  }
  startStep(): void { this.stepShown = new Map(); this.stepAnswers = new Set(); this.stepEvents = new Set(); }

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
  /** Counts a question id of this section made earlier. Unknown ids are ignored. */
  absorb(id: string): void {
    const [maker, a, b] = id.split('.') as [string, string | undefined, string | undefined];
    const verse = (s?: string) => (s && /^\d+$/.test(s) ? Number(s) : undefined);
    const bump = <K>(m: Map<K, number>, k: K, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
    const sawVerse = (v: number | undefined, m: string) => { if (v !== undefined) { this.used.add(`${m}:${v}`); bump(this.shown, v); } };
    switch (maker as MakerName) {
      case 'name': { sawVerse(verse(a), 'name'); const e = b ? this.entry(b) : undefined; if (e) bump(this.answers, this.root(e)); else if (b) bump(this.answers, b); break; }
      case 'number': sawVerse(verse(a), 'number'); if (b) bump(this.answers, b); break;
      case 'next': { const v = verse(a); sawVerse(v, 'next'); const i = v === undefined ? -1 : this.index(v); const r = this.verses[i + 1]; if (r) this.used.add(`next-right:${r.id}`); break; }
      case 'blanks': { const v = verse(a); if (v !== undefined) { this.used.add(`blanks-${b}:${v}`); bump(this.shown, v); } break; }
      case 'pieces': case 'place': sawVerse(verse(a), maker); break;
      case 'who_said': if (a) { const q = this.quotes.find((x) => x.key === a); this.used.add('who_said'); this.used.add(`who:${q?.verseId}`); if (q) { bump(this.answers, `said:${q.speaker}`); bump(this.shown, q.verseId); } } break;
      case 'verse_order': for (const part of (a ?? '').split('-')) { const v = verse(part); if (v !== undefined) { this.used.add(`vo:${v}`); bump(this.shown, v, 0); } } break;
      case 'odd': this.used.add('odd'); break;
      case 'tells': case 'which_verse': if (a) { this.used.add(`${maker}:${a}`); bump(this.events, a); const x = this.anchors.get(a); if (x) bump(this.shown, x.id); } break;
      case 'after': case 'before': {
        if (!a) break;
        this.used.add(`${maker}:${a}`); bump(this.events, a);
        const list = this.ordered(), i = list.findIndex((e) => e.key === a);
        if (i >= 0) this.used.add(b === 'two' ? `pair2:${i}` : `pair:${maker === 'after' ? i : i - 1}`);
        break;
      }
      case 'first': case 'last': if (a) { this.used.add(`${maker}:${a}`); bump(this.events, a); bump(this.answers, 'ends'); } break;
      case 'order': for (const k of (a ?? '').split('-')) bump(this.events, k, 0.5); if (a) this.used.add(`order:${a.split('-').join()}`); break;
      default: break;
    }
  }
  // ---- list subjects ----
  subject(range: readonly VerseRange[], maker: string): Line[] {
    return shuffled(this.list.filter((e) => { const a = this.anchors.get(e.key); return a && rangesContain(range, a.id) && this.inPart(e.key); }), this.rng)
      .filter((e) => !this.used.has(`${maker}:${e.key}`) && !this.stepEvents.has(e.key) && (this.events.get(e.key) ?? 0) < this.maxEvent)
      .sort((a, b) => (this.events.get(a.key) ?? 0) - (this.events.get(b.key) ?? 0));
  }
  took(e: Line, maker: string): void {
    this.used.add(`${maker}:${e.key}`); this.stepEvents.add(e.key); this.events.set(e.key, (this.events.get(e.key) ?? 0) + 1);
  }
  /** Other lines, nearest in the list first (they are the tempting ones). In the harder form only the four nearest are kept. */
  neighbors(e: Line, ok: (x: Line) => boolean = () => true): Line[] {
    const i = this.list.indexOf(e);
    const noise = this.harder ? 0 : 3;
    const sorted = this.list.map((x, k) => ({ x, d: Math.abs(k - i) + this.rng() * noise })).filter((y) => y.x !== e && ok(y.x)).sort((a, b) => a.d - b.d).map((y) => y.x);
    return sorted;
  }

  // ---- question builders ----
  /** `n` wrong choices out of the candidates (nearest first); in the harder form, 3 of the four nearest. */
  pick<T>(near: readonly T[], n = 3): T[] {
    if (!this.harder) return near.slice(0, n);
    return shuffled(near.slice(0, n + 1), this.rng).slice(0, n);
  }

  /**
   * A choice question: right and wrong choices shuffled; null when the prompt has no text in the language or two
   * choices read the same.
   */
  choice(o: {
    maker: MakerName; kind?: ChoicePlay['kind']; tier: number; prompt: string; id: string; verses: number[];
    right: Opt; wrong: Opt[]; passage?: RichText; show?: ShownVerse[]; typed?: string[]; capitalize?: boolean;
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
      ...(o.passage ? { passage: o.passage } : {}),
      ...(o.show ? { show: o.show } : {}),
      ...(typed ? { mode: 'typed' as const, typed: o.typed, harder: true } : this.harder ? { harder: true } : {}),
    };
  }
}
