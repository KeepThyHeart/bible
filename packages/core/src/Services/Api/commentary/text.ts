/** Pure text helpers shared by the commentary service (content cleaning, search snippets, overview expansion). */
import type { ChapterOverviewData } from '../../../Providers/dto';
import { VerseIdHelper } from '../../../Data/Core/Types';
import { getBookName } from '../../../Data/Core/BookNames';
import type { ChapterOverviewWire } from './types';

const JUNK_EDGE = '(\\s*(<!\\/?\\w*>\\s*|<br\\s*\\/?\\s*>\\s*|<\\/?p\\s*>\\s*))+';
const LEADING_JUNK = new RegExp(`^${JUNK_EDGE}`, 'i');
const TRAILING_JUNK = new RegExp(`${JUNK_EDGE}$`, 'i');
// Handles both <p>Verse N</p> and <b>Verse N</b> variants (e.g. Clarke commentary).
const VERSE_PREFIX = /^(?:<[bp]>\s*)?Verse\s+\d+\.?\s*(?:<\/[bp]>\s*)/i;

/** Trim wrapper tags and a leading "Verse N" label from an entry's HTML. */
export function cleanContent(raw: string | null | undefined): string {
  let content = (raw ?? '').trim().replace(LEADING_JUNK, '').replace(TRAILING_JUNK, '').trim();
  content = content.replace(VERSE_PREFIX, '');
  return content.replace(LEADING_JUNK, '').trim();
}

const LEVEL_CODES: Record<string, string> = { verse: 'v', passage: 'p', chapter: 'c', book: 'b' };
export const levelCode = (level: string): string => LEVEL_CODES[level] ?? 'v';

export function expandChapterOverview(raw: ChapterOverviewWire): ChapterOverviewData {
  return {
    book: raw.book,
    chapter: raw.chapter,
    modules: raw.modules,
    entries: raw.entries.map(([moduleIdx, startVerse, endVerse, level, wordCount]) => ({
      moduleIdx,
      startVerse,
      endVerse,
      level,
      wordCount,
    })),
  };
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const queryTerms = (query: string): string[] => query.replace(/["']/g, '').split(/\s+/).filter((t) => t.length > 0);

export const stripTags = (html: string): string => html.replace(/<[^>]*>/g, '');

/** "John 3:16", "John 3:16-18" or "John 3:16-4:2". */
export function formatVerseReference(verseIdStart: number, verseIdEnd?: number | null): string {
  const { bookNumber, chapter, verse } = VerseIdHelper.parse(verseIdStart);
  const bookName = getBookName(bookNumber);
  if (verseIdEnd && verseIdEnd !== verseIdStart) {
    const end = VerseIdHelper.parse(verseIdEnd);
    return end.chapter === chapter
      ? `${bookName} ${chapter}:${verse}-${end.verse}`
      : `${bookName} ${chapter}:${verse}-${end.chapter}:${end.verse}`;
  }
  return `${bookName} ${chapter}:${verse}`;
}

/** Context window around the first matched term, on word boundaries, with ellipses. */
export function createSnippet(text: string, query: string, maxLength: number): string {
  const isPhraseSearch = query.startsWith('"') && query.endsWith('"');
  const terms = query.replace(/["']/g, '').split(/\s+/).filter((t) => t.length > 0);
  const head = () => text.substring(0, maxLength) + (text.length > maxLength ? '...' : '');
  if (terms.length === 0) return head();

  let first = -1;
  if (isPhraseSearch && terms.length > 1) {
    const phrase = new RegExp(terms.map(escapeRe).join('[\\s.,;:!?\\-]{0,10}'), 'i').exec(text);
    if (phrase) first = phrase.index;
  }
  if (first === -1) {
    for (const term of terms) {
      const m = new RegExp(escapeRe(term), 'i').exec(text);
      if (m && (first === -1 || m.index < first)) first = m.index;
    }
  }
  if (first === -1) return head();

  let start = Math.max(0, first - Math.floor(maxLength / 3));
  const end = Math.min(text.length, start + maxLength);
  if (start > 0) {
    const wordStart = text.indexOf(' ', start);
    if (wordStart !== -1 && wordStart < first) start = wordStart + 1;
  }
  let snippet = text.substring(start, end);
  if (start > 0) snippet = '...' + snippet;
  if (end < text.length) snippet += '...';
  return snippet;
}

export function highlightSearchTerms(text: string, query: string): string {
  let result = text;
  for (const term of queryTerms(query)) {
    result = result.replace(new RegExp(`(${escapeRe(term)})`, 'gi'), '<strong><u>$1</u></strong>');
  }
  return result;
}

export function extractSearchMatches(
  text: string,
  query: string,
): Array<{ term: string; startPos: number; endPos: number }> {
  const matches: Array<{ term: string; startPos: number; endPos: number }> = [];
  for (const term of queryTerms(query)) {
    const regex = new RegExp(escapeRe(term), 'gi');
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      matches.push({ term: m[0], startPos: m.index, endPos: m.index + m[0].length });
    }
  }
  return matches;
}
