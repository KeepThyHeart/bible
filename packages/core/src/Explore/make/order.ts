/** Made `verse_order` and `odd` questions (design section 2). */
import { shuffled } from '../../Exercises/rng';
import type { ExploreGenContext } from '../generators';
import { makeExploreOdd, openingWords } from '../generators';
import type { OddPlay, SequencePlay } from '../play';
import { fullLabel } from '../../Quiz/Practice/book';
import { kjvVerseIndex, bookOf } from '../ranges';
import type { VerseId, VerseRange } from '../types';
import { fold, jaccard, words } from './lex';
import type { Maker } from './maker';
import { capFirst, openingRich, plain, plainRich, richOf } from './rich';
import { chaptersFor, countWords, one, sourceRanges } from './shared';
import type { MakeContext, MakeOptions, MakeSpec } from './types';

export const ORDER_OPENING_WORDS = 8;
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
 * `verse_order`: four verses (five when harder) of the range, shown whole, to put in the order of the passage. No two
 * open alike. A verse over `ORDER_LONG_WORDS` words also gets a short form (`itemsShort`) that the card shows first. The id is `verse_order.<verse>-<verse>-...`.
 */
export function verseOrderQ(m: Maker, range: readonly VerseRange[]): SequencePlay | null {
  const ask = m.prompt('verse_order');
  if (!ask) return null;
  const size = m.harder ? 5 : 4;
  const open = (v: { id: number }) => openingRich(richOf(v as never), 9, m.lx.isContent);
  const vs = m.in(range).filter((v) => m.pickable(v.id) && m.inPart(v.id) && words(plain(open(v))).length >= 4 && !m.used.has(`vo:${v.id}`));
  for (let t = 0; t < 12; t++) {
    if (vs.length < size) return null;
    const at = Math.floor(m.rng() * (vs.length - (size - 1))), span = vs.slice(at, at + size + 3);
    const picked = shuffled(span, m.rng).slice(0, size).sort((a, b) => a.id - b.id);
    if (picked.length < size) continue;
    const q = verseOrderOf(m, picked, true);
    if (!q) continue;
    picked.forEach((v) => m.used.add(`vo:${v.id}`));
    return q;
  }
  return null;
}

/**
 * The `verse_order` question over these verses (in passage order). `strict`: null when two openings read alike (a new draw is
 * made then); a rebuild from an id passes false and takes the verses as they were.
 */
export function verseOrderOf(m: Maker, picked: Array<{ id: number }>, strict = false): SequencePlay | null {
  const ask = m.prompt('verse_order');
  if (!ask) return null;
  const open = (v: { id: number }) => openingRich(richOf(v as never), 9, m.lx.isContent);
  const openings = picked.map(open).map(plain);
  if (strict && openings.some((a, i) => openings.some((b, j) => j < i && jaccard(words(a), words(b)) > 0.4))) return null;
  const rich = picked.map((v) => capFirst(richOf(v as never))), text = rich.map(plain);
  const short = rich.map((r, i) => (m.countWords(text[i]!) > ORDER_LONG_WORDS ? openingRich(r, ORDER_SHORT_WORDS, m.lx.isContent) : null));
  return {
    id: `verse_order.${picked.map((v) => v.id).join('-')}`, kind: 'verse_order', form: 'sequence', tier: 2, maker: 'verse_order', prompt: 'verse_order', ask,
    items: text, itemsRich: rich, ...(short.some(Boolean) ? { itemsShort: short } : {}),
    verses: picked.map((v) => ({ start: v.id, end: v.id })), ...(m.harder ? { harder: true } : {}),
  };
}

/**
 * `odd`: three verses of the section and one from another part of the book (another section of the badge, and not alike
 * to any of the three). One per section. The verses of the other sections must have been loaded (`prepare`).
 */
export function oddQ(m: Maker, range: readonly VerseRange[]): OddPlay | null {
  if (m.used.has('odd')) return null;
  const ask = m.prompt('odd');
  if (!ask) return null;
  const others = m.env.badge.def.sections.filter((s) => !s.required && s.key !== m.env.section.key).flatMap((s) => m.store.list(s.ranges));
  const own = m.in(range).filter((v) => m.pickable(v.id) && m.inPart(v.id) && m.countWords(v.text) >= 8 && m.countWords(v.text) <= 28);
  if (own.length < 3 || !others.length) return null;
  const at = Math.floor(m.rng() * (own.length - 2));
  const three = own.slice(at, at + 3);
  // Far from this section: no verse in a chapter of, or next to, this section's own chapters; no theme word shared with the three.
  const chap = (id: number) => Math.floor(id / 1000);
  const mine = new Set(m.verses.map((v) => chap(v.id)));
  const near = (id: number) => [-1, 0, 1].some((d) => mine.has(chap(id) + d));
  const theme = new Set(three.flatMap((v) => m.lx.content(v.text)));
  const out = shuffled(others, m.rng).find((v) => !m.byId.has(v.id) && !m.glued.has(v.id) && !near(v.id) && m.countWords(v.text) >= 8 && m.countWords(v.text) <= 28
    && !own.some((o) => m.lx.alike(o.text, v.text)) && !m.lx.content(v.text).some((w) => theme.has(w)));
  if (!out) return null;
  const bookName = m.env.bookName ?? ((b: number) => String(b));
  const opt = (v: { id: number; text: string }) => ({ text: v.text, ref: fullLabel({ start: v.id, end: v.id }, bookName), rich: richOf(v as never) });
  const all = shuffled([out, ...three], m.rng);
  if (new Set(all.map((v) => fold(v.text))).size !== 4) return null;
  m.used.add('odd');
  return {
    id: `odd.${m.env.section.key}.${out.id}`, kind: 'odd', form: 'odd', tier: 2, maker: 'odd', prompt: 'odd', verses: [...three, out].map((v) => ({ start: v.id, end: v.id })),
    ask, options: all.map(opt), correct: all.indexOf(out), ...(m.harder ? { harder: true } : {}),
  } as OddPlay;
}
