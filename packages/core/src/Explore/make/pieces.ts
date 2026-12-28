/** Made `pieces` questions: one verse cut at its punctuation into 3-5 pieces to put in order (design-content.md section 2). */
import type { SequencePlay } from '../play';
import type { VerseRange } from '../types';
import { jaccard, words } from './lex';
import type { Maker } from './maker';
import { bare, richOf, sliceRich } from './rich';
import type { Verse } from './rich';

interface Span { a: number; z: number }
const BARE_HEAD = /^[\s\u201c\u201d"\u2018\u2019'(,;:\u2014-]+/u;
const BARE_TAIL = /[\s\u201c\u201d"\u2018\u2019'),;:.!?\u2014-]+$/u;

/** Pieces of a text as character ranges: cut after , ; : . ! ? and closing quotes, and after a dash; short ones joined; at most five. */
export function pieceSpans(text: string, count: (s: string) => number): Span[] {
  const cuts: Span[] = [];
  let at = 0;
  for (const m of text.matchAll(/(?<=[,;:.!?\u201d])\s+|(?<=\u2014)/g)) { cuts.push({ a: at, z: m.index! }); at = m.index! + m[0].length; }
  cuts.push({ a: at, z: text.length });
  let p = cuts.filter((x) => text.slice(x.a, x.z).trim());
  const n = (x: Span) => count(text.slice(x.a, x.z));
  while (p.length > 1 && p.some((x) => n(x) < 3)) {
    const i = p.findIndex((x) => n(x) < 3), j = i === 0 ? 0 : i - 1;
    p.splice(j, 2, { a: p[j]!.a, z: p[j + 1]!.z });
  }
  while (p.length > 5) {
    let i = 0;
    for (let k = 1; k < p.length - 1; k++) if (n({ a: p[k]!.a, z: p[k + 1]!.z }) < n({ a: p[i]!.a, z: p[i + 1]!.z })) i = k;
    p.splice(i, 2, { a: p[i]!.a, z: p[i + 1]!.z });
  }
  p = p.map((x) => {
    const s = text.slice(x.a, x.z);
    const head = BARE_HEAD.exec(s)?.[0].length ?? 0;
    const tail = BARE_TAIL.exec(s)?.index ?? s.length;
    return { a: x.a + head, z: x.a + Math.max(head, tail) };
  });
  return p;
}

export function pieces(m: Maker, range: readonly VerseRange[] | null, pool: Verse[] = m.pool(range ?? [], 'pieces', 10)): SequencePlay | null {
  for (const v of pool) {
    if (m.used.has(`pieces:${v.id}`) || m.countWords(v.text) > 45) continue;
    const spans = pieceSpans(v.text, (s) => m.countWords(s));
    const items = spans.map((x) => bare(v.text.slice(x.a, x.z)));
    if (items.length < 3 || items.some((a, i) => items.some((b, j) => j < i && jaccard(words(a), words(b)) > 0.5))) continue;
    const ask = m.prompt('pieces');
    if (!ask) return null;
    const rich = richOf(v);
    m.saw(v.id, 'pieces');
    return {
      id: `pieces.${v.id}`, kind: 'sequence', form: 'sequence', tier: 2, maker: 'pieces', prompt: 'pieces', ask,
      items, itemsRich: spans.map((x) => sliceRich(rich, x.a, x.z)), verses: [{ start: v.id, end: v.id }],
    };
  }
  return null;
}
