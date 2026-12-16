/**
 * Is a meaning ("Ideas") search query probably not English?
 *
 * The installed `nomic-embed-text-v1` pack (and the in-browser / on-server
 * engines on the web) understand English only. When one of them answers a query
 * in another language the hits are poor, so the apps show a one-line notice
 * (they never block the search). This is the single place that decides.
 *
 * Heuristic (deliberately simple; a false "non-English" only adds a notice):
 *  1. A query with no Latin-script letter at all (Cyrillic, CJK, Arabic,
 *     Hebrew, Devanagari, Persian ...) is non-English.
 *  2. Otherwise, when the UI language is English the query is taken as English
 *     (an English reader typing "Jesús" should not be nagged).
 *  3. Otherwise (a non-English UI, Latin letters) the query is English only if it
 *     contains at least one word of {@link COMMON_ENGLISH_WORDS}.
 * An empty query (no letters) is not flagged.
 */

/**
 * Common English words that are NOT also common Spanish, Portuguese, French,
 * Italian or German words (so "a", "me", "no", "he", "in", "son", "sin", "come",
 * "die", "was" ... are left out on purpose). One hit anywhere in the query marks it English.
 */
export const COMMON_ENGLISH_WORDS: ReadonlySet<string> = new Set([
  'the', 'and', 'of', 'to', 'is', 'are', 'for', 'that', 'this', 'these', 'those',
  'what', 'how', 'why', 'who', 'whom', 'which', 'when', 'where', 'with', 'without',
  'my', 'your', 'you', 'we', 'they', 'their', 'his', 'her', 'our', 'its',
  'from', 'about', 'does', 'did', 'can', 'will', 'would', 'should', 'could',
  'not', 'have', 'has', 'been', 'being', 'be', 'if', 'then', 'than', 'but',
  'love', 'god', 'lord', 'faith', 'hope', 'peace', 'fear', 'forgive', 'forgiveness',
  'verses', 'verse', 'wrong', 'anxious', 'anxiety', 'comfort',
]);

const LATIN_LETTER = /\p{Script=Latin}/u;
const WORD = /\p{L}+/gu;

/** Primary language subtag of a locale code: `pt-BR` gives `pt`, `en` gives `en`. */
function primaryLanguage(code: string): string {
  return (code ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
}

export function isLikelyNonEnglishQuery(query: string, uiLanguage: string): boolean {
  const q = (query ?? '').normalize('NFC');
  if (!/\p{L}/u.test(q)) return false;
  if (!LATIN_LETTER.test(q)) return true;
  if (primaryLanguage(uiLanguage) === 'en') return false;
  const words = q.toLowerCase().match(WORD) ?? [];
  return !words.some((w) => COMMON_ENGLISH_WORDS.has(w));
}
