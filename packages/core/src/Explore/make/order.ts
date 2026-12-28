/** Made `verse_order` and `odd` questions (design section 2). */
import { shuffled } from '../../Exercises/rng';
import type { ExploreGenContext } from '../generators';
import { makeExploreOdd, openingWords } from '../generators';
import type { OddPlay, SequencePlay } from '../play';
import { kjvVerseIndex, bookOf } from '../ranges';
import type { VerseId, VerseRange } from '../types';
import { chaptersFor, countWords, one, sourceRanges } from './shared';
import type { MakeContext, MakeOptions, MakeSpec } from './types';

export const ORDER_OPENING_WORDS = 8;
export const ODD_MAX_WORDS = 25;

/** Four or five consecutive verses of the step's range, shown as their openings, to put in order. */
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
      const items: string[] = [];
      for (const id of win) {
        const v = await chapters.verse(id);
        if (!v || countWords(v.text) < 3) break;
        items.push(openingWords(v.text, ORDER_OPENING_WORDS));
      }
      if (items.length !== size || new Set(items).size !== size) continue;
      ctx.used.add(`verse_order:${win[0]}`);
      const verses: VerseRange[] = [{ start: win[0]!, end: win[win.length - 1]! }];
      return { id: `verse_order.${win[0]}`, kind: 'verse_order', form: 'sequence', tier: 2, verses, ask: 'Put these verses in order.', items };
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
