/**
 * `order`, the one maker over a section's ordered list (design-content.md section 2). Each line has an anchor, the verse in
 * its range that shares most words with it. Lines that share verses are never in one question; `unordered` lines never
 * stand in order questions. The cards are the verses themselves when every line stands for one verse, else the written lines:
 * never both in one question.
 */
import { shuffled } from '../../Exercises/rng';
import type { SequencePlay } from '../play';
import type { VerseRange } from '../types';
import type { Line, Maker } from './maker';
import { CARD_WORDS, alikeInOrder, cardWords, verseOrderOf } from './order';
import type { Verse } from './rich';
import { rangesContain } from '../ranges';
import { one } from './shared';

const prompt = (m: Maker, maker: string) => `${maker}.${m.kind}`;

const CARDS_MIN = 3;

/** The one verse a line stands for, when it can be a card: not one left out of ordering or of made questions. */
export function cardOf(m: Maker, e: Line): Verse | null {
  if (e.verseStart !== e.verseEnd || !m.list.some((x) => x.key === e.key) || rangesContain(m.noOrder, e.verseStart) || !m.pickable(e.verseStart)) return null;
  const v = m.byId.get(e.verseStart);
  return v && m.countWords(v.text) >= 4 ? v : null;
}

/** The lines of one verse each, when there are enough of them to ask for these rather than for a mixture. */
const ofOneVerse = (m: Maker, lines: readonly Line[], n: number): readonly Line[] => { const own = lines.filter((e) => cardOf(m, e)); return own.length >= n ? own : lines; };

/**
 * Of these lines, those to show as verses: lines of several verses and near repeats drop out, and with long verses there are
 * fewer cards (the lines and verses put in order most often go first, then the longest). Null when too little is left: the written lines are shown then.
 */
export function verseLines(m: Maker, got: readonly Line[]): Line[] | null {
  const own = got.filter((e) => cardOf(m, e));
  const several = got.filter((e) => e.verseStart !== e.verseEnd).length;
  if (own.length < CARDS_MIN || (several > 0 && own.length < 4 && own.length * 3 < got.length * 2)) return null;
  const kept: Line[] = [];
  for (const e of own) if (!kept.some((x) => alikeInOrder(m, cardOf(m, x)!, cardOf(m, e)!))) kept.push(e);
  const size = (e: Line) => cardWords(m, cardOf(m, e)!);
  const asked = (e: Line) => (m.events.get(e.key) ?? 0) + (m.sets.some((s) => s.includes(e.verseStart)) ? 0.5 : 0);
  while (kept.length > CARDS_MIN && kept.reduce((n, e) => n + size(e), 0) > CARD_WORDS) {
    const out = [...kept].sort((a, b) => asked(b) - asked(a) || size(b) - size(a))[0]!;
    kept.splice(kept.indexOf(out), 1);
  }
  return kept.length >= CARDS_MIN ? kept : null;
}

/** `n` lines of the range, none sharing verses, in list order; null when they cannot be had. */
function some(m: Maker, range: readonly VerseRange[], n: number): Line[] | null {
  const list = ofOneVerse(m, m.ordered().filter((e) => { const a = m.anchors.get(e.key); return !!a && rangesContain(range, a.id) && m.inPart(e.key); }), n);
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
  if (!got) return null;
  const cards = verseLines(m, got), key = `order:${(cards ?? got).map((e) => e.key).join()}`;
  if (cards && cards.length < got.length && m.used.has(key)) return null;
  m.used.add(key);
  return orderOf(m, cards ?? got);
}

/** The `order` question over these lines (in list order). Also used to rebuild one from its id. */
export function orderOf(m: Maker, got: Line[]): SequencePlay | null {
  const ask = m.prompt(prompt(m, 'order'));
  if (!ask) return null;
  got.forEach((e) => m.events.set(e.key, (m.events.get(e.key) ?? 0) + 0.5));
  const id = `order.${got.map((e) => e.key).join('-')}`;
  const cards = got.map((e) => cardOf(m, e));
  // (A question rebuilt from an older id may hold more verses than a screen takes.)
  if (cards.every((v): v is Verse => !!v) && cards.reduce((n, v) => n + cardWords(m, v), 0) <= CARD_WORDS * 1.3 && !cards.some((a, i) => cards.some((b, j) => j < i && alikeInOrder(m, a, b)))) {
    const q = verseOrderOf(m, cards);
    if (q) {
      m.listSets.push(cards.map((v) => v.id));
      for (const v of cards) m.stepPrinted.add(v.id);
      return { ...q, id, maker: 'order', tier: got.length > 3 ? 2 : 1 };
    }
  }
  if (got.every((e) => e.verseStart === e.verseEnd)) m.listSets.push(got.map((e) => e.verseStart));
  return {
    id, kind: 'sequence', form: 'sequence', tier: got.length > 3 ? 2 : 1, maker: 'order', prompt: prompt(m, 'order'),
    ask, items: got.map((e) => e.text), verses: got.map((e) => one(m.anchorId(e))), ...(m.harder ? { harder: true } : {}),
  };
}
