/** Made `name` and `number` questions: a verse with one gap (design-content.md section 2). */
import { shuffled } from '../../Exercises/rng';
import type { CatalogEntry } from '../content';
import type { ChoicePlay } from '../play';
import type { VerseRange } from '../types';
import { GAP, fold, numberKey, numbersIn, showNumber } from './lex';
import type { FormHit } from './lex';
import type { Maker, Opt } from './maker';
import { excerptRich, replaceRich, richOf } from './rich';
import type { Verse } from './rich';

const plural = (s: string): boolean => /s$/i.test(s) || /^(brethren|children|men|oxen|kine)$/i.test(s);

/**
 * Wrong choices for `e` in this verse, most tempting first: entries of the same passage, then near it, then
 * elsewhere, about as common as the answer. Never: an entry that also stands in this verse, the same person or place
 * under another name (`same`), an entry marked `kin`. Grammar must not give it away (number, "a"/"an").
 */
export function rivals(m: Maker, e: CatalogEntry, v: Verse, hit: FormHit): string[] {
  const present = new Set(m.entries.filter((x) => x.verses.includes(v.id) || m.hits(x, v.text).length).map((x) => m.root(x)));
  const groups = [e.group, e.also].filter((g): g is string => !!g);
  const vowel = (s: string) => /^[aeiou]/i.test(s);
  const article = /\b(an?)\s+$/i.exec(v.text.slice(0, hit.start))?.[1];
  const rank = (x: CatalogEntry): number => {
    const inSec = x.verses.some((id) => m.byId.has(id));
    const near = Math.min(...x.verses.map((id) => Math.abs(Math.floor(id / 1000) - Math.floor(v.id / 1000))));
    return (inSec ? 0 : near <= 4 ? 1.2 : near <= 12 ? 2 : 3) + Math.min(1.5, Math.abs(Math.log2(Math.max(1, x.verses.length) / Math.max(1, e.verses.length))) * 0.3) + m.rng() * 0.9;
  };
  const fit = (x: CatalogEntry) => {
    if (x.quiet || x.type !== e.type || m.root(x) === m.root(e) || present.has(m.root(x)) || (e.kin ?? []).includes(x.key) || (x.kin ?? []).includes(e.key)) return null;
    const f = m.formsOf(x).filter((s) => !['thing', 'people'].includes(e.type) || (plural(s) === plural(hit.text) && s.split(' ').length <= hit.text.split(' ').length + 1));
    const s = f.find((t) => !article || vowel(t) === (article.length === 2));
    return s ? { text: s, root: m.root(x), rank: rank(x) } : null;
  };
  type Cand = NonNullable<ReturnType<typeof fit>>;
  const ok = (list: CatalogEntry[]): Cand[] => list.map(fit).filter((x): x is Cand => !!x).sort((a, b) => a.rank - b.rank);
  const list = ok(m.entries.filter((x) => (x.group && groups.includes(x.group)) || (x.also && groups.includes(x.also))));
  // Names may fall back to the rest of their type; things never do: a wrong kind of thing gives the answer away.
  if (list.length < 3 && e.type !== 'thing' && e.group !== 'women') list.push(...ok(m.entries.filter((x) => x.group !== 'women' && !groups.includes(x.group))));
  const out: Cand[] = [];
  // A rival that holds the answer as a word ("summer fruit" for "fruit"), or the other way round, would fit as well.
  const inside = (a: string, b: string) => new RegExp(`(^|[^\\p{L}])${fold(b).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(fold(a));
  for (const x of list) if (!inside(x.text, hit.text) && !inside(hit.text, x.text) && !out.some((y) => y.root === x.root || fold(y.text) === fold(x.text))) out.push(x);
  return out.slice(0, 3).map((x) => x.text);
}

/** The gap begins a sentence: every choice then starts with a capital, or the case gives the answer away. */
export const startsSentence = (text: string, at: number): boolean => /(^|[.!?:])["\u201c\u2018'\s]*$/.test(text.slice(0, at));

const PROMPT_TYPE: Record<string, string> = { person: 'person', place: 'place', people: 'people', thing: 'thing' };

export function name(m: Maker, range: readonly VerseRange[], types: string[] = ['person', 'place', 'people', 'thing']): ChoicePlay | null {
  const found: Array<{ v: Verse; e: CatalogEntry; h: FormHit[] }> = [];
  for (const v of m.pool(range, 'name', 8)) {
    for (const e of m.entries) {
      if (e.quiet || !types.includes(e.type) || !e.verses.includes(v.id) || !m.inPart(e.key) || (m.want?.entry && e.key !== m.want.entry)) continue;
      const root = m.root(e);
      if ((m.answers.get(root) ?? 0) >= m.maxAnswer || m.stepAnswers.has(root)) continue;
      const h = m.hits(e, v.text);
      // A common word with a capital inside the sentence is a title of God (Father, Spirit): never a gap.
      if (e.type === 'thing' && h.some((x) => /^\p{Lu}/u.test(x.text) && x.start > 0 && !/[.!?:\u201c\u2018]\s*[\u201c\u2018]?$/.test(v.text.slice(0, x.start).trimEnd() + (/[\u201c\u2018]$/.test(v.text.slice(0, x.start)) ? '\u201c' : '')))) continue;
      if (h.length === 1 || (h.length === 2 && fold(h[0]!.text) === fold(h[1]!.text))) found.push({ v, e, h });
    }
  }
  // Names of people and places before things; rarer answers before common ones.
  const n = (x: { v: Verse; e: CatalogEntry }) => (m.stepShown.get(x.v.id) ?? 0) * 3 + (m.shown.get(x.v.id) ?? 0) + (m.answers.get(m.root(x.e)) ?? 0) * 2 + (x.e.type === 'thing' ? 1 : 0) + m.rng() * 2.5;
  for (const { v, e, h } of found.map((x) => ({ ...x, n: n(x) })).sort((a, b) => a.n - b.n)) {
    const wrong = rivals(m, e, v, h[0]!);
    if (wrong.length < 3) continue;
    const gapped = replaceRich(richOf(v), h.map((x) => ({ start: x.start, end: x.end, text: GAP })));
    const root = m.root(e);
    const q = m.choice({
      maker: 'name', tier: e.type === 'thing' ? 2 : 1, prompt: `name.${PROMPT_TYPE[e.type] ?? 'thing'}`, id: `name.${v.id}.${e.key}`, verses: [v.id],
      right: { text: h[0]!.text }, wrong: wrong.map((text) => ({ text })), passage: excerptRich(gapped, h[0]!.start),
      typed: [...new Set([h[0]!.text, ...m.formsOf(e)])], capitalize: startsSentence(v.text, h[0]!.start),
    });
    if (!q) continue;
    m.answers.set(root, (m.answers.get(root) ?? 0) + 1); m.stepAnswers.add(root); m.saw(v.id, 'name');
    return q;
  }
  return null;
}

export function number(m: Maker, range: readonly VerseRange[]): ChoicePlay | null {
  for (const v of m.pool(range, 'number', 7)) {
    const here = numbersIn(v.text);
    for (const n of shuffled(here, m.rng)) {
      const key = numberKey(n.value, n.ordinal);
      const own = m.numbers.find((x) => x.key === key);
      if (!own?.verses.includes(v.id) || !m.inPart(key) || (m.want?.number && key !== m.want.number) || (m.answers.get(key) ?? 0) >= 2 || m.stepAnswers.has(key) || (n.value < 4 && !n.ordinal)) continue;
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
      m.answers.set(key, (m.answers.get(key) ?? 0) + 1); m.stepAnswers.add(key); m.saw(v.id, 'number');
      return q;
    }
  }
  return null;
}
