/** Made `number` questions: a verse of the official version with one number gapped (design-content.md section 2). */
import { shuffled } from '../../Exercises/rng';
import type { ChoicePlay } from '../play';
import type { VerseRange } from '../types';
import { GAP, numberKey, numbersIn, showNumber } from './lex';
import type { Maker, Opt } from './maker';
import { excerptRich, replaceRich, richOf } from './rich';

/** The verse is shown as the official version has it (the open one when that is not at hand). */
export function number(m: Maker, range: readonly VerseRange[]): ChoicePlay | null {
  for (const v0 of m.pool(range, 'number', 7)) {
    if (!m.want && ((m.stepShown.get(v0.id) ?? 0) > 0 || m.stepPrinted.has(v0.id))) continue;
    const src = m.source(v0.id);
    // Not where the same words were filled in already.
    if (!src || !m.pickableIn(src) || (!m.want && m.filled.includes(v0.id))) continue;
    const v = src.verse;
    const here = numbersIn(v.text);
    for (const n of shuffled(here, m.rng)) {
      const key = numberKey(n.value, n.ordinal);
      const own = m.numbers.find((x) => x.key === key);
      if (!own?.verses.includes(v.id) || !m.inPart(key) || (m.want?.number && key !== m.want.number) || (m.answers.get(key) ?? 0) >= 2 || m.stepAnswers.has(key) || (n.value < 4 && !n.ordinal) || n.value < 3 || m.titleNumbers.has(n.value)) continue;
      // The outline told it.
      if (!m.want && m.list.some((e) => v0.id >= e.verseStart && v0.id <= e.verseEnd && numbersIn(e.text).some((x) => x.value === n.value))) continue;
      // A number of a formula ("for three transgressions, and for four") is no fact worth asking.
      if (own.verses.filter((id) => m.byId.has(id)).length >= 4) continue;
      const same = here.filter((x) => x.value === n.value && x.ordinal === n.ordinal);
      if (same.length > 2) continue;
      const seen = new Set(here.map((x) => x.value));
      const cand = m.numbers.filter((x) => x.group === own.group && !seen.has(x.value!) && x.value! / n.value <= 6 && n.value / x.value! <= 6 && !(n.ordinal && x.value! > 31 && n.value <= 31))
        .map((x) => ({ v: x.value!, r: (x.verses.some((id) => m.byId.has(id)) ? 0 : 1.5) + Math.abs(Math.log(x.value! / n.value)) + m.rng() }))
        .sort((a, b) => a.r - b.r).map((x) => x.v);
      const step = n.value >= 1000 ? 100 : n.value >= 50 ? 10 : 1;
      for (const d of shuffled([step, -step, 2 * step, -2 * step, 3 * step], m.rng)) { const x = n.value + d; if (x > 1 && !seen.has(x) && !cand.includes(x)) cand.push(x); }
      const wrong = cand.slice(0, 3);
      if (wrong.length < 3) continue;
      const gapped = replaceRich(richOf(v), same.map((x) => ({ start: x.start, end: x.end, text: GAP })));
      const right: Opt = { text: showNumber(n.value, n.ordinal) };
      const q = m.choice({
        maker: 'number', tier: 2, prompt: 'number', id: `number.${v.id}.${key}`, verses: [v.id],
        right, wrong: wrong.map((x) => ({ text: showNumber(x, n.ordinal) })), passage: excerptRich(gapped, same[0]!.start),
        // Digits, the way the verse writes it ("an hundred and fifty"), and the bare digits of an ordinal.
        typed: [...new Set([right.text, v.text.slice(same[0]!.start, same[0]!.end), String(n.value)])],
      });
      if (!q) continue;
      m.answers.set(key, (m.answers.get(key) ?? 0) + 1); m.stepAnswers.add(key); m.saw(v0.id, 'number');
      return q;
    }
  }
  return null;
}
