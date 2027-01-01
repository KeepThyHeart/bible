/**
 * `sort`: cards to put under the part each belongs to, one tap a card. The cards come from one of three places: lines of the
 * outline (`list`), verses of the passage (`verses`), both under the titles of the outline's parts, or a classification written by
 * hand (its own key, 'c01'), which gives another question for every draw of cards. Id `sort.<source>.<card>-<card>-...`; the parts
 * shown are those of the cards, so the id alone rebuilds the question.
 *
 * Left out: a verse alike to one in another part, a verse between two parts (it belongs to neither), and a card that shares a word with its
 * own title and with no other title shown.
 */
import { shuffled } from '../../Exercises/rng';
import type { PlayQuestion, RichText, SortPlay } from '../play';
import { rangesContain } from '../ranges';
import type { VerseRange } from '../types';
import { placeQ, titleWords } from './choice';
import { jaccard } from './lex';
import type { Maker } from './maker';
import { partLines, partRanges } from './outline';
import { excerptRich, plain, richOf } from './rich';

const PARTS = 3, PARTS_BY_HAND = 4;
const CARDS = 6, VERSE_CARDS = 5, LEAST = 4;
const VERSE_WORDS = 34;

interface Card { key: string; bin: string; text: string; rich?: RichText; verses: VerseRange[] }
interface Source { key: string; kind: 'list' | 'verses' | 'hand'; ask: string; prompt?: string; bins: Array<{ key: string; title: string }>; cards: Card[] }

function listSource(m: Maker): Source | null {
  const ask = m.prompt(`sort.${m.kind}`), parts = partLines(m);
  if (!ask || parts.length < PARTS) return null;
  const cards = m.ordered().filter((e) => e.group).map((e) => ({ key: e.key, bin: e.group!, text: e.text, verses: [{ start: e.verseStart, end: e.verseEnd }] }));
  return { key: 'list', kind: 'list', ask, prompt: `sort.${m.kind}`, bins: parts.map((p) => ({ key: p.key, title: p.text })), cards };
}

function verseSource(m: Maker): Source | null {
  const ask = m.prompt('sort.verses'), parts = partRanges(m);
  if (!ask || parts.length < PARTS) return null;
  const partOf = (id: number) => parts.find((p) => rangesContain(p.ranges, id));
  const cards: Card[] = [];
  for (const v of m.in(m.env.section.ranges)) {
    const p = partOf(v.id);
    if (!p || !m.pickable(v.id) || rangesContain(m.noPlace, v.id) || m.countWords(v.text) < 7) continue;
    if (m.verses.some((x) => x.id !== v.id && !rangesContain(p.ranges, x.id) && m.lx.alike(x.text, v.text))) continue;
    const rich = excerptRich(richOf(v), 0, VERSE_WORDS);
    cards.push({ key: String(v.id), bin: p.key, text: plain(rich), rich, verses: [{ start: v.id, end: v.id }] });
  }
  return { key: 'verses', kind: 'verses', ask, prompt: 'sort.verses', bins: parts.map((p) => ({ key: p.key, title: p.title })), cards };
}

function handSources(m: Maker): Source[] {
  return (m.env.sorts ?? []).map((s) => ({
    key: s.key, kind: 'hand' as const, ask: s.ask, bins: s.bins,
    cards: s.items.flatMap((x): Card[] => {
      if (x.text) return [{ key: x.key, bin: x.in, text: x.text, verses: x.verses }];
      const v = x.verses[0] && m.store.get(x.verses[0].start);
      if (!v || !m.pickable(v.id)) return [];
      const rich = excerptRich(richOf(v), 0, VERSE_WORDS);
      return [{ key: x.key, bin: x.in, text: plain(rich), rich, verses: x.verses }];
    }),
  }));
}

function build(m: Maker, s: Source, cards: readonly Card[], keep = false): SortPlay | null {
  const bins = s.bins.filter((b) => cards.some((c) => c.bin === b.key));
  if (bins.length < 2) return null;
  let order = shuffled(cards, m.rng);
  // Dealt part by part, each card would tell the next one.
  for (let t = 0; t < 8 && !keep && order.every((c, i) => i === 0 || s.bins.findIndex((b) => b.key === c.bin) >= s.bins.findIndex((b) => b.key === order[i - 1]!.bin)); t++) order = shuffled(cards, m.rng);
  const sorted = [...cards].sort((a, b) => s.cards.indexOf(a) - s.cards.indexOf(b));
  return {
    id: `sort.${s.key}.${sorted.map((c) => c.key).join('-')}`, kind: 'sort', form: 'sort', tier: s.kind === 'verses' ? 2 : 1, maker: 'sort', ...(s.prompt ? { prompt: s.prompt } : {}),
    ask: s.ask, bins: bins.map((b) => b.title), items: order.map((c) => c.text), of: order.map((c) => bins.findIndex((b) => b.key === c.bin)),
    ...(order.some((c) => c.rich) ? { itemsRich: order.map((c) => c.rich ?? [{ t: c.text }]), itemRefs: order.map((c) => (c.rich ? m.refOf(c.verses[0]!.start) : '')) } : {}),
    verses: sorted.flatMap((c) => c.verses), ...(m.harder ? { harder: true } : {}),
  };
}

/** The sets of cards asked before from one source: a new draw shares at most half its cards with each of them. */
const earlier = (m: Maker, key: string): string[][] => [...m.used].filter((k) => k.startsWith(`sort:${key}.`)).map((k) => k.slice(key.length + 6).split('-'));

function draw(m: Maker, s: Source): SortPlay | null {
  const before = earlier(m, s.key);
  const asked = (c: Card) => (s.kind === 'list' ? m.events.get(c.key) ?? 0 : s.kind === 'verses' ? (m.shown.get(Number(c.key)) ?? 0) + (m.stepShown.get(Number(c.key)) ?? 0) * 3 : before.filter((b) => b.includes(c.key)).length * 2);
  const most = s.kind === 'verses' ? VERSE_CARDS : CARDS;
  for (let t = 0; t < 20; t++) {
    const rank = new Map(s.cards.map((c) => [c, asked(c) + m.rng() * 1.2]));
    const free = s.bins.filter((b) => s.cards.some((c) => c.bin === b.key));
    const n = Math.min(free.length, s.kind === 'hand' ? PARTS_BY_HAND : PARTS);
    const picked = shuffled(free, m.rng).slice(0, n);
    const titles = picked.map((b) => ({ b, w: titleWords(m, b.title) }));
    const fair = (c: Card) => {
      // Cards written by hand were weighed by the writer.
      if (s.kind === 'hand') return true;
      const mine = titleWords(m, c.text), hits = (w: string[]) => w.filter((x) => mine.includes(x)).length;
      const own = hits(titles.find((x) => x.b.key === c.bin)!.w);
      return own === 0 || titles.some((x) => x.b.key !== c.bin && hits(x.w) >= own);
    };
    const pool = s.cards.filter((c) => picked.some((b) => b.key === c.bin) && fair(c)).sort((a, b) => rank.get(a)! - rank.get(b)!);
    const got: Card[] = [];
    const fits = (c: Card) => !got.includes(c) && !got.some((g) => g.bin !== c.bin && jaccard(m.lx.content(g.text), m.lx.content(c.text)) > 0.45);
    for (const b of picked) { const c = pool.find((x) => x.bin === b.key && fits(x)); if (c) got.push(c); }
    if (got.length < Math.min(n, 2)) continue;
    for (const c of pool) if (got.length < most && fits(c) && got.filter((g) => g.bin === c.bin).length < 3) got.push(c);
    if (got.length < LEAST || new Set(got.map((c) => c.bin)).size < Math.min(n, PARTS)) continue;
    if (before.some((b) => got.filter((c) => b.includes(c.key)).length * 2 > got.length)) continue;
    const q = build(m, s, got);
    if (!q) return null;
    m.used.add(`sort:${q.id.slice(5)}`);
    for (const c of got) {
      if (s.kind === 'list') m.events.set(c.key, (m.events.get(c.key) ?? 0) + 0.5);
      if (s.kind === 'verses') { m.saw(Number(c.key), 'sort'); m.stepPrinted.add(Number(c.key)); }
    }
    return q;
  }
  return null;
}

/** One classification written by hand, by its key. */
export function sortByHand(m: Maker, key: string): SortPlay | null {
  const s = handSources(m).find((x) => x.key === key);
  return s ? draw(m, s) : null;
}
export const sortLines = (m: Maker): SortPlay | null => { const s = listSource(m); return s && draw(m, s); };
export const sortVerses = (m: Maker): SortPlay | null => { const s = verseSource(m); return s && draw(m, s); };

/**
 * The turn of `sort` in reviews: the source asked least so far (by hand, outline lines, verses). Where none can be made (a short passage
 * without parts), "Which part is this from?" takes its place.
 */
export function sortQ(m: Maker, range: readonly VerseRange[]): PlayQuestion | null {
  const all = [...handSources(m), listSource(m), verseSource(m)].filter((s): s is Source => !!s);
  const ranked = shuffled(all, m.rng).sort((a, b) => earlier(m, a.key).length - earlier(m, b.key).length);
  for (const s of ranked) { const q = draw(m, s); if (q) return q; }
  return placeQ(m, range);
}

/** Verses under the parts, else one verse and its part. */
export const sortVersesQ = (m: Maker, range: readonly VerseRange[]): PlayQuestion | null => sortVerses(m) ?? placeQ(m, range);

/** The question of an id, or null when a card or its part is gone. */
export function sortOf(m: Maker, source: string, keys: readonly string[]): SortPlay | null {
  const s = [...handSources(m), listSource(m), verseSource(m)].find((x) => x?.key === source);
  const cards = keys.map((k) => s?.cards.find((c) => c.key === k));
  return s && cards.length >= 2 && cards.every((c): c is Card => !!c) ? build(m, s, cards) : null;
}
