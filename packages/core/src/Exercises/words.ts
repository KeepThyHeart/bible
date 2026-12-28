/**
 * Word comparison for typed answers. `normalizeWord` and `wordsMatch` are copied from `@bible/memory`
 * (`core/exercises/normalize.ts`), which depends on this package and so cannot be imported here: case and
 * punctuation at the edges of a word are ignored; interior apostrophes, hyphens and accents are kept.
 * `typedWordMatches` is the lenient form Explore's typed blanks use: it also ignores accents and allows one
 * slip in words of five or more letters. Memory is not changed.
 */

/** Characters that may be shaved off either end of a token. */
export const EDGE_PUNCTUATION = ',.;:!?"\'()[]{}<>*/\\|_~+=&@#$%^`-«»‹›…¶§†‡';

/** Punctuation folds: [code point, replacement]. No letters. */
const FOLD_TABLE: ReadonlyArray<readonly [number, string]> = [
  [0x2018, "'"], [0x2019, "'"], [0x201a, "'"], [0x201b, "'"], [0x2032, "'"],
  [0x201c, '"'], [0x201d, '"'], [0x201e, '"'], [0x201f, '"'], [0x2033, '"'],
  [0x2010, '-'], [0x2011, '-'], [0x2012, '-'], [0x2013, '-'], [0x2014, '-'], [0x2015, '-'], [0x2212, '-'],
  [0x00a0, ' '], [0x2007, ' '], [0x2009, ' '], [0x200a, ' '], [0x202f, ' '], [0x3000, ' '],
  [0x00ad, ''], [0x200b, ''], [0x200c, ''], [0x200d, ''], [0xfeff, ''],
];

const CHAR_FOLDS: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const [code, to] of FOLD_TABLE) map[String.fromCharCode(code)] = to;
  return map;
})();

function fold(word: string): string {
  if (typeof word !== 'string') return '';
  let out = '';
  for (const ch of word) {
    const mapped = CHAR_FOLDS[ch];
    if (mapped !== undefined) { out += mapped; continue; }
    const code = ch.charCodeAt(0);
    out += code <= 0x1f || code === 0x7f ? ' ' : ch;
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/** Fold, then remove punctuation from both ends. Case is preserved. */
export function stripEdgePunctuation(word: string): string {
  const folded = fold(word);
  let start = 0;
  let end = folded.length;
  while (start < end && EDGE_PUNCTUATION.indexOf(folded.charAt(start)) !== -1) start += 1;
  while (end > start && EDGE_PUNCTUATION.indexOf(folded.charAt(end - 1)) !== -1) end -= 1;
  return folded.slice(start, end);
}

export function normalizeWord(word: string): string {
  return stripEdgePunctuation(word).toLowerCase();
}

/** Memory's rule: equal after `normalizeWord`. Argument order (typed, target). */
export function wordsMatch(typed: string, target: string): boolean {
  const t = normalizeWord(typed);
  const g = normalizeWord(target);
  if (g === '') return fold(typed).toLowerCase() === fold(target).toLowerCase();
  if (t === '') return false;
  return t === g;
}

/** Lowercase, edge punctuation off, accents removed. */
export function looseWord(word: string): string {
  return normalizeWord(word).normalize('NFKD').replace(/\p{M}+/gu, '').normalize('NFKC');
}

/** Optimal string alignment distance (one transposition counts as one slip). */
function distance(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  const m = x.length;
  const n = y.length;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => { const r = new Array<number>(n + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= n; j++) d[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[m]![n]!;
}

/** Minimum letters in the target for one slip to be allowed. */
export const SLIP_MIN_LETTERS = 5;

/** The typed-blank rule: case, edge punctuation and accents ignored; one slip allowed in words of 5+ letters. */
export function typedWordMatches(typed: string, target: string): boolean {
  if (wordsMatch(typed, target)) return true;
  const t = looseWord(typed);
  const g = looseWord(target);
  if (g === '' || t === '') return false;
  if (t === g) return true;
  return Array.from(g).length >= SLIP_MIN_LETTERS && distance(t, g) <= 1;
}
