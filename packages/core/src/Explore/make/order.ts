/** Made `verse_order` and `odd` questions (design section 2). */
import { shuffled } from '../../Exercises/rng';
import type { ExploreGenContext } from '../generators';
import { makeExploreOdd, openingWords } from '../generators';
import type { OddPlay, SequencePlay } from '../play';
import { kjvVerseIndex, bookOf, rangesContain } from '../ranges';
import type { VerseId, VerseRange } from '../types';
import { jaccard, words } from './lex';
import type { Maker } from './maker';
import { capFirst, openingRich, plain, plainRich, richOf } from './rich';
import type { Verse } from './rich';
import { chaptersFor, countWords, one, sourceRanges } from './shared';
import type { MakeContext, MakeOptions, MakeSpec } from './types';

export const ORDER_OPENING_WORDS = 8;
/** Verses sharing more than this of their content words are too near a repeat to be told apart by order. */
export const ORDER_ALIKE = 0.38;
/** A verse card longer than this (in words) also gets a short form, shown until the person opens the whole verse. */
export const ORDER_LONG_WORDS = 40;
/** The words of that short form. */
export const ORDER_SHORT_WORDS = 25;
export const ODD_MAX_WORDS = 25;

/** Four or five consecutive verses of the step's range, shown whole (a long one also has a short form), to put in order. */
export async function makeVerseOrder(ctx: MakeContext, spec: MakeSpec): Promise<SequencePlay | null> {
  const rs = sourceRanges(ctx, spec);
  const index = kjvVerseIndex([...new Set(rs.flatMap((r) => [bookOf(r.start), bookOf(r.end)]))]);
  const ids = index.versesIn(rs);
  const chapters = chaptersFor(ctx);
  const starts = shuffled(ids.map((_, i) => i), ctx.rng);
  for (const size of [5, 4]) {
    for (const s of starts) {
      const win = ids.slice(s, s + size);
      if (win.length < size || ctx.used.has(`verse_order:${win[0]}`)) continue;
      if (win.some((id, i) => i > 0 && index.ordinal(id)! - index.ordinal(win[i - 1]!)! !== 1)) continue;
      const items: string[] = [], openings: string[] = [];
      for (const id of win) {
        const v = await chapters.verse(id);
        if (!v || countWords(v.text) < 3) break;
        items.push(v.text.replace(/\s+/g, ' ').trim());
        openings.push(openingWords(v.text, ORDER_OPENING_WORDS));
      }
      if (items.length !== size || new Set(openings).size !== size) continue;
      ctx.used.add(`verse_order:${win[0]}`);
      const verses: VerseRange[] = [{ start: win[0]!, end: win[win.length - 1]! }];
      const short = items.map((t) => (countWords(t) > ORDER_LONG_WORDS ? plainRich(openingWords(t, ORDER_SHORT_WORDS)) : null));
      return {
        id: `verse_order.${win[0]}`, kind: 'verse_order', form: 'sequence', tier: 2, verses, ask: 'Put these verses in order.', items,
        ...(short.some(Boolean) ? { itemsShort: short } : {}),
      };
    }
  }
  return null;
}

/** One `odd` per section: four verses cut at 25 words, one from elsewhere (a neighbouring section when harder). */
export async function makeOdd(ctx: MakeContext, _spec: MakeSpec, opts: MakeOptions = {}): Promise<OddPlay | null> {
  const usedKey = `odd:${ctx.section.key}`;
  if (ctx.used.has(usedKey)) return null;
  let badge = ctx.badge;
  if (opts.harder) {
    const all = [...ctx.badge.def.sections].sort((a, b) => a.sortOrder - b.sortOrder);
    const at = all.findIndex((s) => s.key === ctx.section.key);
    const neighbours = [all[at - 1], all[at + 1]].filter((s): s is NonNullable<typeof s> => Boolean(s));
    if (neighbours.length) badge = { ...badge, def: { ...badge.def, sections: [ctx.section, ...neighbours] } };
  }
  const gen: ExploreGenContext = { badge, section: ctx.section, text: ctx.text, translation: ctx.translation, bookName: ctx.bookName, rng: ctx.rng };
  const r = await makeExploreOdd(gen);
  if (!r.ok || r.item.activity !== 'odd') return null;
  const item = r.item;
  const oddId: VerseId = Number(item.key.split(':').pop());
  const correct = item.options.findIndex((o) => o.odd);
  if (correct < 0 || !Number.isFinite(oddId)) return null;
  ctx.used.add(usedKey);
  const verses: VerseRange[] = [...item.verseIds, oddId].map(one);
  return {
    id: `odd.${ctx.section.key}.${oddId}`, kind: 'odd', form: 'odd', tier: 2, verses,
    ask: 'Three of these verses are from the same part. Which one is not?',
    options: item.options.map((o) => ({ text: openingWords(o.text, ODD_MAX_WORDS), ref: o.ref })),
    correct, ...(opts.harder ? { harder: true } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The app-made content model (design-content.md section 2): synchronous, over the verses a `Maker` has loaded.

/**
 * `verse_order`: four verses (five when harder) of the range, shown whole, to put in the order of the passage. No two open
 * alike. A set is never asked twice and shares at most half its verses with an earlier set of the section. A range with few
 * verses borrows up to four neighbours from the section. A verse over `ORDER_LONG_WORDS` words also gets a short form
 * (`itemsShort`). The id is `verse_order.<verse>-<verse>-...`.
 */
export function verseOrderQ(m: Maker, range: readonly VerseRange[]): SequencePlay | null {
  const ask = m.prompt('verse_order');
  // A short passage has few orders to ask before they tell one another.
  if (!ask || m.sets.length >= Math.max(1, Math.floor(m.verses.length / 6))) return null;
  const size = m.harder ? 5 : 4;
  const open = (v: { id: number }) => openingRich(richOf(v as never), 9, m.lx.isContent);
  const fit = (v: Verse) => m.pickable(v.id) && !rangesContain(m.noOrder, v.id) && m.inPart(v.id) && words(plain(open(v))).length >= 4;
  let pool = m.in(range).filter(fit);
  if (pool.length < size) {
    // Few verses here: the nearest verses of the section around the range, at most four.
    const own = new Set(pool.map((v) => v.id));
    const centre = pool.length ? m.index(pool[Math.floor(pool.length / 2)]!.id) : 0;
    const extra = m.verses.filter((v) => !own.has(v.id) && fit(v)).map((v) => ({ v, d: Math.abs(m.index(v.id) - centre) })).sort((a, b) => a.d - b.d).slice(0, 4).map((x) => x.v);
    pool = [...pool, ...extra].sort((a, b) => a.id - b.id);
  }
  for (let t = 0; t < 30; t++) {
    if (pool.length < size) return null;
    const at = Math.floor(m.rng() * (pool.length - (size - 1))), span = pool.slice(at, at + size + 3);
    const picked = shuffled(span, m.rng).slice(0, size).sort((a, b) => a.id - b.id);
    if (picked.length < size) continue;
    // Long verses: another draw while there are some, then one card fewer.
    const long = () => picked.reduce((n, v) => n + cardWords(m, v), 0) > CARD_WORDS;
    if (long() && t < 15) continue;
    while (picked.length > 3 && long()) picked.splice(picked.reduce((w, v, i) => (cardWords(m, v) > cardWords(m, picked[w]!) ? i : w), 0), 1);
    const ids = picked.map((v) => v.id);
    if (m.sets.some((s) => overlap(ids, s)) || m.listSets.some((s) => overlap(ids, s))) continue;
    const q = verseOrderOf(m, picked, true);
    if (!q) continue;
    m.sets.push(ids);
    for (const x of ids) m.stepPrinted.add(x);
    return q;
  }
  return null;
}

/** Two sets of verses to order that share more than half their verses ask the same thing. */
export const overlap = (a: readonly number[], b: readonly number[]): boolean => a.filter((x) => b.includes(x)).length * 2 > Math.min(a.length, b.length);

/** Two verses that open alike, or share too many words, are not told apart by their order. */
export function alikeInOrder(m: Maker, a: Verse, b: Verse): boolean {
  const open = (v: Verse) => words(plain(openingRich(richOf(v), 9, m.lx.isContent)));
  return jaccard(open(a), open(b)) > 0.4 || jaccard(m.lx.content(a.text), m.lx.content(b.text)) > ORDER_ALIKE;
}

/** Words that verse cards may show together: more do not fit a phone screen or two. */
export const CARD_WORDS = 110;

/** The words a verse card shows at first. */
export const cardWords = (m: Maker, v: Verse): number => { const n = m.countWords(v.text); return n > ORDER_LONG_WORDS ? ORDER_SHORT_WORDS : n; };

/**
 * The `verse_order` question over these verses (in passage order). `strict`: null when two openings read alike (a new draw is
 * made then); a rebuild from an id passes false and takes the verses as they were.
 */
export function verseOrderOf(m: Maker, picked: Array<{ id: number }>, strict = false): SequencePlay | null {
  const ask = m.prompt('verse_order');
  if (!ask) return null;
  if (strict && picked.some((a, i) => picked.some((b, j) => j < i && alikeInOrder(m, a as Verse, b as Verse)))) return null;
  const rich = picked.map((v) => capFirst(richOf(v as never))), text = rich.map(plain);
  const short = rich.map((r, i) => (m.countWords(text[i]!) > ORDER_LONG_WORDS ? openingRich(r, ORDER_SHORT_WORDS, m.lx.isContent) : null));
  return {
    id: `verse_order.${picked.map((v) => v.id).join('-')}`, kind: 'verse_order', form: 'sequence', tier: 2, maker: 'verse_order', prompt: 'verse_order', ask,
    items: text, itemsRich: rich, ...(short.some(Boolean) ? { itemsShort: short } : {}),
    verses: picked.map((v) => ({ start: v.id, end: v.id })), ...(m.harder ? { harder: true } : {}),
  };
}
