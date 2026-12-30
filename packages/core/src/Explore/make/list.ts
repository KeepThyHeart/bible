/**
 * `order`, the one maker over a section's ordered list (design-content.md section 2). Each line has an anchor, the verse in
 * its range that shares most words with it. Lines that share verses are never in one question; `unordered` lines never
 * stand in order questions.
 */
import { shuffled } from '../../Exercises/rng';
import type { SequencePlay } from '../play';
import type { VerseRange } from '../types';
import type { Line, Maker } from './maker';
import { rangesContain } from '../ranges';
import { one } from './shared';

const prompt = (m: Maker, maker: string) => `${maker}.${m.kind}`;

/** `n` lines of the range, none sharing verses, in list order; null when they cannot be had. */
function some(m: Maker, range: readonly VerseRange[], n: number): Line[] | null {
  const list = m.ordered().filter((e) => { const a = m.anchors.get(e.key); return !!a && rangesContain(range, a.id) && m.inPart(e.key); });
  for (let t = 0; t < 20 && list.length >= n; t++) {
    const got = shuffled(list, m.rng).sort((a, b) => (m.events.get(a.key) ?? 0) - (m.events.get(b.key) ?? 0) + (m.rng() - 0.5) * 2).slice(0, n).sort((a, b) => a.verseStart - b.verseStart);
    const key = `order:${got.map((e) => e.key).join()}`;
    if (got.some((e, i) => got.some((f, j) => j < i && (!m.apart(f, e) || m.anchorId(f) === m.anchorId(e)))) || m.used.has(key)) continue;
    m.used.add(key);
    return got;
  }
  return null;
}

export function order(m: Maker, range: readonly VerseRange[]): SequencePlay | null {
  // Each order asked tells part of the next one: a short list is soon used up.
  if ([...m.used].filter((k) => k.startsWith('order:')).length >= Math.max(2, Math.ceil(m.list.length / 2))) return null;
  const got = (m.harder ? some(m, range, 5) : null) ?? some(m, range, 4) ?? some(m, range, 3);
  return got ? orderOf(m, got) : null;
}

/** The `order` question over these lines (in list order). Also used to rebuild one from its id. */
export function orderOf(m: Maker, got: Line[]): SequencePlay | null {
  const ask = m.prompt(prompt(m, 'order'));
  if (!ask) return null;
  got.forEach((e) => m.events.set(e.key, (m.events.get(e.key) ?? 0) + 0.5));
  return {
    id: `order.${got.map((e) => e.key).join('-')}`, kind: 'sequence', form: 'sequence', tier: got.length > 3 ? 2 : 1, maker: 'order', prompt: prompt(m, 'order'),
    ask, items: got.map((e) => e.text), verses: got.map((e) => one(m.anchorId(e))), ...(m.harder ? { harder: true } : {}),
  };
}
