/** Made `next` questions: the opening of the very next verse (design-content.md section 2). */
import { shuffled } from '../../Exercises/rng';
import type { ChoicePlay } from '../play';
import type { VerseRange } from '../types';
import { jaccard, words } from './lex';
import type { Maker, Opt } from './maker';
import { excerptRich, openingRich, plain, richOf } from './rich';
import type { Verse } from './rich';

export const OPEN_WORDS = 11;

/** The opening of a verse as a choice: plain text and the styled runs. */
export function openingOpt(m: Maker, v: Verse, n = OPEN_WORDS): Opt {
  const rich = openingRich(richOf(v), n, m.lx.isContent);
  return { text: plain(rich), rich };
}

export function next(m: Maker, range: readonly VerseRange[]): ChoicePlay | null {
  for (const v of m.pool(range, 'next')) {
    const i = m.index(v.id);
    const r = m.verses[i + 1];
    if (!r || (r.id - v.id > 1 && r.id % 1000 !== 1) || !m.pickable(r.id) || m.used.has(`next-right:${r.id}`)) continue;
    const right = openingOpt(m, r);
    if (words(right.text).length < 4) continue;
    const near = m.verses.filter((x, k) => Math.abs(k - i) <= 12 && k !== i && k !== i + 1 && m.pickable(x.id));
    // Harder: only the four nearest verses can be offered; otherwise any within twelve.
    const cands = m.harder ? near.map((x) => ({ x, d: Math.abs(m.index(x.id) - i) + m.rng() * 0.5 })).sort((a, b) => a.d - b.d).map((y) => y.x) : shuffled(near, m.rng);
    const wrong: Opt[] = [];
    for (const x of cands) {
      if (wrong.length === (m.harder ? 4 : 3)) break;
      const o = openingOpt(m, x);
      if (words(o.text).length < 4 || m.lx.alike(x.text, r.text) || [right, ...wrong].some((y) => jaccard(words(y.text), words(o.text)) > 0.45 || words(y.text).slice(0, 4).join() === words(o.text).slice(0, 4).join())) continue;
      wrong.push(o);
    }
    if (wrong.length < 3) continue;
    const q = m.choice({
      maker: 'next', tier: 2, prompt: 'next', id: `next.${v.id}`, verses: [v.id, r.id],
      right, wrong: m.pick(wrong), passage: excerptRich(richOf(v), v.text.length - 1, 34),
    });
    if (!q) continue;
    m.used.add(`next-right:${r.id}`); m.saw(v.id, 'next');
    return q;
  }
  return null;
}
