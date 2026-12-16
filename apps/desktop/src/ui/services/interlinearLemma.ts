/**
 * Lexical-form fallback for interlinear words with no surface text.
 *
 * The shipped KJV module carries a Greek surface word for the New Testament
 * but NOTHING for the Old Testament (`interlinear_word.original_word` is NULL
 * for every H-numbered row), so Study mode had a Strong's number and an
 * English gloss and no Hebrew to show. A Strong's number does name a lexical
 * entry, though, and the entry's headword is a perfectly good word to put
 * under the English: it is what SwordSearcher shows too.
 *
 * Where the headword comes from, in order:
 *   - Greek: the opening line of the `StrongsGreek` entry
 *     ("25 ἀγαπάω ajgapavw agapao {ag-ap-ah'-o} ...").
 *   - Hebrew: pointed Hebrew in the `StrongsHebrew` entry, if the installed
 *     copy has any. The standard Strong's Hebrew module does NOT (it carries
 *     transliteration only), so a second lexicon that does - the BDB glosses
 *     module, whose entries open "H0430 אֱלֹהִים ..." - is tried next.
 * A number nothing resolves stays without an original word; the English and
 * the Strong's number (when switched on) are still shown. Adding a Hebrew
 * source is a data job, not a code one: install a lexicon that has the text.
 */

import { dictionaryAPI } from './electronAPI';
import { parseStrongsHeadline } from './strongsHeadline';

const HEBREW_RUN = /[֐-׿]+/;
const GREEK_SCRIPT = /[Ͱ-Ͽἀ-῿]/;

/** Lexicons asked, in order, for each script. Abbreviations as installed. */
export const LEMMA_LEXICONS = {
  greek: ['StrongsGreek'],
  hebrew: ['StrongsHebrew', 'BDBGlosses_Strongs'],
} as const;

/** Splits "H0559" / "G1607" / "H1254a" into prefix, number and optional letter suffix. */
export function parseStrongsRef(strongs: string): { prefix: 'H' | 'G'; number: number; suffix: string } | null {
  const m = /^([HG])0*(\d+)([a-z]?)$/i.exec((strongs ?? '').trim().replace(/^strong:/i, ''));
  if (!m) return null;
  return { prefix: m[1].toUpperCase() as 'H' | 'G', number: parseInt(m[2], 10), suffix: m[3].toLowerCase() };
}

/** One spelling per number ("H0559", "H559" and "strong:H0559" are all "H559"), used as the map key. */
export function canonicalStrongs(strongs: string): string | null {
  const ref = parseStrongsRef(strongs);
  return ref ? `${ref.prefix}${ref.number}${ref.suffix}` : null;
}

/** The entry keys a lexicon might file this number under, most likely first. */
export function lexiconKeysFor(strongs: string, abbreviation: string): string[] {
  const ref = parseStrongsRef(strongs);
  if (!ref) return [];
  const n = String(ref.number);
  if (/^Strongs(Greek|Hebrew)$/i.test(abbreviation)) return [n.padStart(5, '0')];
  // Other lexicons key by the prefixed number, zero-padded to 4 ("H0430").
  const keys = [`${ref.prefix}${n.padStart(4, '0')}${ref.suffix}`];
  if (ref.suffix) keys.push(`${ref.prefix}${n.padStart(4, '0')}`);
  return keys;
}

/**
 * The headword of a lexicon entry, in the script its Strong's number implies,
 * or `null` when the entry has none (e.g. a transliteration-only Hebrew entry).
 */
export function extractLemma(
  strongs: string,
  entry: { word?: string | null; definition?: string | null } | null | undefined,
): string | null {
  if (!entry) return null;
  const ref = parseStrongsRef(strongs);
  if (!ref) return null;
  if (ref.prefix === 'H') {
    const fromWord = HEBREW_RUN.exec(entry.word ?? '');
    if (fromWord) return fromWord[0];
    const fromDefinition = HEBREW_RUN.exec((entry.definition ?? '').slice(0, 80));
    return fromDefinition ? fromDefinition[0] : null;
  }
  const headline = parseStrongsHeadline(entry.definition ?? '');
  if (headline && GREEK_SCRIPT.test(headline.word)) return headline.word;
  return GREEK_SCRIPT.test(entry.word ?? '') ? (entry.word as string) : null;
}

/** Resolved lemmas by canonical Strong's number; `null` = looked up, nothing found. */
const lemmaCache = new Map<string, string | null>();
const inFlight = new Map<string, Promise<string | null>>();

/** Test hook: forget everything looked up so far. */
export function clearLemmaCache(): void {
  lemmaCache.clear();
  inFlight.clear();
}

async function lookupOne(strongs: string): Promise<string | null> {
  const ref = parseStrongsRef(strongs);
  if (!ref) return null;
  const lexicons = ref.prefix === 'G' ? LEMMA_LEXICONS.greek : LEMMA_LEXICONS.hebrew;
  for (const abbreviation of lexicons) {
    for (const key of lexiconKeysFor(strongs, abbreviation)) {
      try {
        const entry = await dictionaryAPI.getEntryByKey(abbreviation, key);
        const lemma = extractLemma(strongs, entry);
        if (lemma) return lemma;
        if (entry) break; // entry found but without a headword: try the next lexicon
      } catch {
        break; // lexicon not installed: try the next one
      }
    }
  }
  return null;
}

/** How many dictionary lookups run at once. */
const LOOKUP_CONCURRENCY = 16;

/**
 * Resolve lexical forms for a set of Strong's numbers. Cached for the session,
 * so a chapter's repeats (and the next chapter's) cost nothing; never throws.
 */
export async function resolveLemmas(numbers: Iterable<string>): Promise<Map<string, string>> {
  const wanted = [...new Set([...numbers].map((n) => canonicalStrongs(n)).filter((n): n is string => !!n))];
  const todo = wanted.filter((n) => !lemmaCache.has(n));

  for (let i = 0; i < todo.length; i += LOOKUP_CONCURRENCY) {
    await Promise.all(
      todo.slice(i, i + LOOKUP_CONCURRENCY).map((n) => {
        let pending = inFlight.get(n);
        if (!pending) {
          pending = lookupOne(n)
            .catch(() => null)
            .then((lemma) => {
              lemmaCache.set(n, lemma);
              inFlight.delete(n);
              return lemma;
            });
          inFlight.set(n, pending);
        }
        return pending;
      }),
    );
  }

  const out = new Map<string, string>();
  for (const n of wanted) {
    const lemma = lemmaCache.get(n);
    if (lemma) out.set(n, lemma);
  }
  return out;
}

/** The Strong's numbers of rows that have no original word of their own. */
export function numbersNeedingLemma(
  rows: Array<{ originalWord?: string; strongsNumber?: string }>,
): string[] {
  const out = new Set<string>();
  for (const row of rows) {
    const canonical = row.originalWord?.trim() || !row.strongsNumber ? null : canonicalStrongs(row.strongsNumber);
    if (canonical) out.add(canonical);
  }
  return [...out];
}
