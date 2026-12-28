/** Verses whose text has words run together at a supplied-word span ("Agoodname", "isthe"): the text makers skip them. */
import { ENGLISH_SMALL_WORDS } from './lex';
import type { Verse } from './rich';

const COMMON = new Set('made man than that good name perfect what can do he is it be better thing great shall which any all one who not you him her are was his therewith thereon thereby thereto therefrom wherewith wherein whereby withal herewith plow plant'.split(' '));
const clean = (w: string): string => w.toLowerCase().replace(/[^\p{L}]/gu, '');

/** Can `t` be read as two or more known words run together? */
function segments(t: string, known: ReadonlySet<string>): boolean {
  const ok = (w: string) => known.has(w) && (w.length > 1 || w === 'a' || w === 'i');
  const memo = new Map<number, boolean>();
  const go = (at: number, parts: number): boolean => {
    if (at === t.length) return parts >= 2;
    const key = at * 10 + Math.min(parts, 2);
    if (memo.has(key)) return memo.get(key)!;
    let r = false;
    for (let e = at + 1; e <= t.length && !r; e++) if (ok(t.slice(at, e)) && go(e, parts + 1)) r = true;
    memo.set(key, r);
    return r;
  };
  return go(0, 0);
}

/** Words the verses of a section show outside supplied spans, plus small and common words. */
export function vocabulary(verses: readonly Verse[]): Set<string> {
  const known = new Set<string>([...ENGLISH_SMALL_WORDS, ...COMMON]);
  for (const v of verses) {
    const sup = new Set<number>();
    for (const s of v.spans ?? []) if (s.type === 'supplied') for (let i = s.start; i <= s.end; i++) sup.add(i);
    v.text.split(/\s+/).forEach((w, i) => { if (!sup.has(i)) { const c = clean(w); if (c) known.add(c); } });
  }
  return known;
}

/** True when a word of a supplied span is really several words with the spaces lost. */
export function hasGluedWords(v: Verse, known: ReadonlySet<string>): boolean {
  const sup = (v.spans ?? []).filter((s) => s.type === 'supplied');
  if (!sup.length) return false;
  const ws = v.text.split(/\s+/);
  for (const s of sup) {
    for (let i = s.start; i <= s.end; i++) {
      const c = clean(ws[i] ?? '');
      if (c.length >= 4 && !known.has(c) && segments(c, known)) return true;
    }
  }
  return false;
}
