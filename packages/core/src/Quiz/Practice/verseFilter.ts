/** The shared verse filter (design section 3): which verses may be used as prompts or answers. */
import { MIN_GRAPHEMES_UNSPACED, MIN_WORDS, NEAR_DUPLICATE_JACCARD } from './rules';
import type { PracticeVerse } from './types';

/** Lowercased words of a text (letters and digits, any script). */
export function normalizeWords(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0);
}

function graphemeCount(text: string): number {
  const Seg = (Intl as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<unknown> } }).Segmenter;
  const compact = text.replace(/\s+/g, '');
  if (Seg) {
    let n = 0;
    for (const _ of new Seg(undefined, { granularity: 'grapheme' }).segment(compact)) { void _; n++; }
    return n;
  }
  return Array.from(compact).length;
}

function trigrams(words: string[]): Set<string> {
  const out = new Set<string>();
  if (words.length < 3) {
    if (words.length > 0) out.add(words.join(' '));
    return out;
  }
  for (let i = 0; i + 2 < words.length; i++) out.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of small) if (big.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * usable[i] for each verse (sorted by id): long enough, not excluded, and not a near-duplicate of an
 * earlier verse of the same book.
 */
export function computeUsable(verses: readonly PracticeVerse[], exclude: ReadonlySet<number>): boolean[] {
  const out: boolean[] = new Array(verses.length).fill(false);
  let book = -1;
  let index = new Map<string, number[]>();
  const grams: Array<Set<string> | undefined> = [];
  for (let i = 0; i < verses.length; i++) {
    const v = verses[i]!;
    if (v.book !== book) { book = v.book; index = new Map(); }
    if (exclude.has(v.id)) continue;
    const words = normalizeWords(v.text);
    const spaced = /\s/.test(v.text.trim());
    if (spaced ? words.length < MIN_WORDS : graphemeCount(v.text) < MIN_GRAPHEMES_UNSPACED) continue;
    const g = trigrams(spaced ? words : Array.from(v.text.replace(/\s+/g, '')));
    let dup = false;
    const seen = new Set<number>();
    for (const t of g) {
      for (const j of index.get(t) ?? []) {
        if (seen.has(j)) continue;
        seen.add(j);
        if (jaccard(g, grams[j]!) >= NEAR_DUPLICATE_JACCARD) { dup = true; break; }
      }
      if (dup) break;
    }
    // Index every verse with text (even a duplicate), so later copies compare to the first one too.
    grams[i] = g;
    for (const t of g) {
      const list = index.get(t);
      if (list) list.push(i); else index.set(t, [i]);
    }
    out[i] = !dup;
  }
  return out;
}
