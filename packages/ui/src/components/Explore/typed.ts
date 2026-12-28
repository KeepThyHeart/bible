/**
 * Word and phrase comparison for typed answers. The word rule is core's `typedWordMatches`
 * (`packages/core/src/Exercises/words.ts`): case, edge punctuation and accents ignored, one slip allowed
 * in words of five or more letters. `@bible/core/browser` does not export it yet, so this file keeps a
 * copy of that rule. When core exports it (for example as `Explore.typedWordMatches`), replace the two
 * functions below by a re-export; nothing else in the folder needs to change.
 */

const EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/** Lowercase, apostrophes and dashes folded, edge punctuation off, accents removed. */
export function looseWord(word: string): string {
  return word
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, '')
    .replace(EDGE, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .normalize('NFKC')
    .trim();
}

function distance(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) => {
    const r = new Array<number>(y.length + 1).fill(0);
    r[0] = i;
    return r;
  });
  for (let j = 0; j <= y.length; j++) d[0]![j] = j;
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[x.length]![y.length]!;
}

/** The typed-blank rule (same as core's `typedWordMatches`). */
export function typedWordMatches(typed: string, target: string): boolean {
  const t = looseWord(typed);
  const g = looseWord(target);
  if (t === '' || g === '') return false;
  if (t === g) return true;
  return Array.from(g).length >= 5 && distance(t, g) <= 1;
}

/** Equal after `looseWord`: no slip allowed (word bank picks). */
export function sameWord(a: string, b: string): boolean {
  const x = looseWord(a);
  return x !== '' && x === looseWord(b);
}

const ARTICLES = new Set(['the', 'a', 'an']);

function tokens(text: string): string[] {
  const all = text.split(/\s+/).map(looseWord).filter(Boolean);
  return all.length > 1 && ARTICLES.has(all[0]!) ? all.slice(1) : all;
}

/** A typed answer against the accepted ones: each word by `typedWordMatches`; a leading the/a/an is optional. */
export function typedAnswerMatches(typed: string, accepted: readonly string[]): boolean {
  const t = tokens(typed);
  if (t.length === 0) return false;
  return accepted.some((a) => {
    const g = tokens(a);
    return g.length === t.length && g.every((w, i) => typedWordMatches(t[i]!, w));
  });
}
