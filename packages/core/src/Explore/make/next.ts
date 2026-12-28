/** Made `next` questions: the opening of the very next verse (design-content.md section 2). */
import { shuffled } from '../../Exercises/rng';
import type { ChoicePlay } from '../play';
import { bookOf, kjvVerseIndex } from '../ranges';
import type { VerseRange } from '../types';
import { jaccard, words } from './lex';
import type { Maker, Opt } from './maker';
import { excerptRich, openingRich, plain, richOf } from './rich';
import type { Verse } from './rich';

export const OPEN_WORDS = 11;

const indexes = new Map<number, ReturnType<typeof kjvVerseIndex>>();
/** `b` is the verse right after `a` in the Bible: the next verse, or verse 1 after the last verse of a chapter. */
export function followsDirectly(a: number, b: number): boolean {
  const book = bookOf(a);
  if (bookOf(b) !== book) return false;
  let ix = indexes.get(book);
  if (!ix) indexes.set(book, (ix = kjvVerseIndex([book])));
  const x = ix.ordinal(a), y = ix.ordinal(b);
  return x !== undefined && y !== undefined && y - x === 1;
}

/** "And he said," / "Then Jesus answered and said unto them,": a speaker tag at the start of a verse. */
const TAG = /^(?:(?:and|then|but|so)\s+)?(?:\S+\s+){0,3}?(?:said|saith|says|spake|spoke|answered|replied)(?:\s+(?:and\s+said\s+)?(?:unto|to)\s+\S+(?:\s+\S+)?)?\s*[,:]\s+/iu;
const CONNECT = new Set(['and', 'but', 'then', 'so', 'for', 'now']);

/** The first three content words after a leading And/But/Then/So/For: what a reader sees as "the same start". */
export function leadKey(text: string): string {
  const w = words(text);
  let i = 0;
  while (i < w.length - 1 && CONNECT.has(w[i]!)) i++;
  return w.slice(i, i + 3).join(' ');
}

/** The opening of a verse as a choice: plain text and the styled runs. Longer when it begins with a speaker tag. */
export function openingOpt(m: Maker, v: Verse, n = OPEN_WORDS): Opt {
  const tag = TAG.exec(v.text);
  const rich = openingRich(richOf(v), n + (tag ? tag[0].trim().split(/\s+/).length : 0), m.lx.isContent);
  return { text: plain(rich), rich };
}

export function next(m: Maker, range: readonly VerseRange[]): ChoicePlay | null {
  for (const v of m.pool(range, 'next')) {
    const i = m.index(v.id);
    const r = m.verses[i + 1];
    if (!r || !followsDirectly(v.id, r.id) || !m.pickable(r.id) || m.used.has(`next-right:${r.id}`)) continue;
    const right = openingOpt(m, r);
    if (words(right.text).length < 4) continue;
    const near = m.verses.filter((x, k) => Math.abs(k - i) <= 12 && k !== i && k !== i + 1 && m.pickable(x.id));
    // Harder: only the four nearest verses can be offered; otherwise any within twelve.
    const base = m.harder ? near.map((x) => ({ x, d: Math.abs(m.index(x.id) - i) + m.rng() * 0.5 })).sort((a, b) => a.d - b.d).map((y) => y.x) : shuffled(near, m.rng);
    // The verse just before the shown one is offered only when nothing else is left.
    const cands = [...base.filter((x) => m.index(x.id) !== i - 1), ...base.filter((x) => m.index(x.id) === i - 1)];
    const own = leadKey(v.text);
    const wrong: Opt[] = [];
    for (const x of cands) {
      if (wrong.length === (m.harder ? 4 : 3)) break;
      const o = openingOpt(m, x);
      if (words(o.text).length < 4 || m.lx.alike(x.text, r.text) || leadKey(o.text) === own || [right, ...wrong].some((y) => leadKey(y.text) === leadKey(o.text)) || [right, ...wrong].some((y) => jaccard(words(y.text), words(o.text)) > 0.45 || words(y.text).slice(0, 4).join() === words(o.text).slice(0, 4).join())) continue;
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
