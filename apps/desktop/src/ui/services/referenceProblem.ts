import { ReadingPlans, displayChapterCount, displayVerseCount, stripBidiControls } from '@bible/core/browser';
import { getReferenceNumbering } from './referenceNumbering';
import { getLocalizedReferenceParser, normalizeSpacedReference } from './localizedReferenceParser';

/** Why typed text that names a real book is not a valid reference (B-039/B-040). */
export type ReferenceProblem =
  | { key: 'searchBar.reference.noChapter'; params: { book: string; count: number; chapter: number } }
  | { key: 'searchBar.reference.noVerse'; params: { book: string; chapter: number; count: number; verse: number } }
  | { key: 'searchBar.reference.needsChapter'; params: { book: string } };

/**
 * Checks a chapter/verse against the display-numbering table (KJV, or Synodal in a Russian UI). Returns undefined when the
 * reference exists or when the text does not name a book at all (then it is a plain search).
 */
export function checkChapterVerse(book: number, chapter: number, verse?: number): ReferenceProblem | undefined {
  const name = getLocalizedReferenceParser().getBookName(book);
  if (ReadingPlans.chapterCount(book) === 0) return undefined;
  const v = getReferenceNumbering();
  const chapters = displayChapterCount(book, v);
  if (chapter < 1 || chapter > chapters) {
    return { key: 'searchBar.reference.noChapter', params: { book: name, count: chapters, chapter } };
  }
  if (verse !== undefined) {
    const verses = displayVerseCount(book, chapter, v);
    if (verse < 1 || verse > verses) {
      return { key: 'searchBar.reference.noVerse', params: { book: name, chapter, count: verses, verse } };
    }
  }
  return undefined;
}

const SHAPE = /^(\d?\s*\p{L}[\p{L}. ]*?)\s*(?:(\d+)(?:\s*:\s*(\d+))?)?\s*(?:[-–]\s*[\d:]+)?$/u;

/** Problem with typed text such as "Gen 0:1", "Ps 151", "John 3:999" or "1 Jn"; undefined if none. */
export function describeReferenceProblem(input: string): ReferenceProblem | undefined {
  const text = normalizeSpacedReference(stripBidiControls(input).trim());
  const m = SHAPE.exec(text);
  if (!m) return undefined;
  const bookText = m[1]!.trim();
  const parser = getLocalizedReferenceParser();
  const hit = parser.getBookNumberFuzzy(bookText);
  if (!hit || hit.fuzzy) return undefined;
  if (m[2] === undefined) {
    // A bare book name is a fair word search; a numbered one ("1 Jn") is clearly a reference attempt.
    return /^\d/.test(bookText) ? { key: 'searchBar.reference.needsChapter', params: { book: parser.getBookName(hit.bookNumber) } } : undefined;
  }
  return checkChapterVerse(hit.bookNumber, Number(m[2]), m[3] === undefined ? undefined : Number(m[3]));
}
