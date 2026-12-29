/**
 * Paragraph breaks with a version-independent fallback.
 *
 * Translations carry their own paragraph markers unevenly. The KJV's pilcrows
 * stop at Acts 20:36 and are sparse in the poetic books (Psalms has none,
 * Proverbs only chapters 1-9 and 31); the ASV module has none at all. A shared
 * set of paragraph breaks (`sharedParagraphData.ts`, from the public-domain
 * World English Bible, keyed by the app's canonical verse ids) fills those
 * gaps, so prose reads in paragraphs whichever translation is open.
 *
 * Pure and DOM-free: the desktop renderer, the web client and copy/export all
 * resolve paragraphs the same way.
 */
import { SHARED_PARAGRAPH_DATA } from './sharedParagraphData';
import { SUPPLEMENTAL_PARAGRAPH_DATA } from './supplementalParagraphData';

/**
 * Where paragraph breaks come from.
 *
 * - `auto`: the translation's own markers, except in a chapter where the
 *   translation marks no paragraph after verse 1; that chapter uses the
 *   shared set. Per chapter, not per book, because the KJV stops part-way
 *   through Acts and Proverbs.
 * - `translation`: the translation's own markers only (the old behaviour).
 * - `shared`: the shared set everywhere, ignoring the translation's markers.
 * - `none`: no paragraph breaks beyond the start of the chapter.
 */
export type ParagraphSource = 'auto' | 'translation' | 'shared' | 'none';

export const PARAGRAPH_SOURCES: readonly ParagraphSource[] = ['auto', 'translation', 'shared', 'none'];
export const DEFAULT_PARAGRAPH_SOURCE: ParagraphSource = 'auto';

export function isParagraphSource(value: unknown): value is ParagraphSource {
  return typeof value === 'string' && (PARAGRAPH_SOURCES as readonly string[]).includes(value);
}

/** The minimum a verse needs for paragraph resolution. */
export interface ParagraphVerse {
  verse_id: number;
  is_paragraph_start?: boolean;
}

let sharedStarts: Set<number> | null = null;

/** `book.chapter:verse,...;` entries -> chapter key (book * 1000 + chapter) mapped to its verse ids. */
function decodeEntries(data: string): Map<number, number[]> {
  const chapters = new Map<number, number[]>();
  for (const entry of data.split(';')) {
    if (!entry) continue;
    const colon = entry.indexOf(':');
    const [book, chapter] = entry.slice(0, colon).split('.').map(Number);
    const base = book * 1_000_000 + chapter * 1_000;
    chapters.set(book * 1_000 + chapter, entry.slice(colon + 1).split(',').map((verse) => base + Number(verse)));
  }
  return chapters;
}

/**
 * Decode the shared data once, on first use: the generated WEB set, then the
 * hand-made supplement (`supplementalParagraphData.ts`), which replaces the
 * WEB breaks of every chapter it lists.
 */
function getSharedStarts(): Set<number> {
  if (sharedStarts) return sharedStarts;
  const chapters = decodeEntries(SHARED_PARAGRAPH_DATA);
  for (const [key, ids] of decodeEntries(SUPPLEMENTAL_PARAGRAPH_DATA)) chapters.set(key, ids);
  const set = new Set<number>();
  for (const ids of chapters.values()) for (const id of ids) set.add(id);
  sharedStarts = set;
  return set;
}

/** Does the shared set start a paragraph at this canonical verse id? Verse 1 is never listed. */
export function isSharedParagraphStart(verseId: number): boolean {
  return getSharedStarts().has(verseId);
}

const chapterKey = (verseId: number): number => Math.floor(verseId / 1_000);
const verseNumber = (verseId: number): number => verseId % 1_000;

/** Shared-set start, keeping a translation's own mark on a chapter's opening verse (0 or 1). */
const sharedStart = (v: ParagraphVerse): boolean =>
  isSharedParagraphStart(v.verse_id) || (!!v.is_paragraph_start && verseNumber(v.verse_id) <= 1);

/**
 * The ids of the verses that start a paragraph under `source`.
 *
 * Verses may span several chapters (a passage); `auto` decides each chapter
 * on its own. The shared set never lists a chapter's first verse (every
 * renderer starts a paragraph there anyway); a translation's own mark on it
 * is kept, except under `none`.
 */
export function resolveParagraphStarts(verses: readonly ParagraphVerse[], source: ParagraphSource = DEFAULT_PARAGRAPH_SOURCE): Set<number> {
  const starts = new Set<number>();
  if (source === 'none') return starts;

  if (source === 'translation') {
    for (const v of verses) if (v.is_paragraph_start) starts.add(v.verse_id);
    return starts;
  }

  if (source === 'shared') {
    for (const v of verses) if (sharedStart(v)) starts.add(v.verse_id);
    return starts;
  }

  // auto: chapters where the translation marks a break after verse 1 keep it.
  const coveredChapters = new Set<number>();
  for (const v of verses) {
    if (v.is_paragraph_start && verseNumber(v.verse_id) > 1) coveredChapters.add(chapterKey(v.verse_id));
  }
  for (const v of verses) {
    const covered = coveredChapters.has(chapterKey(v.verse_id));
    if (covered ? v.is_paragraph_start : sharedStart(v)) starts.add(v.verse_id);
  }
  return starts;
}

/**
 * `verses` with `is_paragraph_start` rewritten for `source`, for consumers
 * that read the flag straight off the verse (copy, templates, the web
 * renderer). Verses whose flag does not change are returned as-is.
 */
export function applyParagraphSource<T extends ParagraphVerse>(verses: readonly T[], source: ParagraphSource = DEFAULT_PARAGRAPH_SOURCE): T[] {
  const starts = resolveParagraphStarts(verses, source);
  return verses.map((v) => {
    const isStart = starts.has(v.verse_id);
    return !!v.is_paragraph_start === isStart ? v : { ...v, is_paragraph_start: isStart };
  });
}
