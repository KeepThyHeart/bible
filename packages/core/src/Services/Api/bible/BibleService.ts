import type { IBibleDataProvider, BatchVerseTexts, BookTopicsData, ChapterData, VerseData, VotdData } from '../../../Providers';
import type { IBibleRepository } from '../../../Data/Repositories/IBibleRepository';
import { VerseIdHelper } from '../../../Data/Core/Types';
import { BibleViewService } from '../../BibleViewService';
import { formatVerseText } from '../../VerseFormatter';
import { fail } from '../ServiceError';
import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';

export type BibleServiceContext = Pick<ServiceContext, 'modules' | 'limits' | 'votd' | 'enrichment'>;

/**
 * Bible text in the web wire shape (`footnotes`, `section_heading`). Host adapters add
 * visibility, hooks and cache headers; desktop keeps its own row shape (see
 * `plainVerseTexts` for the one primitive it shares).
 */
export class BibleService implements SyncOf<IBibleDataProvider> {
  constructor(private readonly ctx: BibleServiceContext) {}

  private repo(module: string): IBibleRepository {
    return this.ctx.modules.repo('bible', module) ?? fail('module_not_found', `Module not found: ${module}`);
  }

  private view(): BibleViewService {
    return new BibleViewService(this.ctx.enrichment?.() ?? null);
  }

  /** Verses of a chapter; `coveredBooks` is present only when the chapter is empty. */
  getChapter(module: string, book: number, chapter: number): ChapterData {
    const repo = this.repo(module);
    const verses = this.view().getFormattedChapter(repo, book, chapter) as VerseData[];
    const out: ChapterData = { verses, hasInterlinearData: repo.hasInterlinearData() };
    if (verses.length === 0) out.coveredBooks = repo.getCoveredBooks();
    return out;
  }

  /** Book numbers the module has content for (the web route re-asks after plugin filters empty a chapter). */
  getCoveredBooks(module: string): number[] {
    return this.repo(module).getCoveredBooks();
  }

  getVerse(module: string, verseId: number): VerseData {
    const repo = this.repo(module);
    const verse = repo.getVerse(verseId) ?? fail('not_found', 'Verse not found');
    const parsed = VerseIdHelper.parse(verse.verseId);
    const { textHtml, isParagraphStart, sectionHeading } = formatVerseText(verse);
    return {
      verse_id: verse.verseId,
      book_number: parsed.bookNumber,
      chapter: parsed.chapter,
      verse: parsed.verse,
      text: verse.text,
      text_html: textHtml,
      is_paragraph_start: isParagraphStart,
      words_of_christ: verse.hasWordsOfChrist(),
      section_heading: sectionHeading,
    };
  }

  getVerseTexts(module: string, verseIds: number[]): BatchVerseTexts {
    if (!Array.isArray(verseIds) || verseIds.length === 0) fail('invalid_input', 'verseIds must be a non-empty array');
    const max = this.ctx.limits.maxVerseBatch;
    if (max !== undefined && verseIds.length > max) fail('invalid_input', `Maximum ${max} verse IDs per request`);
    const repo = this.repo(module);
    const verses: BatchVerseTexts['verses'] = {};
    for (const [vid, verse] of repo.getVerseTexts(verseIds)) {
      verses[String(vid)] = { verse_id: vid, text: verse.text, text_html: formatVerseText(verse).textHtml };
    }
    return { verses };
  }

  getBookTopics(book: number): BookTopicsData {
    if (!Number.isInteger(book) || book < 1 || book > 66) fail('invalid_input', 'Invalid book number (1-66)');
    return { topics: this.view().getBookTopics(book) };
  }

  /**
   * Today's verse in `module`; without one, KJV when installed, else the first installed Bible
   * (a host that wants another rule, such as the web site default, passes the module itself).
   */
  getVerseOfTheDay(module?: string): VotdData {
    const abbr = module || this.defaultBible() || fail('module_not_found', 'No Bible module is installed');
    const result = this.view().getVerseOfTheDay(this.ctx.votd, this.repo(abbr));
    return { ...result, module: abbr };
  }

  private defaultBible(): string | null {
    if (this.ctx.modules.repo('bible', 'KJV')) return 'KJV';
    for (const m of this.ctx.modules.list('bible')) {
      const abbr = m.abbreviation || m.getAbbreviation();
      if (abbr && this.ctx.modules.repo('bible', abbr)) return abbr;
    }
    return null;
  }
}

/** Desktop primitive: plain verse text (`textPlain || text`) per id; unknown ids are left out. */
export function plainVerseTexts(repo: Pick<IBibleRepository, 'getVerse'>, verseIds: number[]): Record<number, string> {
  const result: Record<number, string> = {};
  for (const verseId of verseIds) {
    const verse = repo.getVerse(verseId);
    if (verse) result[verseId] = verse.textPlain || verse.text;
  }
  return result;
}
