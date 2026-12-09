/**
 * Per-language keyword-search behaviour (task 0244, Part C).
 *
 * One place decides, from a module's `language_code`, how its text is
 * tokenized, how the text is prepared before it reaches the index, and how a
 * query term is turned into an FTS5 expression. The sidecar builder, the
 * highlighter, the query compiler and the book-level proximity index all call
 * these helpers, which is what keeps index time and query time in step.
 *
 * | language            | tokenizer                          | query terms                         |
 * |---------------------|------------------------------------|-------------------------------------|
 * | `en` (and unknown)  | `porter unicode61`                 | as typed (Porter stems on both ends) |
 * | `es`, `pt`, `ru`    | `unicode61 remove_diacritics 2`    | light stem, searched as `stem*`      |
 * | other Latin/Cyrillic| `unicode61 remove_diacritics 2`    | as typed                             |
 * | `hi`                | `unicode61 ... categories` (marks kept) | Snowball stem, searched as `stem*` |
 * | `zh`, `ja`          | `unicode61 remove_diacritics 2`    | a phrase of single characters        |
 *
 * CJK text has no spaces, so `unicode61` would index a whole clause as one
 * token. The index text gets a separator between consecutive CJK characters
 * (every character becomes a token) and a CJK query term becomes the FTS5
 * phrase of its characters. The trigram tokenizer is deliberately not used:
 * most Chinese words are two characters, which a 3-gram index cannot match.
 */

import { canonicalLanguage } from '../../../Text/language';
import { getStemmer } from '../../../Text/stemmers';
import { foldDevanagari } from '../../../Text/devanagari';

/** Tokenizer for English and any module with no (or an unrecognised) language. */
export const ENGLISH_TOKENIZER = 'porter unicode61';
/** Tokenizer for every other language. */
export const FOLDING_TOKENIZER = 'unicode61 remove_diacritics 2';

/**
 * Hindi (task 0262): `unicode61` treats combining marks (vowel signs, virama) as
 * separators, which would cut every Devanagari word into pieces, so marks are
 * declared token characters. Every caller splices the spec into a single-quoted
 * `tokenize = '...'` literal, so the quotes inside it are doubled. `remove_diacritics 2` stays for Latin text in the module.
 */
export const DEVANAGARI_TOKENIZER = "unicode61 remove_diacritics 2 categories ''L* N* Co Mn Mc''";

/** Zero-width space: an index separator that can be stripped back out of highlighted text. */
export const CJK_SEPARATOR_INVISIBLE = '​';

const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const CJK_RUN = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu;

/** Languages whose script is written without spaces. */
export function isCjkLanguage(language: string | undefined): boolean {
  const l = canonicalLanguage(language);
  return l === 'zh' || l === 'ja';
}

/** Does the language use the light-stem + prefix query strategy? */
export function usesQueryStemming(language: string | undefined): boolean {
  const l = canonicalLanguage(language);
  return l === 'es' || l === 'pt' || l === 'ru' || l === 'hi';
}

/** Hindi: the text is folded (ZWJ/ZWNJ, nukta, chandrabindu) before indexing and before querying. */
export function isHindiLanguage(language: string | undefined): boolean {
  return canonicalLanguage(language) === 'hi';
}

/** Is the module English (or has no language at all, which keeps the pre-0244 behaviour)? */
export function isEnglishLanguage(language: string | undefined): boolean {
  const l = canonicalLanguage(language);
  return l === '' || l === 'en';
}

/** The FTS5 tokenizer spec for a module language. */
export function tokenizerForLanguage(language: string | undefined): string {
  if (isHindiLanguage(language)) return DEVANAGARI_TOKENIZER;
  return isEnglishLanguage(language) ? ENGLISH_TOKENIZER : FOLDING_TOKENIZER;
}

export function containsCjk(text: string): boolean {
  return CJK_CHAR.test(text);
}

/**
 * Text as the index (and the highlighter's scratch table) should see it:
 * Russian `ё` becomes `е` (same length, so offsets are unchanged) and CJK
 * characters are separated. `separator` is a plain space for the index and
 * {@link CJK_SEPARATOR_INVISIBLE} for highlighting, so the inserted
 * characters can be removed again afterwards.
 */
export function prepareIndexText(text: string, language: string | undefined, separator = ' ', foldRussian = true): string {
  if (!text) return text;
  let out = text;
  const l = canonicalLanguage(language);
  if (l === 'ru' && foldRussian) out = out.replace(/ё/g, 'е').replace(/Ё/g, 'Е');
  if (l === 'hi') out = foldDevanagari(out);
  if ((l === 'zh' || l === 'ja') && CJK_CHAR.test(out)) out = out.replace(CJK_RUN, `$1${separator}`);
  return out;
}

/** Remove the separators {@link prepareIndexText} added with the invisible separator. */
export function stripInvisibleSeparators(text: string): string {
  return text.includes(CJK_SEPARATOR_INVISIBLE) ? text.split(CJK_SEPARATOR_INVISIBLE).join('') : text;
}

/** Fold a word the way the index will see it, for stemming (lower case; marks removed except Russian й). */
export function foldWord(word: string, language: string | undefined): string {
  const l = canonicalLanguage(language);
  const lower = word.toLowerCase();
  if (l === 'hi') return foldDevanagari(lower).normalize('NFC');
  if (l === 'ru') return lower.replace(/ё/g, 'е');
  return lower.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
}

/** The light stem of a plain word for a stemming language, or the folded word when it has none. */
export function stemWord(word: string, language: string | undefined): string {
  const folded = foldWord(word, language);
  const stem = getStemmer(language);
  return stem ? stem(folded) : folded;
}

/** A plain word (letters and digits only), as opposed to something with FTS5 syntax or punctuation in it. */
export function isPlainWord(term: string): boolean {
  return /^[\p{L}\p{N}\p{M}]+$/u.test(term);
}

/**
 * How a plain word is matched in a stemming-query language (es/pt/ru/hi): the key
 * and whether it is a prefix. A prefix only when the stemmer really cut a suffix
 * off a stem of 3+ letters, or the word is long (4+): `fe` must not become `fe*`
 * and match `feliz`. Russian words of three letters (`бог`, `сын`) are common and
 * inflect (`Сына`), so ru keeps its own floor of 3. Shared by the FTS5 compiler
 * and the in-book proximity scan so both agree.
 */
export function plainWordMatch(term: string, language: string | undefined): { key: string; prefix: boolean } {
  const folded = foldWord(term, language);
  const stem = stemWord(term, language);
  const stripped = stem.length < folded.length;
  // Russian and Hindi words of three characters are common and inflect.
  const lang = canonicalLanguage(language ?? '');
  const unstrippedMin = lang === 'ru' || lang === 'hi' ? 3 : 4;
  return (stripped && stem.length >= 3) || stem.length >= unstrippedMin
    ? { key: stem, prefix: true }
    : { key: folded, prefix: false };
}
