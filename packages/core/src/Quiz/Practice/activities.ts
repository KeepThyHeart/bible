/**
 * The three activities: item generation (pure, deterministic for an rng) and the per-item runs that hold the
 * user's progress through one question (picks, arrangement, filled blanks) and decide what counts as a pass.
 * A pass needs a first try without studying; a run reports passes through `onPass`.
 */
import { shuffled, weightedPick } from '../../Exercises/rng';
import type { Rng } from '../../Exercises/rng';
import { fullLabel, rangeLabel } from './book';
import type { PackText } from './packText';
import { BLANKS, CURATED_WEIGHT, DISTRACTORS, EASY_FAME, FAME_WEIGHT, GAP_ABOVE, MEDIUM_FAME, MIN_ORDER_ITEMS, NEXT_CHOICES, ODD_FLOOR, ODD_NEAREST } from './rules';
import { phrases, tokens, wordKey } from './textSplit';
import type { ActivityId, DetailLevel, Difficulty, PracticeBook, PracticePassage, Prompt, StudyRow, VerseRange } from './types';

export interface GenContext {
  book: PracticeBook;
  text: PackText;
  bookName(book: number): string;
  rng: Rng;
  /** Fill in the blanks difficulty (default Medium). */
  difficulty?: Difficulty;
}

interface ItemBase {
  activity: ActivityId;
  level: DetailLevel;
  /** Deterministic; used to avoid repeats. */
  key: string;
  /** The passage the question is about (null for a whole-book ordering). */
  passageKey: string | null;
  prompt: Prompt;
  /** For "Show in reader". */
  verseIds: number[];
}

/** A card of an ordering: a passage, a part or a phrase. */
export interface OrderCard {
  /** Stand-in text: a summary verse, or the phrase. */
  text: string;
  /** Translated title, when there is one. */
  title?: string;
  /** Chapter/verse reference ('' for phrases). */
  ref: string;
  /** The passage a right placement passes (whole-book orderings: the card's own passage). */
  passageKey: string;
}

export interface OrderItem extends ItemBase {
  activity: 'order';
  /** In the right order. */
  cards: OrderCard[];
  /** What the cards are, for the "Which ... comes next?" prompt. */
  unit: 'passage' | 'part' | 'phrase';
  /** The book title, the passage reference or the verse reference. */
  scope: string;
  /** Passage keys whose `order` pass makes the list "learned" (then it starts with "Order from the start"). */
  learnedBy: string[];
  /** Phrases: the verse's chapter/verse reference and whole text (for Study). */
  verse?: StudyRow;
}

export interface OddOption {
  text: string;
  /** Shown after answering. */
  ref: string;
  odd: boolean;
}

export interface OddItem extends ItemBase {
  activity: 'odd';
  options: OddOption[];
  /** Reference of the three's passage, and of the odd verse's passage. */
  passageRef: string;
  oddRef: string;
  oddPassageRef: string;
}

export type BlankToken = { text: string } | { blank: number };

export interface BlanksItem extends ItemBase {
  activity: 'blanks';
  ref: string;
  /** The verse text, with blanks. */
  tokens: BlankToken[];
  /** The hidden words, by blank. */
  answers: string[];
  /** The word bank: the answers plus distractors, shuffled. */
  bank: string[];
  fullText: string;
}

export type PracticeItem = OrderItem | OddItem | BlanksItem;

// ---------------------------------------------------------------------------------------------------------------
// Helpers

/** Index of a verse in `[from, to)` by weight; -1 when none is usable. */
function pickVerse(text: PackText, from: number, to: number, rng: Rng, avoid?: (i: number) => boolean, boost?: (i: number) => number): number {
  const w: number[] = [];
  for (let i = from; i < to; i++) w.push(avoid?.(i) ? 0 : text.weight(i) * (boost?.(i) ?? 1));
  const p = weightedPick(w, rng);
  return p < 0 ? -1 : from + p;
}

/** The stand-in text of a passage or part: its summary verse, else its first usable verse, else its first verse. */
export function standIn(text: PackText, r: VerseRange & { summary?: VerseRange }): { text: string; range: VerseRange } | null {
  if (r.summary) {
    const t = text.textOf(r.summary);
    if (t) return { text: t, range: r.summary };
  }
  const [a, b] = text.rangeOf(r);
  if (a >= b) return null;
  let i = a;
  while (i < b && !text.usable(i)) i++;
  if (i >= b) i = a;
  const v = text.verses[i]!;
  return { text: v.text, range: { start: v.id, end: v.id } };
}

const passageOf = (book: PracticeBook, key: string | null): PracticePassage | undefined =>
  key ? book.passages.find((p) => p.key === key) : undefined;

// ---------------------------------------------------------------------------------------------------------------
// Put in order

/**
 * Level 0: the passages (`list`, in book order). Level 1: the parts of `passage`. Level 2: the phrases of a verse
 * of `passage` (its key verses first). null when there are fewer than three items.
 */
export function makeOrder(ctx: GenContext, level: DetailLevel, passage: PracticePassage, list: readonly PracticePassage[], recent: ReadonlySet<string>): OrderItem | null {
  const { book, text, bookName, rng } = ctx;
  if (level === 0) {
    if (list.length < MIN_ORDER_ITEMS) return null;
    const cards: OrderCard[] = [];
    for (const p of list) {
      const s = standIn(text, p);
      if (!s) continue;
      cards.push({ text: s.text, ...(p.title ? { title: p.title } : {}), ref: rangeLabel(book, p, bookName), passageKey: p.key });
    }
    if (cards.length < MIN_ORDER_ITEMS) return null;
    return {
      activity: 'order', level, key: `order:0:${list.map((p) => p.key).join(',')}`, passageKey: null,
      prompt: { key: 'order.book', args: { scope: book.title } },
      verseIds: [], cards, unit: 'passage', scope: book.title, learnedBy: list.map((p) => p.key),
    };
  }
  if (level === 1) {
    if (passage.parts.length < MIN_ORDER_ITEMS) return null;
    const cards: OrderCard[] = [];
    for (const part of passage.parts) {
      const s = standIn(text, part);
      if (!s) continue;
      cards.push({ text: s.text, ...(part.title ? { title: part.title } : {}), ref: rangeLabel(book, part, bookName), passageKey: passage.key });
    }
    if (cards.length < MIN_ORDER_ITEMS) return null;
    const scope = rangeLabel(book, passage, bookName);
    return {
      activity: 'order', level, key: `order:1:${passage.key}`, passageKey: passage.key,
      prompt: { key: 'order.passage', args: { scope } },
      verseIds: [text.verses[text.rangeOf(passage)[0]]?.id ?? passage.start], cards, unit: 'part', scope, learnedBy: [passage.key],
    };
  }
  // Level 2: a verse of the passage.
  const [a, b] = text.rangeOf(passage);
  const keyIds = new Set<number>();
  for (const k of passage.keyVerses) for (let i = text.rangeOf(k)[0]; i < text.rangeOf(k)[1]; i++) keyIds.add(i);
  for (let attempt = 0; attempt < 6; attempt++) {
    const i = pickVerse(text, a, b, rng, (j) => phrases(text.verses[j]!.text).length < MIN_ORDER_ITEMS, (j) => (keyIds.has(j) ? 3 : 1));
    if (i < 0) return null;
    const v = text.verses[i]!;
    const key = `order:2:${v.id}`;
    if (recent.has(key) && attempt < 5) continue;
    const scope = fullLabel({ start: v.id, end: v.id }, bookName);
    return {
      activity: 'order', level, key, passageKey: passage.key,
      prompt: { key: 'order.verse', args: { scope } },
      verseIds: [v.id], cards: phrases(v.text).map((t) => ({ text: t, ref: '', passageKey: passage.key })),
      unit: 'phrase', scope, learnedBy: [passage.key],
      verse: { label: rangeLabel(book, { start: v.id, end: v.id }, bookName), text: v.text },
    };
  }
  return null;
}

const sameCard = (a: OrderCard, b: OrderCard): boolean => a.text === b.text && a.title === b.title;

export type OrderMode = 'gap' | 'full';

/** Whether an ordering of this length gets the easier "fill a gap" step by default. */
export function defaultOrderMode(item: OrderItem, learned: boolean): OrderMode {
  return item.cards.length > GAP_ABOVE && !learned ? 'gap' : 'full';
}

export class OrderRun {
  readonly activity = 'order' as const;
  readonly mode: OrderMode;
  /** Gap: the slot [start, end) the user reorders. Full: [0, n). */
  readonly start: number;
  readonly end: number;
  /** Gap: the card indices in the slot, as currently arranged. */
  arrangement: number[];
  /** Gap: per slot position, placed right (after a Submit; null before or after a move). */
  marks: boolean[] | null = null;
  /** Full: cards placed so far (always the right ones, in order). */
  placed = 0;
  /** Full: the last wrong pick, or null. */
  wrong: number | null = null;
  missed = false;
  done = false;
  private readonly choiceCache = new Map<number, number[]>();

  constructor(
    readonly item: OrderItem,
    mode: OrderMode,
    private readonly rng: Rng,
    private readonly studied: () => boolean,
    private readonly onPass: (passageKeys: string[]) => void,
  ) {
    const n = item.cards.length;
    this.mode = mode;
    if (this.mode === 'gap') {
      // A short list is arranged whole.
      const size = n <= GAP_ABOVE ? n : 3 + (rng() < 0.5 ? 1 : 0);
      this.start = Math.floor(rng() * (n - size + 1));
      this.end = this.start + size;
      const ids = Array.from({ length: size }, (_, k) => this.start + k);
      let arr = shuffled(ids, rng);
      if (this.allRight(arr)) arr = [...arr.slice(1), arr[0]!];
      this.arrangement = arr;
    } else {
      this.start = 0;
      this.end = n;
      this.arrangement = [];
    }
  }

  private allRight(arr: readonly number[]): boolean {
    return arr.every((c, k) => sameCard(this.item.cards[c]!, this.item.cards[this.start + k]!));
  }

  // --- gap ---

  /** Move the card at slot position `from` to `to` (gap mode). */
  move(from: number, to: number): boolean {
    if (this.mode !== 'gap' || this.done) return false;
    const a = this.arrangement;
    if (from === to || from < 0 || to < 0 || from >= a.length || to >= a.length) return false;
    const next = [...a];
    next.splice(to, 0, next.splice(from, 1)[0]!);
    this.arrangement = next;
    this.marks = null;
    return true;
  }

  /** Check the slot (gap mode). Returns true when it is all right. */
  submit(): boolean {
    if (this.mode !== 'gap' || this.done) return this.done;
    const cards = this.item.cards;
    this.marks = this.arrangement.map((c, k) => sameCard(cards[c]!, cards[this.start + k]!));
    const right = this.marks.every(Boolean);
    // A pass needs the whole slot right on the first Submit: cards that merely started in their place (an
    // unchanged Submit) must not count. Whole-book orderings pass each slot card's own passage.
    if (right && !this.missed && !this.studied()) {
      this.onPass(this.item.level === 0 ? [...new Set(this.arrangement.map((c) => cards[c]!.passageKey))] : [this.item.passageKey!]);
    }
    if (!right) this.missed = true;
    this.done = right;
    return right;
  }

  // --- full ---

  /** Full mode: the cards offered for the next place (the right one plus up to three later ones), shuffled. */
  choices(): number[] {
    if (this.mode !== 'full' || this.done) return [];
    const cached = this.choiceCache.get(this.placed);
    if (cached) return cached;
    const cards = this.item.cards;
    const next = this.placed;
    const later: number[] = [];
    for (let i = next + 1; i < cards.length; i++) if (!sameCard(cards[i]!, cards[next]!)) later.push(i);
    const others = this.item.level === 0 ? shuffled(later, this.rng).slice(0, NEXT_CHOICES - 1) : later.slice(0, NEXT_CHOICES - 1);
    const out = shuffled([next, ...others], this.rng);
    this.choiceCache.set(next, out);
    return out;
  }

  /** Full mode: pick card `i` for the next place. Returns true when it is the right one. */
  pick(i: number): boolean {
    if (this.mode !== 'full' || this.done) return false;
    const cards = this.item.cards;
    const right = i === this.placed || sameCard(cards[i]!, cards[this.placed]!);
    if (!right) {
      this.wrong = i;
      this.missed = true;
      return false;
    }
    if (this.item.level === 0 && this.wrong === null && !this.studied()) this.onPass([cards[this.placed]!.passageKey]);
    this.wrong = null;
    this.placed++;
    if (this.placed >= cards.length) {
      this.done = true;
      if (this.item.level > 0 && !this.missed && !this.studied()) this.onPass([this.item.passageKey!]);
    }
    return true;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Different passage

/**
 * Three verses from `passage` and one from another passage of the book. The odd one's nearest distance to the
 * three is at least twice the three's largest nearest-neighbour distance, and at least {@link ODD_FLOOR} verses;
 * deeper levels draw it from the nearest qualifying verses, so it is harder to tell apart.
 */
export function makeOdd(ctx: GenContext, level: DetailLevel, passage: PracticePassage, recent: ReadonlySet<string>): OddItem | null {
  const { book, text, bookName, rng } = ctx;
  const pIdx = book.passages.findIndex((p) => p.key === passage.key);
  if (book.passages.length < 2 || pIdx < 0) return null;
  const [a, b] = text.rangeOf(passage);
  const own: number[] = [];
  for (let i = a; i < b; i++) if (text.usable(i)) own.push(i);
  // A short passage with too few "usable" verses (short or near-duplicate ones) still takes part: any three do.
  if (own.length < 3) for (let i = a; i < b; i++) if (!own.includes(i)) own.push(i);
  own.sort((x, y) => x - y);
  if (own.length < 3) return null;
  const curated = new Set<number>();
  for (const r of [...passage.keyVerses, ...(passage.summary ? [passage.summary] : [])]) {
    const [x, y] = text.rangeOf(r);
    for (let i = x; i < y; i++) curated.add(i);
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const anchor = pickVerse(text, a, b, rng, undefined, (i) => (curated.has(i) ? 3 : 1));
    if (anchor < 0) return null;
    const byDistance = [...own].sort((x, y) => Math.abs(x - anchor) - Math.abs(y - anchor));
    const three: number[] = [anchor];
    for (const gap of [2, 1]) {
      for (const i of byDistance) {
        if (three.length === 3) break;
        if (three.includes(i) || three.some((t) => Math.abs(t - i) < gap)) continue;
        three.push(i);
      }
      if (three.length === 3) break;
    }
    if (three.length < 3) return null;
    three.sort((x, y) => x - y);
    const near = (i: number, list: readonly number[]) => Math.min(...list.filter((j) => j !== i).map((j) => Math.abs(j - i)));
    const within = Math.max(...three.map((i) => near(i, three)));
    const threshold = Math.max(ODD_FLOOR[level], 2 * within);
    const far: Array<{ i: number; d: number }> = [];
    for (let i = 0; i < text.verses.length; i++) {
      const pi = text.passageAt(i);
      if (pi < 0 || pi === pIdx || !text.usable(i)) continue;
      const d = Math.min(...three.map((t) => Math.abs(t - i)));
      if (d >= threshold) far.push({ i, d });
    }
    if (far.length === 0) return null;
    far.sort((x, y) => x.d - y.d);
    const from = far.slice(0, Math.min(far.length, ODD_NEAREST[level]));
    const odd = from[Math.floor(rng() * from.length)]!.i;
    const key = `odd:${level}:${three.map((i) => text.verses[i]!.id).join(',')}:${text.verses[odd]!.id}`;
    if (recent.has(key) && attempt < 3) continue;
    const ref = (i: number) => rangeLabel(book, { start: text.verses[i]!.id, end: text.verses[i]!.id }, bookName);
    const options = shuffled([...three.map((i) => ({ i, odd: false })), { i: odd, odd: true }], rng)
      .map(({ i, odd: o }) => ({ text: text.verses[i]!.text, ref: ref(i), odd: o }));
    const oddPassage = book.passages[text.passageAt(odd)]!;
    return {
      activity: 'odd', level, key, passageKey: passage.key,
      prompt: { key: 'odd', args: {} },
      verseIds: three.map((i) => text.verses[i]!.id),
      options,
      passageRef: rangeLabel(book, passage, bookName),
      oddRef: ref(odd),
      oddPassageRef: rangeLabel(book, oddPassage, bookName),
    };
  }
  return null;
}

export class OddRun {
  readonly activity = 'odd' as const;
  answer: number | null = null;
  done = false;

  constructor(readonly item: OddItem, private readonly studied: () => boolean, private readonly onPass: (keys: string[]) => void) {}

  /** Choose option `i`. Returns true when it is the odd one. One answer only. */
  choose(i: number): boolean {
    if (this.done) return this.item.options[this.answer!]!.odd;
    this.answer = i;
    this.done = true;
    const right = this.item.options[i]?.odd === true;
    if (right && !this.studied()) this.onPass([this.item.passageKey!]);
    return right;
  }

  get right(): boolean {
    return this.answer !== null && this.item.options[this.answer]?.odd === true;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Fill in the blanks

/** A verse range that may be blanked, with its pick weight. */
export interface BlankCandidate {
  range: VerseRange;
  weight: number;
  /** Fame of a single rated verse (0 = unrated). */
  fame: number;
}

const WIDER: Readonly<Record<Difficulty, Difficulty[]>> = { easy: ['easy', 'medium', 'hard'], medium: ['medium', 'hard'], hard: ['hard'] };

/**
 * What "Fill in the blanks" may blank in a passage, by difficulty: Easy = verses of fame 4-5; Medium = fame 2+ and the
 * curated verses of the level (key verses, else the passage's summary verse; inside a passage also its parts'
 * summary verses); Hard = any verse (and the curated ranges). A verse in a no-blank range is left out unless it is
 * rated; a rated verse may be short, other verses pass the shared verse filter. When the set is empty the next
 * wider one is used (unless `exact`); [] only when even Hard has nothing. Higher fame weighs more.
 */
export function blankCandidates(ctx: GenContext, level: DetailLevel, passage: PracticePassage, exact = false): BlankCandidate[] {
  const { book, text } = ctx;
  const [a, b] = text.rangeOf(passage);
  const fameOf = (id: number) => book.fame.get(id) ?? 0;
  const noBlank = (id: number) => fameOf(id) === 0 && book.noBlanks.some((r) => id >= r.start && id <= r.end);
  const verseOk = (i: number) => {
    const id = text.verses[i]!.id;
    if (noBlank(id)) return false;
    return fameOf(id) > 0 ? !book.exclude.has(id) && tokens(text.verses[i]!.text).some((t) => t.word) : text.usable(i);
  };
  const curatedRanges: VerseRange[] = [...passage.keyVerses];
  if (level === 0 && curatedRanges.length === 0 && passage.summary) curatedRanges.push(passage.summary);
  if (level === 1) for (const part of passage.parts) if (part.summary) curatedRanges.push(part.summary);
  const curated: BlankCandidate[] = [];
  for (const r of curatedRanges) {
    const [x, y] = text.rangeOf(r);
    if (x >= y || x < a || y > b || !text.textOf(r)) continue;
    let ok = true;
    for (let i = x; i < y && ok; i++) if (noBlank(text.verses[i]!.id) || book.exclude.has(text.verses[i]!.id)) ok = false;
    if (!ok || curated.some((c) => c.range.start === r.start)) continue;
    const single = y - x === 1 ? fameOf(text.verses[x]!.id) : 0;
    curated.push({ range: { start: text.verses[x]!.id, end: text.verses[y - 1]!.id }, weight: Math.max(CURATED_WEIGHT, FAME_WEIGHT[single] ?? 0), fame: single });
  }
  const verses: BlankCandidate[] = [];
  for (let i = a; i < b; i++) {
    if (!verseOk(i)) continue;
    const id = text.verses[i]!.id;
    const f = fameOf(id);
    verses.push({ range: { start: id, end: id }, weight: f ? FAME_WEIGHT[f] ?? 1 : text.weight(i), fame: f });
  }
  const merge = (list: BlankCandidate[]) => {
    const out = [...list];
    for (const c of curated) if (!out.some((o) => o.range.start === c.range.start)) out.push(c);
    return out;
  };
  const chosen = ctx.difficulty ?? 'medium';
  for (const d of exact ? [chosen] : WIDER[chosen]) {
    const set = d === 'easy' ? verses.filter((v) => v.fame >= EASY_FAME)
      : d === 'medium' ? merge(verses.filter((v) => v.fame >= MEDIUM_FAME))
        : merge(verses);
    if (set.length) return set;
  }
  return [];
}

/**
 * A verse of the passage with some words hidden. What may be blanked comes from {@link blankCandidates}
 * (difficulty, fame, no-blank ranges); the level sets the curated verses and the number of blanks (more inside a
 * verse). Recently blanked verses are avoided while others are left.
 */
export function makeBlanks(ctx: GenContext, level: DetailLevel, passage: PracticePassage, recent: ReadonlySet<string>): BlanksItem | null {
  const { book, text, bookName, rng } = ctx;
  const [a, b] = text.rangeOf(passage);
  const cands = blankCandidates(ctx, level, passage);
  if (cands.length === 0) return null;
  const recentStarts = new Set<number>();
  for (const k of recent) if (k.startsWith('blanks:')) recentStarts.add(Number(k.slice(k.lastIndexOf(':') + 1)));
  const fresh = cands.map((c) => (recentStarts.has(c.range.start) ? 0 : c.weight));
  let p = weightedPick(fresh, rng);
  if (p < 0) p = weightedPick(cands.map((c) => c.weight), rng);
  if (p < 0) return null;
  const range = cands[p]!.range;
  const full = text.textOf(range);
  const toks = tokens(full);
  const words = toks.map((t, i) => (t.word ? i : -1)).filter((i) => i >= 0);
  if (words.length === 0) return null;
  // A short (rated) verse keeps at least one word showing.
  const n = Math.min(BLANKS[level], Math.max(1, words.length - 1));
  // The longest words (content words, mostly), a little shuffled among the top ones.
  const top = [...words].sort((x, y) => toks[y]!.word!.length - toks[x]!.word!.length).slice(0, Math.max(n, n * 2));
  const hidden = shuffled(top, rng).slice(0, n).sort((x, y) => x - y);
  const answers = hidden.map((i) => toks[i]!.word!);
  const answerKeys = new Set(answers.map(wordKey));
  const out: BlankToken[] = [];
  let k = 0;
  for (let i = 0; i < toks.length; i++) {
    if (hidden.includes(i)) out.push({ blank: k++ });
    else out.push({ text: toks[i]!.text });
  }
  // Distractors: long words from other verses of the book.
  const distractors: string[] = [];
  for (let t = 0; t < 40 && distractors.length < DISTRACTORS; t++) {
    const i = pickVerse(text, 0, text.verses.length, rng, (j) => j >= a && j < b);
    if (i < 0) break;
    const ws = tokens(text.verses[i]!.text).filter((x) => x.word && x.word.length >= 4).map((x) => x.word!);
    const w = ws[Math.floor(rng() * ws.length)];
    if (w && !answerKeys.has(wordKey(w)) && !distractors.some((d) => wordKey(d) === wordKey(w))) distractors.push(w);
  }
  return {
    activity: 'blanks', level, key: `blanks:${level}:${range.start}`, passageKey: passage.key,
    prompt: { key: 'blanks', args: { scope: fullLabel(range, bookName) } },
    verseIds: [range.start],
    ref: rangeLabel(book, range, bookName),
    tokens: out,
    answers,
    bank: shuffled([...answers, ...distractors], rng),
    fullText: full,
  };
}

export class BlanksRun {
  readonly activity = 'blanks' as const;
  /** Per blank: the bank index placed there, or null. */
  filled: Array<number | null>;
  missed = false;
  done = false;

  constructor(readonly item: BlanksItem, private readonly studied: () => boolean, private readonly onPass: (keys: string[]) => void) {
    this.filled = item.answers.map(() => null);
  }

  /** Bank indices not placed yet. */
  available(): number[] {
    return this.item.bank.map((_, i) => i).filter((i) => !this.filled.includes(i));
  }

  /** The word in blank `b`, or null. */
  wordAt(b: number): string | null {
    const i = this.filled[b];
    return i === null || i === undefined ? null : this.item.bank[i]!;
  }

  isRight(b: number): boolean {
    const w = this.wordAt(b);
    return w !== null && wordKey(w) === wordKey(this.item.answers[b]!);
  }

  get full(): boolean {
    return this.filled.every((i) => i !== null);
  }

  /** Put bank word `i` in the first empty blank. */
  use(i: number): boolean {
    if (this.done || this.filled.includes(i) || i < 0 || i >= this.item.bank.length) return false;
    const b = this.filled.indexOf(null);
    if (b < 0) return false;
    this.filled[b] = i;
    if (!this.isRight(b)) this.missed = true;
    if (this.full && this.filled.every((_, k) => this.isRight(k))) {
      this.done = true;
      if (!this.missed && !this.studied()) this.onPass([this.item.passageKey!]);
    }
    return true;
  }

  /** Take the word in blank `b` back to the bank. */
  clear(b: number): boolean {
    if (this.done || this.filled[b] === null || this.filled[b] === undefined) return false;
    this.filled[b] = null;
    return true;
  }
}

export type PracticeRun = OrderRun | OddRun | BlanksRun;

// ---------------------------------------------------------------------------------------------------------------
// Study rows

export function studyRows(item: PracticeItem, book: PracticeBook, text: PackText, bookName: (b: number) => string, useTitles: boolean): StudyRow[] {
  if (item.activity === 'order') {
    if (item.verse) return [item.verse];
    return item.cards.map((c, i) => ({ label: c.ref || String(i + 1), text: useTitles && c.title ? c.title : c.text }));
  }
  if (item.activity === 'odd') {
    return book.passages.map((p) => ({
      label: rangeLabel(book, p, bookName),
      text: useTitles && p.title ? p.title : standIn(text, p)?.text ?? '',
    }));
  }
  return [{ label: item.ref, text: item.fullText }];
}

export { passageOf };
