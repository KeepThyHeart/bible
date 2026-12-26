/**
 * Explore activity generators (spec section 6): the section's points as an ordering, the key verses as
 * fill-in-the-blanks (always with a word bank), three verses of the section against one from elsewhere.
 * They make the same item shapes as Practice (`OrderItem`, `BlanksItem`, `OddItem`), so Practice's runs and
 * question components play them. Sections have several ranges, possibly in several books, so nothing here
 * assumes one continuous passage. Only the chapters an item needs are fetched. Pure apart from the text port.
 */
import { shuffled, weightedPick } from '../Exercises/rng';
import type { Rng } from '../Exercises/rng';
import { fullLabel } from '../Quiz/Practice/book';
import type { BlankToken, BlanksItem, OddItem, OrderCard, OrderItem } from '../Quiz/Practice/activities';
import { DISTRACTORS } from '../Quiz/Practice/rules';
import { tokens, wordKey } from '../Quiz/Practice/textSplit';
import type { PracticeVerse } from '../Quiz/Practice/types';
import type { ExploreBadge } from './content';
import { ODD_MIN_DISTANCE, bookOf, chapterOf, kjvVerseIndex, normalizeRanges, oddCandidates, rangesContain } from './ranges';
import type { VerseIndex } from './ranges';
import { isKnownKind } from './types';
import type { ActivityDef, SectionDef, VerseId, VerseRange } from './types';

export type ExploreItem = OrderItem | BlanksItem | OddItem;
export type ExploreItemKind = ExploreItem['activity'];

/** The Bible text, one chapter at a time, KJV-numbered ids. A chapter the version lacks gives []. */
export interface ExploreTextPort {
  getChapter(translation: string, book: number, chapter: number): Promise<PracticeVerse[]>;
}

export interface ExploreGenContext {
  badge: ExploreBadge;
  section: SectionDef;
  text: ExploreTextPort;
  translation: string;
  bookName(book: number): string;
  rng: Rng;
  /** Item keys already used (this review or session): avoided while others are left. */
  recent?: ReadonlySet<string>;
}

export type GenResult =
  | { ok: true; item: ExploreItem; kind: ExploreItemKind }
  /**
   * `missing-text`: the version lacks the passage; `too-few`/`unsupported`: it cannot be made from this content.
   * Those three mean "not playable in this version". `error`: the text could not be fetched (a network error):
   * temporary, never counted as unplayable.
   */
  | { ok: false; reason: GenFailure };

export type GenFailure = 'missing-text' | 'too-few' | 'unsupported' | 'error';

/** True for the reasons that mean this activity cannot be played in the version in use. */
export const isUnplayable = (r: GenFailure): boolean => r !== 'error';

const fail = (reason: GenFailure): GenResult => ({ ok: false, reason });

/** The kind actually played: `who_said` stands in as `odd` until it is built (phase 4). */
export function playedKind(kind: string): ExploreItemKind | null {
  if (!isKnownKind(kind)) return null;
  return kind === 'who_said' ? 'odd' : kind;
}

const MIN_WORDS = 4;
const OPENING_WORDS = 8;

export function openingWords(text: string, n: number = OPENING_WORDS): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (/\s/.test(t)) {
    const w = t.split(' ');
    return w.length <= n ? t : `${w.slice(0, n).join(' ').replace(/[,;:.!?]+$/, '')}\u2026`;
  }
  const chars = Array.from(t);
  return chars.length <= n * 2 ? t : `${chars.slice(0, n * 2).join('')}\u2026`;
}

const wordCount = (text: string) => tokens(text).filter((t) => t.word).length;
const usable = (v: PracticeVerse) => wordCount(v.text) >= MIN_WORDS;

/** Chapters (book, chapter) of the section's verses within ranges, in order, with their verse ids (KJV). */
function sectionVerses(index: VerseIndex, ranges: readonly VerseRange[]): Map<number, VerseId[]> {
  const byChapter = new Map<number, VerseId[]>();
  for (const id of index.versesIn(ranges)) {
    const k = bookOf(id) * 1000 + chapterOf(id);
    (byChapter.get(k) ?? byChapter.set(k, []).get(k)!).push(id);
  }
  return byChapter;
}

class Chapters {
  private readonly cache = new Map<number, Promise<PracticeVerse[]>>();
  constructor(private readonly port: ExploreTextPort, private readonly translation: string) {}
  get(key: number): Promise<PracticeVerse[]> {
    let p = this.cache.get(key);
    if (!p) {
      p = this.port.getChapter(this.translation, Math.floor(key / 1000), key % 1000);
      this.cache.set(key, p);
    }
    return p;
  }
  async verse(id: VerseId): Promise<PracticeVerse | undefined> {
    return (await this.get(bookOf(id) * 1000 + chapterOf(id))).find((v) => v.id === id);
  }
}

const refOf = (ctx: ExploreGenContext, a: VerseId, b: VerseId = a) => fullLabel({ start: a, end: b }, ctx.bookName);

/** The section's own reference line: its passages, joined. */
export function sectionReference(section: SectionDef, bookName: (b: number) => string): string {
  return normalizeRanges(section.ranges).map((r) => fullLabel(r, bookName)).join('; ');
}

// ---------------------------------------------------------------------------------------------------------------
// order

export async function makeExploreOrder(ctx: ExploreGenContext): Promise<GenResult> {
  const points = ctx.section.points;
  if (points.length < 3) return fail('too-few');
  const chapters = new Chapters(ctx.text, ctx.translation);
  const n = points.length <= 4 ? points.length : 3 + Math.floor(ctx.rng() * 2);
  const start = points.length <= n ? 0 : Math.floor(ctx.rng() * (points.length - n + 1));
  const run = points.slice(start, start + n);
  const cards: OrderCard[] = [];
  for (const p of run) {
    const label = ctx.badge.strings.points[`${ctx.section.key}/${p.key}`]?.title;
    const v = label ? undefined : await chapters.verse(p.range.start);
    if (!label && !v) return fail('missing-text');
    cards.push({
      text: label ?? openingWords(v!.text), ...(label ? { title: label } : {}),
      ref: refOf(ctx, p.range.start, p.range.end), passageKey: ctx.section.key,
    });
  }
  const key = `order:${ctx.section.key}:${run.map((p) => p.key).join(',')}`;
  const scope = ctx.badge.strings.sections[ctx.section.key]?.title ?? sectionReference(ctx.section, ctx.bookName);
  return {
    ok: true, kind: 'order',
    item: {
      activity: 'order', level: 1, key, passageKey: ctx.section.key,
      prompt: { key: 'order', args: { scope } }, verseIds: run.map((p) => p.range.start),
      cards, unit: 'part', scope, learnedBy: [ctx.section.key],
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// blanks

/** The section's key verses, and (only for a version where none can be used) its other verses; never inside a `no_blank` range. */
function blankOrder(ctx: ExploreGenContext, index: VerseIndex): { keys: VerseId[]; rest: VerseId[] } {
  const noBlank = ctx.section.noBlank ?? [];
  const keys = index.versesIn(ctx.section.keyVerses);
  const rest = index.versesIn(ctx.section.ranges).filter((id) => !keys.includes(id));
  const ok = (id: VerseId) => !rangesContain(noBlank, id);
  return { keys: shuffled(keys.filter(ok), ctx.rng), rest: shuffled(rest.filter(ok), ctx.rng) };
}

export async function makeExploreBlanks(ctx: ExploreGenContext): Promise<GenResult> {
  const index = kjvVerseIndex([...new Set(ctx.section.ranges.map((r) => bookOf(r.start)))]);
  const chapters = new Chapters(ctx.text, ctx.translation);
  const wanted = typeof ctx.section.activities.find((a) => a.kind === 'blanks')?.options?.count === 'number'
    ? Math.max(1, Math.min(5, Math.trunc(ctx.section.activities.find((a) => a.kind === 'blanks')!.options!.count as number))) : 2;
  const { keys: keyIds, rest: restIds } = blankOrder(ctx, index);
  if (keyIds.length + restIds.length === 0) return fail('too-few');
  // Fresh verses first; a verse asked before is asked again rather than leaving the key verses.
  const freshFirst = (ids: VerseId[]) => [
    ...ids.filter((id) => !ctx.recent?.has(`blanks:${ctx.section.key}:${id}`)),
    ...ids.filter((id) => ctx.recent?.has(`blanks:${ctx.section.key}:${id}`)),
  ];
  let sawText = false;
  const attempt = async (candidates: VerseId[]): Promise<GenResult | null> => {
  for (const id of candidates.slice(0, 12)) {
    const v = await chapters.verse(id);
    if (!v) continue;
    sawText = true;
    const toks = tokens(v.text);
    const words = toks.map((t, i) => (t.word ? i : -1)).filter((i) => i >= 0);
    if (words.length < MIN_WORDS) continue;
    const n = Math.min(wanted, Math.max(1, words.length - 1));
    const top = [...words].sort((x, y) => toks[y]!.word!.length - toks[x]!.word!.length).slice(0, n * 2);
    const hidden = shuffled(top, ctx.rng).slice(0, n).sort((x, y) => x - y);
    const answers = hidden.map((i) => toks[i]!.word!);
    const keys = new Set(answers.map(wordKey));
    const out: BlankToken[] = [];
    let k = 0;
    toks.forEach((t, i) => out.push(hidden.includes(i) ? { blank: k++ } : { text: t.text }));
    // Distractors: long words from other verses of the same chapter.
    const pool = (await chapters.get(bookOf(id) * 1000 + chapterOf(id))).filter((x) => x.id !== id);
    const distractors: string[] = [];
    for (const x of shuffled(pool, ctx.rng)) {
      if (distractors.length >= DISTRACTORS) break;
      const ws = tokens(x.text).filter((t) => t.word && t.word.length >= 4).map((t) => t.word!);
      const w = ws[Math.floor(ctx.rng() * ws.length)];
      if (w && !keys.has(wordKey(w)) && !distractors.some((d) => wordKey(d) === wordKey(w))) distractors.push(w);
    }
    return {
      ok: true, kind: 'blanks',
      item: {
        activity: 'blanks', level: 1, key: `blanks:${ctx.section.key}:${id}`, passageKey: ctx.section.key,
        prompt: { key: 'blanks', args: { scope: refOf(ctx, id) } }, verseIds: [id],
        ref: refOf(ctx, id), tokens: out, answers, bank: shuffled([...answers, ...distractors], ctx.rng), fullText: v.text,
      },
    };
  }
  return null;
  };
  // The other verses only when no key verse can be used in this version.
  return (await attempt(freshFirst(keyIds))) ?? (await attempt(freshFirst(restIds))) ?? fail(sawText ? 'too-few' : 'missing-text');
}

// ---------------------------------------------------------------------------------------------------------------
// odd

export async function makeExploreOdd(ctx: ExploreGenContext): Promise<GenResult> {
  const books = [...new Set(ctx.badge.def.sections.flatMap((s) => s.ranges.map((r) => bookOf(r.start))))];
  const index = kjvVerseIndex(books);
  const own = sectionVerses(index, ctx.section.ranges);
  const others = ctx.badge.def.sections.filter((s) => s.key !== ctx.section.key);
  if (others.length === 0) return fail('too-few');
  const chapters = new Chapters(ctx.text, ctx.translation);
  const chapterKeys = shuffled([...own.keys()].filter((k) => (own.get(k)?.length ?? 0) >= 3), ctx.rng);
  let sawText = false;
  for (const ck of chapterKeys.slice(0, 4)) {
    const verses = (await chapters.get(ck)).filter((v) => own.get(ck)!.includes(v.id) && usable(v));
    if (verses.length < 3) continue;
    sawText = true;
    // Three spread-out verses: an anchor and two others, apart when possible.
    const anchor = verses[weightedPick(verses.map((v) => (rangesContain(ctx.section.keyVerses, v.id) ? 3 : 1)), ctx.rng)]!;
    const three = [anchor];
    for (const gap of [2, 1]) {
      for (const v of [...verses].sort((x, y) => Math.abs(x.verse - anchor.verse) - Math.abs(y.verse - anchor.verse))) {
        if (three.length === 3) break;
        if (three.includes(v) || three.some((t) => Math.abs(t.verse - v.verse) < gap)) continue;
        three.push(v);
      }
    }
    if (three.length < 3) continue;
    three.sort((x, y) => x.id - y.id);
    const cand = oddCandidates(index, three.map((v) => v.id), others.map((s) => s.ranges), ODD_MIN_DISTANCE);
    const pool = cand.qualifying.length ? cand.qualifying : cand.fallback;
    for (const id of shuffled(pool, ctx.rng).slice(0, 8)) {
      const oddV = await chapters.verse(id);
      if (!oddV || !usable(oddV)) continue;
      const key = `odd:${ctx.section.key}:${three.map((v) => v.id).join(',')}:${id}`;
      if (ctx.recent?.has(key)) continue;
      const oddSection = others.find((s) => rangesContain(s.ranges, id))!;
      const options = shuffled([...three.map((v) => ({ v, odd: false })), { v: oddV, odd: true }], ctx.rng)
        .map(({ v, odd }) => ({ text: v.text, ref: refOf(ctx, v.id), odd }));
      const s = ctx.badge.strings.sections;
      return {
        ok: true, kind: 'odd',
        item: {
          activity: 'odd', level: 1, key, passageKey: ctx.section.key,
          prompt: { key: 'odd', args: {} }, verseIds: three.map((v) => v.id), options,
          passageRef: s[ctx.section.key]?.title ?? sectionReference(ctx.section, ctx.bookName),
          oddRef: refOf(ctx, id),
          oddPassageRef: s[oddSection.key]?.title ?? sectionReference(oddSection, ctx.bookName),
        },
      };
    }
  }
  return fail(sawText ? 'too-few' : 'missing-text');
}

/** Make one item for an activity of the section. Unknown kinds give `unsupported`. */
export function makeExploreItem(ctx: ExploreGenContext, activity: ActivityDef | string): Promise<GenResult> {
  const kind = playedKind(typeof activity === 'string' ? activity : activity.kind);
  const made = kind === 'order' ? makeExploreOrder(ctx) : kind === 'blanks' ? makeExploreBlanks(ctx) : kind === 'odd' ? makeExploreOdd(ctx) : null;
  if (!made) return Promise.resolve(fail('unsupported'));
  return made.catch(() => fail('error')); // the text port threw: a failed fetch, not a missing passage
}
