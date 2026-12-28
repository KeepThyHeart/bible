/**
 * Made questions from a section's ordered list (design-content.md section 2): `tells`, `which_verse`, `after`,
 * `before`, `first`, `last`, `order`. Each line has an anchor, the verse in its range that shares most words with it,
 * and the anchor must belong to no other line. Lines that share verses are never compared; `unordered` lines never
 * stand in order questions.
 */
import { shuffled } from '../../Exercises/rng';
import type { ChoicePlay, SequencePlay } from '../play';
import { rangesContain } from '../ranges';
import type { VerseRange } from '../types';
import { alikeIn } from './util';
import type { Line, Maker, Opt } from './maker';
import { excerptRich, plainRich, richOf } from './rich';
import { one } from './shared';

const prompt = (m: Maker, maker: string) => `${maker}.${m.kind}`;
const line = (x: Line): Opt => ({ text: x.text });

function owned(m: Maker, e: Line, id: number): boolean { return m.list.some((x) => x !== e && id >= x.verseStart && id <= x.verseEnd); }

/** Where in the verse the line is about: the character offset of the densest cluster of the line's words. */
export function focusAt(m: Maker, verse: string, lineText: string): number {
  const stems = m.lx.content(lineText).map((w) => w.slice(0, Math.max(4, w.length - 2)));
  const toks = [...verse.matchAll(/\S+/g)];
  const hit = toks.map((t) => { const w = m.lx.content(t[0])[0]; return !!w && stems.some((x) => w.startsWith(x)); });
  let best = -1, bestN = 0;
  hit.forEach((h, i) => {
    if (!h) return;
    let n = 0;
    for (let k = Math.max(0, i - 10); k <= Math.min(toks.length - 1, i + 10); k++) if (hit[k]) n++;
    if (n > bestN) { best = i; bestN = n; }
  });
  return best < 0 ? 0 : toks[best]!.index!;
}

export function tells(m: Maker, range: readonly VerseRange[]): ChoicePlay | null {
  for (const e of m.subject(range, 'tells')) {
    const v = m.anchors.get(e.key);
    if (!v || !m.pickable(v.id) || !m.room(v.id) || owned(m, e, v.id)) continue;
    const wrong = m.pick(m.neighbors(e, (x) => m.apart(x, e)).slice(0, m.harder ? 4 : 3));
    if (wrong.length < 3) continue;
    const q = m.choice({ maker: 'tells', tier: 1, prompt: prompt(m, 'tells'), id: `tells.${e.key}`, verses: [v.id], right: line(e), wrong: wrong.map(line), passage: excerptRich(richOf(v), focusAt(m, v.text, e.text), 40) });
    if (!q) continue;
    m.took(e, 'tells'); m.saw(v.id, 'tells');
    return q;
  }
  return null;
}

export function which_verse(m: Maker, range: readonly VerseRange[]): ChoicePlay | null {
  const good = (e: Line) => { const v = m.anchors.get(e.key); return !!v && m.pickable(v.id) && m.countWords(v.text) <= 28 && m.countWords(v.text) >= 6 && !owned(m, e, v.id); };
  for (const e of m.subject(range, 'which_verse')) {
    if (!good(e)) continue;
    const v = m.anchors.get(e.key)!;
    if (!m.room(v.id)) continue;
    const wrong: Opt[] = [];
    for (const x of m.neighbors(e, (y) => m.apart(y, e) && good(y))) {
      const w = m.anchors.get(x.key)!;
      if (wrong.length < (m.harder ? 4 : 3) && !alikeIn(m, w.text, v.text) && !wrong.some((o) => o.text === w.text)) wrong.push({ text: w.text, rich: richOf(w) });
    }
    if (wrong.length < 3) continue;
    const q = m.choice({
      maker: 'which_verse', tier: 2, prompt: prompt(m, 'which_verse'), id: `which_verse.${e.key}`, verses: [v.id],
      right: { text: v.text, rich: richOf(v) }, wrong: m.pick(wrong), passage: plainRich(e.text), capitalize: true,
    });
    if (!q) continue;
    m.took(e, 'which_verse'); m.saw(v.id, 'which_verse');
    return q;
  }
  return null;
}

/** `after` and `before`; the harder `after` asks for the line two on ("two after"). */
function beside(m: Maker, range: readonly VerseRange[], dir: 1 | -1): ChoicePlay | null {
  const maker = dir > 0 ? 'after' : 'before';
  const two = dir > 0 && m.harder;
  const reach = two ? 2 : 1, list = m.ordered();
  for (const e of m.subject(range, maker)) {
    const i = list.indexOf(e), r = list[i + dir * reach], mid = list[i + dir];
    const pair = two ? `pair2:${i}` : `pair:${Math.min(i, i + dir)}`;
    if (i < 0 || !r || !m.apart(e, r) || m.used.has(pair)) continue;
    const ok = (x: Line) => x !== r && list.includes(x) && m.apart(x, e) && m.apart(x, r);
    // "Two after": the line right after is the tempting wrong choice.
    const near = m.neighbors(e, ok);
    const pool = two && mid && ok(mid) ? [mid, ...near.filter((x) => x !== mid)] : near;
    const wrong = two && mid && ok(mid) ? [mid, ...m.pick(near.filter((x) => x !== mid).slice(0, 4), 2)] : m.pick(pool.slice(0, m.harder ? 4 : 3));
    if (wrong.length < 3) continue;
    const q = m.choice({
      maker, tier: 2, prompt: two ? prompt(m, 'after2') : prompt(m, maker), id: two ? `after.${e.key}.two` : `${maker}.${e.key}`,
      verses: [m.anchorId(e), m.anchorId(r)], right: line(r), wrong: wrong.map(line), passage: plainRich(e.text),
    });
    if (!q) continue;
    m.used.add(pair); m.took(e, maker);
    return q;
  }
  return null;
}
export const after = (m: Maker, range: readonly VerseRange[]) => beside(m, range, 1);
export const before = (m: Maker, range: readonly VerseRange[]) => beside(m, range, -1);

/** `n` lines of the range, none sharing verses, in list order; null when they cannot be had. */
function some(m: Maker, range: readonly VerseRange[], n: number, maker: string): Line[] | null {
  const list = m.ordered().filter((e) => { const a = m.anchors.get(e.key); return !!a && rangesContain(range, a.id) && m.inPart(e.key); });
  for (let t = 0; t < 20 && list.length >= n; t++) {
    let got: Line[];
    const forced = maker === 'first' || maker === 'last' ? m.want?.line : undefined;
    if (forced) {
      // Rebuilding by id: the wanted line, with lines after it (first) or before it (last).
      const sorted = [...list].sort((a, b) => a.verseStart - b.verseStart);
      const at = sorted.findIndex((e) => e.key === forced);
      if (at < 0) return null;
      const others = shuffled(maker === 'first' ? sorted.slice(at + 1) : sorted.slice(0, at), m.rng).slice(0, n - 1);
      if (others.length < n - 1) return null;
      got = [...others, sorted[at]!].sort((a, b) => a.verseStart - b.verseStart);
    } else got = shuffled(list, m.rng).sort((a, b) => (m.events.get(a.key) ?? 0) - (m.events.get(b.key) ?? 0) + (m.rng() - 0.5) * 2).slice(0, n).sort((a, b) => a.verseStart - b.verseStart);
    const key = `${maker === 'order' ? 'order' : 'ends'}:${got.map((e) => e.key).join()}`;
    if (got.some((e, i) => i && !m.apart(got[i - 1]!, e)) || m.used.has(key)) continue;
    if (maker !== 'order') { const r = (maker === 'first' ? got[0]! : got[got.length - 1]!).key; if (m.used.has(`${maker}:${r}`) || m.stepEvents.has(r) || (m.events.get(r) ?? 0) >= m.maxEvent) continue; }
    m.used.add(key);
    return got;
  }
  return null;
}

function end(m: Maker, range: readonly VerseRange[], maker: 'first' | 'last'): ChoicePlay | null {
  if ((m.answers.get('ends') ?? 0) >= Math.max(2, Math.ceil(m.list.length / 3))) return null;
  const got = some(m, range, 4, maker) ?? some(m, m.env.section.ranges, 4, maker);
  if (!got) return null;
  const r = maker === 'first' ? got[0]! : got[got.length - 1]!;
  const q = m.choice({ maker, tier: 1, prompt: prompt(m, maker), id: `${maker}.${r.key}`, verses: [m.anchorId(r)], right: line(r), wrong: got.filter((e) => e !== r).map(line) });
  if (!q) return null;
  m.answers.set('ends', (m.answers.get('ends') ?? 0) + 1);
  m.took(r, maker);
  return q;
}
export const first = (m: Maker, range: readonly VerseRange[]) => end(m, range, 'first');
export const last = (m: Maker, range: readonly VerseRange[]) => end(m, range, 'last');

export function order(m: Maker, range: readonly VerseRange[]): SequencePlay | null {
  const got = (m.harder ? some(m, range, 5, 'order') : null) ?? some(m, range, 4, 'order') ?? some(m, range, 3, 'order');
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
