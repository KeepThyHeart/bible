/**
 * The first step of a section: its order, from the whole to the parts. In turn: the parts of the outline in order; the events of each
 * run of neighboring lines in order; before them, which part each event belongs to (`sort.ts`); last, events from all over the section in order. Each asks
 * something the ones before did not. `part.<line key>`; the parts in order are `order.<part key>-...`.
 */
import { shuffled } from '../../Exercises/rng';
import type { ChoicePlay, PlayQuestion } from '../play';
import type { VerseRange } from '../types';
import { cardOf, orderOf, verseLines } from './list';
import { overlap } from './order';
import type { Line, Maker } from './maker';
import { titleWords } from './choice';

const ORDER_MIN = 3;
/** Most lines in one question: still one phone screen. */
const ORDER_MAX = 6;
const ORDER_MAX_LONG = 7;

/** The parts of the outline as lines (key, title, the verses of their lines). Empty when the list has none. */
export function partLines(m: Maker): Line[] {
  return (m.env.list?.groups ?? []).map((g, i) => {
    const own = m.list.filter((e) => e.group === g.key);
    return { key: g.key, sortOrder: i, text: g.title, unordered: false, verseStart: Math.min(...own.map((e) => e.verseStart)), verseEnd: Math.max(...own.map((e) => e.verseEnd)) };
  }).filter((p) => Number.isFinite(p.verseStart));
}

/** The verses of each part, from its first line to its last. Verses between two parts belong to neither: who knows where the one ends? */
export function partRanges(m: Maker): Array<{ key: string; title: string; ranges: VerseRange[] }> {
  return partLines(m).map((p) => ({ key: p.key, title: p.text, ranges: [{ start: p.verseStart, end: p.verseEnd }] }));
}

/** Neighboring lines in runs of 3 to 6, cut between parts where that fits. */
export function runsOf(lines: readonly Line[]): Line[][] {
  const max = lines.length > 24 ? ORDER_MAX_LONG : ORDER_MAX;
  const blocks: Line[][] = [];
  for (const l of lines) {
    const last = blocks[blocks.length - 1];
    if (last && last[0]!.group !== undefined && last[0]!.group === l.group) last.push(l); else blocks.push([l]);
  }
  const small = blocks.flatMap((b) => {
    if (b.length <= max) return [b];
    const n = Math.ceil(b.length / max), size = Math.ceil(b.length / n);
    return Array.from({ length: n }, (_, i) => b.slice(i * size, (i + 1) * size));
  });
  const out: Line[][] = [];
  for (const b of small) {
    const last = out[out.length - 1];
    if (last && last.length + b.length <= max && (last.length < 4 || b.length < ORDER_MIN)) last.push(...b); else out.push([...b]);
  }
  // A short rest joins the run before, or takes its last lines.
  const end = out[out.length - 1], before = out[out.length - 2];
  if (end && before && end.length < ORDER_MIN) end.unshift(...before.splice(before.length - (ORDER_MIN - end.length)));
  return out.filter((r) => r.length >= ORDER_MIN);
}

const keyOf = (ls: readonly Line[]) => `order:${ls.map((e) => e.key).join()}`;

function ordered(m: Maker, ls: Line[], again = false): PlayQuestion | null {
  const all = [...ls].sort((a, b) => a.verseStart - b.verseStart);
  const verses = verseLines(m, all), got = verses ?? all;
  // The same verses were put in order before.
  if (!again && verses && m.sets.some((s) => overlap(verses.map((e) => e.verseStart), s))) return null;
  if (got.length < ORDER_MIN || m.used.has(keyOf(got)) || got.some((e, i) => i > 0 && !m.apart(got[i - 1]!, e))) return null;
  m.used.add(keyOf(got));
  return orderOf(m, got);
}

/** The whole of a short list, for the Review. */
export const orderAll = (m: Maker): PlayQuestion | null => (m.ordered().length <= ORDER_MAX_LONG ? ordered(m, m.ordered()) ?? orderMixed(m, 4) : null);

/**
 * Events from all over the section, one of each part where there are enough; the least asked first. `again`: also verses put in order before;
 * `fresh`: nothing when only verses of an order asked before are left.
 */
export function orderMixed(m: Maker, size = 5, again = false, fresh = false): PlayQuestion | null {
  const all = m.ordered().filter((e) => m.inPart(e.key)), cards = all.filter((e) => cardOf(m, e));
  // Verses and written lines are not mixed: with enough lines that can stand as their verse, only those.
  const lines = cards.length >= 4 ? cards : all;
  const n = Math.min(size, lines.length);
  if (n < ORDER_MIN) return null;
  for (let t = 0; t < 12; t++) {
    const rank = (e: Line) => (m.events.get(e.key) ?? 0) + m.rng() * 0.45;
    const pool = lines.map((e) => ({ e, r: rank(e) })).sort((a, b) => a.r - b.r).map((x) => x.e);
    const got: Line[] = [];
    for (const e of pool) if (got.length < n && !got.some((x) => x.group !== undefined && x.group === e.group)) got.push(e);
    for (const e of pool) if (got.length < n && !got.includes(e)) got.push(e);
    // Not mostly the verses of an order asked before, while there are others.
    const verses = (verseLines(m, [...got].sort((a, b) => a.verseStart - b.verseStart)) ?? []).map((e) => e.verseStart);
    if (!again && (fresh || t < 8) && m.listSets.some((s) => overlap(verses, s))) continue;
    const q = ordered(m, got, again);
    if (q) return q;
  }
  return null;
}

/** `part`: one event, and which part of the outline it belongs to. Not when only the right title shares a word with it. */
export function partQ(m: Maker, want?: string): ChoicePlay | null {
  const parts = partLines(m);
  if (parts.length < 4) return null;
  for (const e of shuffled(m.ordered().filter((x) => x.group && m.inPart(x.key)), m.rng).sort((a, b) => (m.events.get(a.key) ?? 0) - (m.events.get(b.key) ?? 0))) {
    if (want ? e.key !== want : m.used.has(`part:${e.key}`)) continue;
    const at = parts.findIndex((p) => p.key === e.group);
    if (at < 0 || (!want && (m.answers.get(`part:${e.group}`) ?? 0) > 0)) continue;
    const wrong = parts.map((p, i) => ({ p, d: Math.abs(i - at) + m.rng() * 1.5 })).filter((x) => x.p !== parts[at]).sort((a, b) => a.d - b.d).slice(0, 3).map((x) => x.p.text);
    const mine = titleWords(m, e.text);
    const shared = (t: string) => titleWords(m, t).filter((w) => mine.includes(w)).length;
    if (shared(parts[at]!.text) > 0 && !wrong.some((t) => shared(t) >= shared(parts[at]!.text))) continue;
    const q = m.choice({
      maker: 'part', kind: 'place', tier: 1, prompt: `part.${m.kind}`, id: `part.${e.key}`, verses: [e.verseStart],
      right: { text: parts[at]!.text }, wrong: wrong.map((text) => ({ text })), passage: [{ t: e.text }],
    });
    if (!q) continue;
    m.used.add(`part:${e.key}`);
    m.answers.set(`part:${e.group}`, 1);
    m.events.set(e.key, (m.events.get(e.key) ?? 0) + 0.5);
    return q;
  }
  return null;
}

/** The questions of the outline step, in the order they build on one another. `room`: how many fit. */
export function outlineQs(m: Maker, room: number, short = false, sorts: () => Array<PlayQuestion | null> = () => []): PlayQuestion[] {
  const lines = m.ordered();
  if (lines.length < ORDER_MIN) return [];
  const parts = partLines(m);
  // With few parts the mixed one would repeat a run asked just before: the Review asks it.
  const mixed = !short && (parts.length > 3 || lines.length > 11) ? 1 : 0;
  const out: PlayQuestion[] = [];
  const add = (q: PlayQuestion | null) => { if (q && out.length < room) out.push(q); };
  if (!short && parts.length >= ORDER_MIN) {
    if (parts.length <= ORDER_MAX_LONG) add(ordered(m, parts));
    else { const half = Math.ceil(parts.length / 2); add(ordered(m, parts.slice(0, half))); add(ordered(m, parts.slice(half - 1))); }
  }
  // A short section: one half, then the other; the whole comes in the Review.
  if (short && lines.length <= ORDER_MAX_LONG) {
    if (lines.length < 2 * ORDER_MIN) { add(ordered(m, [...lines])); return out; }
    const half = Math.ceil(lines.length / 2);
    add(ordered(m, lines.slice(0, half))); add(ordered(m, lines.slice(half)));
    return out;
  }
  // The events under their parts; where that cannot be asked, two events one by one.
  let which = short ? 0 : 2;
  if (!short) for (const q of sorts()) if (q) { add(q); which = 0; }
  const fit = Math.max(1, room - out.length - mixed - which);
  const runs: Line[][] = [];
  const all = runsOf(lines);
  // Where the verses of a run are too long for one question, two halves ask all of it, while there is room.
  all.forEach((r, i) => {
    const half = Math.ceil(r.length / 2), rest = all.length - i - 1;
    const cut = r.length >= 2 * ORDER_MIN && runs.length + 2 + rest <= fit && (verseLines(m, r)?.length ?? r.length) < r.length && !!verseLines(m, r.slice(0, half)) && !!verseLines(m, r.slice(half));
    runs.push(...(cut ? [r.slice(0, half), r.slice(half)] : [r]));
  });
  runs.slice(0, fit).forEach((r, i) => { add(ordered(m, r)); if (which && i < which) add(partQ(m)); });
  if (mixed) add(orderMixed(m, 5, false, true) ?? partQ(m) ?? orderMixed(m));
  return out;
}
