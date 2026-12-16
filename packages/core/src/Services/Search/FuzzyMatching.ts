/**
 * The rules that decide what counts as an approximate ("fuzzy") keyword match.
 *
 * Kept apart from `BibleSearchService` so they can be tested on their own and
 * read in one place. Three questions are answered here:
 *
 *  1. Is a word in a verse a *form* of a query term? ("loveth" is a form of
 *     "loved"; "lovingkindness" and "knowledge" are not forms of "love" and
 *     "know".) See {@link isWordForm}.
 *  2. Which query terms carry meaning? Stop words never do. See
 *     {@link isStopWord}.
 *  3. Which real word did a misspelled term mean? Only a word from the
 *     module's own vocabulary, with the same first letter, within an edit
 *     distance that grows with the term's length. See {@link suggestCorrection}.
 *
 * English only, like the stop-word list; for other languages the word-form
 * rule still accepts the bare term and plain `s`/`es` plurals.
 */
import { ENGLISH_STOP_WORDS } from './StopWords';

/** Words too common in Bible English to say anything about a match, beyond the general list. */
const ARCHAIC_STOP_WORDS = new Set([
  'thou', 'thee', 'thy', 'thine', 'ye', 'unto', 'hath', 'doth', 'shalt', 'wilt', 'art', 'o',
]);

/** True for a word that says nothing about whether a verse matches (`the`, `so`, `unto`, ...). */
export function isStopWord(term: string): boolean {
  const t = term.toLowerCase();
  return ENGLISH_STOP_WORDS.has(t) || ARCHAIC_STOP_WORDS.has(t);
}

/**
 * The part of a word that its inflected forms share: "loved" -> "lov"
 * (love, loved, loveth, loving, lovers). Only strips a suffix when at least
 * three letters remain, so short words are left alone.
 */
export function stemPrefix(term: string): string {
  const t = term.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const suffix of ['eth', 'est', 'ing', 'ed', 'es', 'ly', 's', 'e']) {
    if (t.endsWith(suffix) && t.length - suffix.length >= 3) return t.slice(0, -suffix.length);
  }
  return t;
}

/**
 * Endings that turn a stem into one of its inflections. Deliberately short:
 * anything longer ("-ful", "-ness", "-ledge", "-ty") makes a different word,
 * and a match on a different word is exactly the noise this rule is here to
 * stop ("faith" -> "faithfully", "know" -> "knowledge", "seven" -> "seventy",
 * "again" -> "against").
 */
const WORD_FORM_SUFFIXES = new Set([
  '', 'e', 's', 'es', 'ed', 'd', 'eth', 'est', 'ing', 'er', 'ers', 'en', 'n', 'ly', 'y',
]);

/**
 * Whether `word` (lower case) is an inflected form of the stem `prefix` (as
 * made by {@link stemPrefix}): the stem itself, or the stem plus one short
 * inflectional ending, allowing a doubled final consonant ("sin" -> "sinned").
 */
export function isWordForm(word: string, prefix: string): boolean {
  if (!prefix || !word.startsWith(prefix)) return false;
  let rest = word.slice(prefix.length);
  const last = prefix[prefix.length - 1];
  if (rest.length > 1 && rest[0] === last && !'aeiou'.includes(last)) rest = rest.slice(1);
  return WORD_FORM_SUFFIXES.has(rest);
}

/**
 * The most edits a misspelling of a word this long may be from the word it
 * means. Short words get none: one edit away from a three-letter word is
 * almost every other three-letter word ("God" -> "god", "nod", "rod", "goat").
 */
export function maxEditsForLength(length: number): number {
  if (length < 4) return 0;
  if (length <= 5) return 1;
  if (length <= 8) return 2;
  return 3;
}

/**
 * Optimal-string-alignment edit distance (Levenshtein plus swapping two
 * adjacent letters, so "beleive" is one edit from "believe"). Stops early and
 * returns `max + 1` once the distance is known to exceed `max`.
 */
export function editDistance(a: string, b: string, max = Number.MAX_SAFE_INTEGER): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prevPrev: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prevPrev[j - 2] + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prevPrev = prev;
    prev = cur;
  }
  return prev[b.length];
}

/** A module's words, lower case, each with how many times it occurs. */
export type Vocabulary = Map<string, number>;

/** Lower-case words of a plain or lightly marked-up text. */
export function wordsOf(text: string): string[] {
  return text.replace(/<[^>]*>/g, ' ').toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

/** Count the words of `texts` (verse texts) into a {@link Vocabulary}. */
export function buildVocabulary(texts: Iterable<string>): Vocabulary {
  const vocab: Vocabulary = new Map();
  for (const text of texts) {
    for (const word of wordsOf(text)) vocab.set(word, (vocab.get(word) ?? 0) + 1);
  }
  return vocab;
}

/**
 * The vocabulary words within `maxEdits` of `term` that share its first
 * letter, nearest first (then most frequent). `term` itself is never listed.
 */
export function nearWords(term: string, vocab: Vocabulary, maxEdits: number): Array<{ word: string; distance: number; count: number }> {
  const t = term.toLowerCase();
  if (maxEdits <= 0 || t.length === 0) return [];
  const out: Array<{ word: string; distance: number; count: number }> = [];
  for (const [word, count] of vocab) {
    if (word === t || word[0] !== t[0]) continue;
    if (Math.abs(word.length - t.length) > maxEdits) continue;
    const distance = editDistance(t, word, maxEdits);
    if (distance <= maxEdits) out.push({ word, distance, count });
  }
  return out.sort((a, b) => a.distance - b.distance || b.count - a.count || (a.word < b.word ? -1 : 1));
}

/**
 * The word a misspelled `term` most likely meant, or `undefined`.
 *
 * - A term the vocabulary already has is not a misspelling: `undefined`.
 * - Stop words and words shorter than four letters are never corrected.
 * - Otherwise: the nearest vocabulary word with the same first letter, within
 *   {@link maxEditsForLength} edits; ties go to the more frequent word.
 */
export function suggestCorrection(term: string, vocab: Vocabulary): string | undefined {
  const t = term.toLowerCase();
  if (vocab.has(t) || isStopWord(t)) return undefined;
  return nearWords(t, vocab, maxEditsForLength(t.length))[0]?.word;
}
