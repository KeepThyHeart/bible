/**
 * `furthest`: "Which verse is furthest from the rest in the Bible?" Four verses without references until answered: three from
 * one division, one from another division of the same book. A division is a "know" step or a whole section. The odd verse is
 * farther (in verses) from each of the three than the three are from one another, and at least `MIN_FURTHEST` away.
 * Id `furthest.<a>-<b>-<c>-<odd>` (the three in order).
 */
import { shuffled } from '../../Exercises/rng';
import type { OddPlay } from '../play';
import { bookOf, kjvVerseIndex, rangesContain } from '../ranges';
import type { VerseRange } from '../types';
import type { VerseIndex } from '../ranges';
import type { Maker } from './maker';
import { richOf } from './rich';
import type { Verse } from './rich';
import { one } from './shared';

export const MIN_FURTHEST = 5;
export const FURTHEST_MIN_WORDS = 6;
export const FURTHEST_MAX_WORDS = 45;

/** Does the distance rule hold for these three and the odd verse? */
export function furthestHolds(index: VerseIndex, three: readonly number[], odd: number, factor = 1): boolean {
  const o = (id: number) => index.ordinal(id);
  const ords = three.map(o);
  const od = o(odd);
  if (od === undefined || ords.some((x) => x === undefined)) return false;
  const xs = ords as number[];
  const among = Math.max(...xs) - Math.min(...xs);
  const away = Math.min(...xs.map((x) => Math.abs(x - od)));
  return away > among * factor && away >= MIN_FURTHEST;
}

const fitsWords = (m: Maker, v: Verse): boolean => m.countWords(v.text) >= FURTHEST_MIN_WORDS && m.countWords(v.text) <= FURTHEST_MAX_WORDS && m.pickable(v.id) && !rangesContain(m.noPlace, v.id);

/** The question over these four verses (the three in order, then the odd one), or null when a text is missing. */
export function furthestOf(m: Maker, ids: readonly number[]): OddPlay | null {
  const ask = m.prompt('furthest');
  if (!ask || ids.length !== 4) return null;
  const vs = ids.map((id) => m.store.get(id));
  if (vs.some((v) => !v)) return null;
  const opt = (v: Verse) => ({ text: v.text, ref: m.refOf(v.id), rich: richOf(v) });
  const all = shuffled(vs as Verse[], m.rng);
  if (new Set(all.map((v) => v.text)).size !== 4) return null;
  return {
    id: `furthest.${ids.join('-')}`, kind: 'odd', form: 'odd', tier: 3, maker: 'furthest', prompt: 'furthest', verses: ids.map(one),
    ask, options: all.map(opt), correct: all.findIndex((v) => v.id === ids[3]), ...(m.harder ? { harder: true } : {}),
  };
}

/** `read`: the verses read so far, in a step that comes before the rest of the passage; the three are taken from them. */
export function furthestQ(m: Maker, _range?: readonly unknown[], read?: readonly VerseRange[]): OddPlay | null {
  void _range;
  const known = (v: Verse) => !read || rangesContain(read, v.id);
  if (!m.prompt('furthest')) return null;
  const sec = m.env.section;
  const book = bookOf(sec.ranges[0]?.start ?? 0);
  if (!book) return null;
  const index = kjvVerseIndex([book]);
  const know = (sec.steps ?? []).filter((s) => s.stage === 'know' && s.ranges.length).map((s) => m.verses.filter((v) => rangesContain(s.ranges, v.id) && fitsWords(m, v)));
  const sameBook = m.env.badge.def.sections.filter((s) => !s.required && s.key !== sec.key && s.ranges.some((r) => bookOf(r.start) === book));
  const elsewhere = sameBook.flatMap((s) => m.store.list(s.ranges)).filter((v) => !m.byId.has(v.id) && fitsWords(m, v));
  const own = m.verses.filter((v) => fitsWords(m, v));
  const usable = (v: Verse) => (m.shown.get(v.id) ?? 0) < m.maxShown && (m.stepShown.get(v.id) ?? 0) < 2;
  // Both kinds of division when there are two; the one tried first alternates.
  const kinds: Array<'steps' | 'section'> = shuffled(['steps', 'section'] as const, m.rng).filter((k) => (k === 'steps' ? know.filter((x) => x.filter(known).length >= 3).length > 0 && know.filter((x) => x.length > 0).length > 1 : own.filter(known).length >= 3 && elsewhere.length > 0));
  for (const kind of kinds) {
    for (let t = 0; t < 40; t++) {
      let triple: Verse[], odd: Verse | undefined;
      if (kind === 'steps') {
        const homes = know.map((x) => x.filter(known)).filter((x) => x.length >= 3);
        const home = shuffled(homes, m.rng)[0]!;
        triple = shuffled(home, m.rng).slice(0, 3).sort((a, b) => a.id - b.id);
        const away = shuffled(know.filter((x) => x.length > 0 && !x.includes(home[0]!)).flat(), m.rng).filter((v) => !home.includes(v));
        odd = away[0];
      } else {
        triple = shuffled(own.filter(known), m.rng).slice(0, 3).sort((a, b) => a.id - b.id);
        odd = shuffled(elsewhere, m.rng)[0];
      }
      if (!odd || triple.length < 3 || ![...triple, odd].every(usable)) continue;
      const all = [...triple, odd];
      const key = triple.map((v) => v.id).join('-');
      if (m.used.has(`furthest:${key}`) || new Set(all.map((v) => v.id)).size !== 4) continue;
      if (all.some((a, i) => all.some((b, j) => j < i && m.lx.alike(a.text, b.text)))) continue;
      // Inside one section there is no break to help: the odd verse stands at least twice as far as the three are apart.
      if (!furthestHolds(index, triple.map((v) => v.id), odd.id, kind === 'steps' ? 2 : 1)) continue;
      const q = furthestOf(m, [...triple.map((v) => v.id), odd.id]);
      if (!q) continue;
      m.used.add(`furthest:${key}`);
      for (const v of all) m.saw(v.id, 'furthest');
      return q;
    }
  }
  return null;
}
