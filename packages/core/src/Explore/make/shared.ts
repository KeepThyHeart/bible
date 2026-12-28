import type { Rng } from '../../Exercises/rng';
import { shuffled } from '../../Exercises/rng';
import { tokens } from '../../Quiz/Practice/textSplit';
import type { PracticeVerse } from '../../Quiz/Practice/types';
import type { ExploreTextPort } from '../generators';
import { bookOf, chapterOf, kjvVerseIndex, normalizeRanges, rangesContain } from '../ranges';
import type { VerseId, VerseRange } from '../types';
import type { MakeContext, MakeSpec } from './types';

/** Chapters of one text port and version, fetched once. A failed fetch is not remembered. */
class Chapters {
  private readonly cache = new Map<number, Promise<PracticeVerse[]>>();
  constructor(private readonly port: ExploreTextPort, private readonly translation: string) {}
  get(key: number): Promise<PracticeVerse[]> {
    let p = this.cache.get(key);
    if (!p) {
      p = this.port.getChapter(this.translation, Math.floor(key / 1000), key % 1000);
      p.catch(() => this.cache.delete(key));
      this.cache.set(key, p);
    }
    return p;
  }
  async verse(id: VerseId): Promise<PracticeVerse | undefined> {
    return (await this.get(bookOf(id) * 1000 + chapterOf(id))).find((v) => v.id === id);
  }
  chapterOf(id: VerseId): Promise<PracticeVerse[]> {
    return this.get(bookOf(id) * 1000 + chapterOf(id));
  }
}

const byPort = new WeakMap<ExploreTextPort, Map<string, Chapters>>();

export function chaptersFor(ctx: Pick<MakeContext, 'text' | 'translation'>): Chapters {
  let m = byPort.get(ctx.text);
  if (!m) byPort.set(ctx.text, (m = new Map()));
  let c = m.get(ctx.translation);
  if (!c) m.set(ctx.translation, (c = new Chapters(ctx.text, ctx.translation)));
  return c;
}
export type { Chapters };

/** Words of a text: whitespace-separated in spaced scripts, segmented words otherwise. */
export function countWords(text: string): number {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return 0;
  return /\s/.test(t) ? t.split(' ').length : tokens(t).filter((x) => x.word).length;
}

/** The ids of the (KJV-numbered) verses inside the ranges, in order. */
export function idsIn(ranges: readonly VerseRange[]): VerseId[] {
  const rs = normalizeRanges(ranges);
  const books = [...new Set(rs.flatMap((r) => [bookOf(r.start), bookOf(r.end)]))];
  return kjvVerseIndex(books).versesIn(rs);
}

/** The ranges verses are drawn from for this spec: key verses, or the step's ranges. */
export function sourceRanges(ctx: MakeContext, spec: MakeSpec): VerseRange[] {
  if (spec.from === 'key') return ctx.section.keyVerses;
  return ctx.step.ranges.length ? ctx.step.ranges : ctx.section.ranges;
}

/** Key verses first (each group shuffled), so a step with key verses leans on them. */
export function keyFirst(ctx: MakeContext, ids: VerseId[], rng: Rng): VerseId[] {
  const key = ids.filter((id) => rangesContain(ctx.section.keyVerses, id));
  const rest = ids.filter((id) => !rangesContain(ctx.section.keyVerses, id));
  return [...shuffled(key, rng), ...shuffled(rest, rng)];
}

export const one = (id: VerseId): VerseRange => ({ start: id, end: id });

/** Cut a text at `max` words with an ellipsis (spaced scripts); unspaced text is cut by characters. */
export function capWords(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (/\s/.test(t)) {
    const w = t.split(' ');
    return w.length <= max ? t : `${w.slice(0, max).join(' ').replace(/[,;:.!?]+$/, '')}\u2026`;
  }
  const chars = Array.from(t);
  return chars.length <= max * 2 ? t : `${chars.slice(0, max * 2).join('')}\u2026`;
}
