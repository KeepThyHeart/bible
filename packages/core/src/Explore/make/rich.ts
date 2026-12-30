/**
 * Verses as the made questions use them: the clean `text` (for matching words) plus styled runs (for display).
 * Spans are word indices over the whitespace split of `text` (see `Data/Text/VerseFormatting.ts`). Rich runs keep the
 * text's characters and offsets, so a position found in `text` is the same in the runs. The divine name shows as
 * "Lord" in a `divine_name` run (small caps in the Bible pane), never as plain "Lord".
 */
import type { RichRun, RichText } from '../play';
import { chaptersFor } from './shared';
import { chaptersTouched, kjvVerseIndex, booksOfRanges, rangesContain } from '../ranges';
import type { ExploreTextPort } from '../generators';
import type { VerseRange } from '../types';

export type Style = NonNullable<RichRun['s']>;
export interface Verse {
  id: number;
  text: string;
  spans?: ReadonlyArray<{ type: string; start: number; end: number }>;
}

const DIVINE_CAPS = /^[^\p{L}]*(LORD|GOD|JEHOVAH|YAHWEH)[^\p{L}]*$/u;

const titleCase = (w: string): string => {
  const i = w.search(/\p{L}/u);
  return i < 0 ? w : w.slice(0, i) + w.slice(i, i + 1).toUpperCase() + w.slice(i + 1).toLowerCase();
};

const cache = new WeakMap<Verse, RichText>();

/** Runs of a verse with its styles. Priority when words carry several: divine name, supplied, words of Christ. */
export function richOf(v: Verse): RichText {
  const hit = cache.get(v);
  if (hit) return hit;
  const styleAt = new Map<number, Style>();
  const rank: Record<string, number> = { divine_name: 3, supplied: 2, words_of_christ: 1 };
  for (const sp of v.spans ?? []) {
    const r = rank[sp.type];
    if (!r) continue;
    for (let i = sp.start; i <= sp.end; i++) if ((rank[styleAt.get(i) ?? ''] ?? 0) < r) styleAt.set(i, sp.type as Style);
  }
  const pieces: Array<{ t: string; s?: Style }> = [];
  let pos = 0, w = 0;
  const ws: Array<{ t: string; s?: Style; at: number }> = [];
  for (const m of v.text.matchAll(/\S+/g)) {
    let s = styleAt.get(w);
    // A version whose clean text prints the divine name in capitals (LORD) and carries no span for it.
    if (!s && DIVINE_CAPS.test(m[0])) s = 'divine_name';
    if (s === 'divine_name') {
      // Punctuation around the name is not part of it ("Lord;" is the name and a semicolon).
      const [, head = '', core = '', tail = ''] = /^([^\p{L}]*)(.*?)([^\p{L}]*)$/u.exec(m[0]) ?? [];
      if (head) ws.push({ t: head, at: m.index! });
      ws.push({ t: titleCase(core || m[0]), s, at: m.index! + head.length });
      if (tail) ws.push({ t: tail, at: m.index! + head.length + core.length });
    } else ws.push({ t: m[0], ...(s ? { s } : {}), at: m.index! });
    w++;
  }
  ws.forEach((x, i) => {
    if (x.at > pos) {
      const prev = ws[i - 1];
      const same = prev && prev.s === x.s && x.s;
      pieces.push({ t: v.text.slice(pos, x.at), ...(same ? { s: x.s } : {}) });
    }
    pieces.push({ t: x.t, ...(x.s ? { s: x.s } : {}) });
    pos = x.at + x.t.length;
  });
  if (pos < v.text.length) pieces.push({ t: v.text.slice(pos) });
  const out = merge(pieces);
  cache.set(v, out);
  return out;
}

export function merge(runs: ReadonlyArray<RichRun>): RichText {
  const out: RichText = [];
  for (const r of runs) {
    if (!r.t) continue;
    const last = out[out.length - 1];
    if (last && last.s === r.s) last.t += r.t;
    else out.push(r.s ? { t: r.t, s: r.s } : { t: r.t });
  }
  return out;
}

export const plain = (r: RichText): string => r.map((x) => x.t).join('');
export const plainRich = (t: string): RichText => (t ? [{ t }] : []);

export function sliceRich(r: RichText, a: number, b: number): RichText {
  const out: RichRun[] = [];
  let at = 0;
  for (const run of r) {
    const s = Math.max(a, at), e = Math.min(b, at + run.t.length);
    if (e > s) out.push(run.s ? { t: run.t.slice(s - at, e - at), s: run.s } : { t: run.t.slice(s - at, e - at) });
    at += run.t.length;
  }
  return merge(out);
}

export function concatRich(...parts: RichText[]): RichText { return merge(parts.flat()); }

/** Replace character ranges (non-overlapping) by unstyled text. */
export function replaceRich(r: RichText, edits: ReadonlyArray<{ start: number; end: number; text: string }>): RichText {
  let out: RichText = [];
  let at = 0;
  for (const e of [...edits].sort((x, y) => x.start - y.start)) {
    out = concatRich(out, sliceRich(r, at, e.start), plainRich(e.text));
    at = e.end;
  }
  return concatRich(out, sliceRich(r, at, plain(r).length));
}

export function capFirst(r: RichText): RichText {
  const copy = r.map((x) => ({ ...x }));
  for (const run of copy) {
    const m = /^([\u201c\u2018(]*)(\p{Ll})/u.exec(run.t);
    if (m) { run.t = m[1]! + m[2]!.toUpperCase() + run.t.slice(m[0].length); break; }
    if (run.t.trim()) break;
  }
  return copy;
}

const BARE_HEAD = /^[\s\u201c\u201d"\u2018\u2019'(,;:\u2014-]+/u;
const BARE_TAIL = /[\s\u201c\u201d"\u2018\u2019'),;:.!?\u2014-]+$/u;
export const bare = (s: string): string => s.replace(BARE_HEAD, '').replace(BARE_TAIL, '');

/** At most `max` words around a place in the text, cut at punctuation when it can be: character range and whether "…" belongs at each end. */
export function excerptRange(text: string, at = 0, max = 38): { a: number; z: number; lead: boolean; trail: boolean } {
  const w = [...text.matchAll(/\S+/g)];
  if (w.length <= max) return { a: 0, z: text.length, lead: false, trail: false };
  let i = w.findIndex((m) => m.index! + m[0].length > at);
  if (i < 0) i = 0;
  let a = Math.max(0, Math.min(i - Math.floor(max / 2), w.length - max)), z = Math.min(w.length, a + max);
  for (let k = a; k < i - 5; k++) if (k > 0 && /[,;:.!?]$/.test(w[k - 1]![0])) { a = k; break; }
  for (let k = z; k > i + 6; k--) if (/[,;:.!?\u201d]$/.test(w[k - 1]![0])) { z = k; break; }
  return { a: w[a]!.index!, z: w[z - 1]!.index! + w[z - 1]![0].length, lead: a > 0, trail: z < w.length };
}

export function excerptRich(r: RichText, at = 0, max = 38): RichText {
  const t = plain(r);
  const x = excerptRange(t, at, max);
  if (!x.lead && !x.trail) return r;
  return concatRich(x.lead ? plainRich('\u2026 ') : [], sliceRich(r, x.a, x.z), x.trail ? plainRich(' \u2026') : []);
}
export const excerpt = (text: string, at = 0, max = 38): string => plain(excerptRich(plainRich(text), at, max));

/** The start of a text, cut at punctuation or a content word, never on "of the": rich and plain. */
export function openingRich(r: RichText, n = 11, isContent: (w: string) => boolean): RichText {
  const text = plain(r);
  const w = text.split(' ');
  let cut = false, slice = text;
  if (w.length > n) {
    let k = n;
    for (let i = n; i > 5; i--) if (/[,;:.!?]$/.test(w[i - 1]!)) { k = i; break; }
    while (k > 4 && k === n && !isContent(bare(w[k - 1]!))) k--;
    slice = w.slice(0, k).join(' ');
    cut = true;
  }
  const head = BARE_HEAD.exec(slice)?.[0].length ?? 0;
  const tail = BARE_TAIL.exec(slice)?.index ?? slice.length;
  const body = sliceRich(r, head, Math.max(head, tail));
  return capFirst(cut ? concatRich(body, plainRich(' \u2026')) : body);
}

// ---- verses from the text port ----

/** Chapters of the section's verses, loaded once; the makers read them synchronously afterwards. */
export class VerseStore {
  private readonly by = new Map<number, Verse>();
  private readonly done = new Set<string>();
  constructor(private readonly text: ExploreTextPort, private readonly translation: string) {}

  async ensure(ranges: readonly VerseRange[]): Promise<void> {
    if (ranges.length === 0) return;
    const index = kjvVerseIndex(booksOfRanges(ranges));
    const chapters = chaptersFor({ text: this.text, translation: this.translation });
    for (const c of chaptersTouched(index, ranges)) {
      const key = `${c.book}:${c.chapter}`;
      if (this.done.has(key)) continue;
      for (const v of await chapters.get(c.book * 1000 + c.chapter)) {
        this.by.set(v.id, { id: v.id, text: v.text, ...(v.spans ? { spans: v.spans } : {}) });
      }
      this.done.add(key);
    }
  }
  /** Put verses in directly (a text that is already in memory). */
  add(verses: Iterable<Verse>): void { for (const v of verses) this.by.set(v.id, v); }
  get size(): number { return this.by.size; }
  get(id: number): Verse | undefined { return this.by.get(id); }
  /** Every loaded verse, in order (the whole badge when `prepare` ran): the glue vocabulary and attested phrases read these. */
  all(): Verse[] { return [...this.by.values()].sort((a, b) => a.id - b.id); }
  /** Loaded verses inside the ranges, in order. */
  list(ranges: readonly VerseRange[]): Verse[] {
    return [...this.by.values()].filter((v) => rangesContain(ranges, v.id)).sort((a, b) => a.id - b.id);
  }
}

/**
 * Word-indexed spans from the Bible pane's HTML (`<span class="divine-name|supplied|christ-words">`), for a text
 * port that has only `text_html`. The words are counted as the whitespace split of the tag-free text.
 */
export function spansFromHtml(html: string): Array<{ type: Style; start: number; end: number }> {
  const names: Record<string, Style> = { 'divine-name': 'divine_name', supplied: 'supplied', 'christ-words': 'words_of_christ' };
  const stack: Array<Style | null> = [];
  const out: Array<{ type: Style; start: number; end: number }> = [];
  const hit = new Map<Style, Set<number>>();
  let word = -1, inWord = false;
  for (const m of html.matchAll(/<(\/?)span\b([^>]*)>|<[^>]*>|([^<]+)/g)) {
    if (m[3] !== undefined) {
      for (const part of m[3].split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) { inWord = false; continue; }
        if (!inWord) { word++; inWord = true; }
        for (const s of stack) if (s) (hit.get(s) ?? hit.set(s, new Set()).get(s)!).add(word);
      }
    } else if (m[0].startsWith('<span') || m[0].startsWith('</span')) {
      if (m[1]) stack.pop();
      else stack.push(Object.entries(names).find(([c]) => new RegExp(`class="[^"]*\\b${c}\\b`).test(m[2] ?? ''))?.[1] ?? null);
    }
  }
  for (const [type, set] of hit) {
    const ws = [...set].sort((a, b) => a - b);
    let start = ws[0]!, prev = start;
    for (const x of ws.slice(1)) { if (x !== prev + 1) { out.push({ type, start, end: prev }); start = x; } prev = x; }
    if (ws.length) out.push({ type, start, end: prev });
  }
  return out.sort((a, b) => a.start - b.start);
}
