/**
 * Keyword search over a downloaded Bible, for when the server cannot be reached.
 *
 * The server's keyword search uses full-text indexes (stemming, close spellings, operators) that are
 * never downloaded, so offline it answered nothing at all. This is the plain version: every word of
 * the query must appear in the verse as a whole word (case and accents ignored), and a "quoted
 * phrase" must appear as written. No stemming: "shepherd" does not find "shepherds". It runs in the
 * Bible worker over the verse text of the downloaded copy, a few tens of milliseconds for a whole
 * Bible.
 */

export interface LocalQuery {
  /** Single words, each of which must appear as a whole word. */
  words: string[];
  /** Quoted phrases, each of which must appear as written (whole words at its ends). */
  phrases: string[];
}

/** Lower case, accents removed: what both sides of a comparison go through. */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Tags and entities out of stored verse text, so markup never matches or splits a word. */
export function plainText(s: string): string {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const WORD = /[\p{L}\p{N}']+/gu;

/**
 * The query's words and quoted phrases. Search operators the server understands (AND, OR, NOT, -,
 * *) are not supported offline: AND is dropped (every word is required anyway), and the others are
 * read as plain words.
 */
export function parseLocalQuery(query: string): LocalQuery {
  const phrases: string[] = [];
  const rest = query.replace(/"([^"]*)"/g, (_, p: string) => {
    const words = fold(p).match(WORD);
    if (words?.length) phrases.push(words.join(' '));
    return ' ';
  });
  const words = (fold(rest).match(WORD) ?? []).filter(w => w !== 'and');
  return { words: [...new Set(words)], phrases: [...new Set(phrases)] };
}

export function isEmptyQuery(q: LocalQuery): boolean {
  return q.words.length === 0 && q.phrases.length === 0;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** One pattern per term, matching it as whole words with any spacing between a phrase's words. */
function termPatterns(q: LocalQuery): RegExp[] {
  const terms = [...q.phrases, ...q.words];
  return terms.map(t => new RegExp(
    `(?<![\\p{L}\\p{N}'])${t.split(' ').map(escapeRegExp).join('\\s+')}(?![\\p{L}\\p{N}'])`,
    'u',
  ));
}

/** A matcher for folded plain text: true when every term of the query is present. */
export function compileMatcher(q: LocalQuery): (foldedPlain: string) => boolean {
  const patterns = termPatterns(q);
  return (text) => patterns.every(p => p.test(text));
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The verse's plain text with each match wrapped in <mark>, HTML-escaped. Matching runs on the folded
 * text; folding keeps every character in place for the Latin, Greek and Cyrillic text this is
 * used on, so the match positions carry over to the original. Where folding changes the length
 * (rare), the text is returned unmarked rather than marked in the wrong place.
 */
export function highlight(plain: string, q: LocalQuery): string {
  const folded = fold(plain);
  if (folded.length !== plain.length) return escapeHtml(plain);
  const ranges: Array<[number, number]> = [];
  for (const p of termPatterns(q)) {
    const g = new RegExp(p.source, 'gu');
    for (const m of folded.matchAll(g)) ranges.push([m.index!, m.index! + m[0].length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  let out = '';
  let at = 0;
  for (const [start, end] of ranges) {
    if (start < at) continue; // overlapping terms: the first one marked wins
    out += escapeHtml(plain.slice(at, start)) + '<mark>' + escapeHtml(plain.slice(start, end)) + '</mark>';
    at = end;
  }
  return out + escapeHtml(plain.slice(at));
}
