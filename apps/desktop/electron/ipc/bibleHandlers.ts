import { IpcMain } from 'electron';
import { missingModuleError } from './moduleErrors';
import log from 'electron-log/main';
import { VerseIdHelper, formatVerseText, displayVersificationOf } from '@bible/core';
import type { BibleRepository } from '@bible/core';
import { getSharedModuleMetadataRepo, getSharedBookRepo } from '../services/sharedMainDb';
import { ModuleLoader } from '../services/ModuleLoader';
import { ipcHandler } from './handler-helper';
import { validateAbbreviation, validateBookNumber, validateChapter, validateVerseId, validateString } from '../utils/validation';
import { pickDefaultBible } from './defaultBible';
import { getMainLocale } from '../services/MainI18n';
import { whenModuleScanSettled } from '../services/moduleScan';
import { setExtraReferenceLocales } from '../services/localizedReferenceParser';

// readonly: false - book-level proximity search (BibleSearchService's `~Nw`
// word-distance queries) still lazily writes its index into the module's own
// file on first use via BibleRepository.buildBookIndex() (M3/M5, task 0026
// revision 2, deliberately left this one path unmigrated). The desktop
// ModuleLoader's core default flipped to readonly: true in M11; every other
// module type here is genuinely read-only now, but Bible is not yet - see
// ModuleLoader.ts's own doc comment for the regression this override fixes.
const bibleLoader = new ModuleLoader('bible', 'bible', (repo) => {
  repo.ensureSearchTablesExist();
}, false);

/**
 * Get a Bible repository for a specific module IF it is already cached.
 * Exported so it can be used in other handlers (e.g., search). Never opens a
 * connection - see {@link ensureBibleRepository}.
 */
export function getBibleRepository(abbreviation: string): BibleRepository | null {
  return bibleLoader.get(abbreviation);
}

/**
 * Ensure a Bible repository is loaded and cached for a specific module,
 * opening it if it is not already (task 0034, 0029 design doc §04 S3b).
 * Exported so other handler files (`studyHandlers.ts`) can warm the same
 * shared loader before falling back to `getBibleRepository`.
 */
export function ensureBibleRepository(abbreviation: string): Promise<BibleRepository | null> {
  return bibleLoader.ensure(abbreviation);
}

/**
 * Resolve a Bible repo by abbreviation or raise a classified
 * `not_found` error so the renderer can branch cleanly.
 */
function requireBibleRepository(abbreviation: string): BibleRepository {
  const repo = getBibleRepository(abbreviation);
  if (!repo) {
    throw missingModuleError(bibleLoader, abbreviation, `Bible not found: ${abbreviation}`);
  }
  return repo;
}

/**
 * {@link requireBibleRepository}, opening the module when it is not cached
 * yet and - through the loader - waiting out a startup module scan that may
 * not have registered it yet (see `moduleScan.ts`).
 */
async function ensureRequiredBibleRepository(abbreviation: string): Promise<BibleRepository> {
  const repo = await ensureBibleRepository(abbreviation);
  if (!repo) {
    throw missingModuleError(bibleLoader, abbreviation, `Bible not found: ${abbreviation}`);
  }
  return repo;
}

export function registerBibleHandlers(_ipcMain: IpcMain): void {

  // Handler: Get list of available Bible modules
  // Waits for a running startup module scan: a partial list here would make the
  // renderer move a restored tab off a Bible that simply was not registered yet.
  ipcHandler<[], any[]>('bible:getAvailableBibles', async () => {
    await whenModuleScanSettled();
    const moduleMetadataRepo = getSharedModuleMetadataRepo();
    const bibles = moduleMetadataRepo.getByType('bible');
    // Reference parsing in the main process also accepts the installed
    // Bibles' languages (pt, ru, zh-Hans...); their data loads on demand.
    // This handler runs at startup and after every install or removal.
    setExtraReferenceLocales(bibles.map((b) => b.languageCode ?? ''));

    return bibles.map(module => ({
      module_id: module.moduleId,
      abbreviation: module.abbreviation || module.getAbbreviation(),
      name: module.moduleName,
      language_code: module.languageCode,
      version: module.version,
      database_path: module.databasePath,
      // Numbering the Bible is displayed in ("synodal"); storage is always KJV ids.
      display_versification: displayVersificationOf(module.metadata),
    }));
  });

  // Handler: Get book name (returns fallback on error)
  ipcHandler<[number], string>('bible:getBookName', (bookNumber) => {
    validateBookNumber(bookNumber);
    try {
      const bookRepo = getSharedBookRepo();
      const book = bookRepo.getByBookNumber(bookNumber);
      return book?.bookName ?? 'Unknown';
    } catch (error) {
      log.error('Error getting book name:', error);
      return 'Unknown';
    }
  });

  // Handler: Get all books (returns fallback on error)
  ipcHandler<[], any[]>('bible:getAllBooks', () => {
    try {
      const bookRepo = getSharedBookRepo();
      const books = bookRepo.getAll();
      return books.map(book => ({
        book_number: book.bookNumber,
        book_name: book.bookName,
        book_abbreviation: book.bookAbbreviation,
        testament: book.testament,
        chapter_count: book.chapterCount
      }));
    } catch (error) {
      log.error('Error getting all books:', error);
      return [];
    }
  });

  // Handler: Get a single verse
  ipcHandler<[string, number], any>('bible:getVerse', async (abbreviation, verseId) => {
    validateAbbreviation(abbreviation);
    validateVerseId(verseId);
    // One `ensure()` per handler (task 0034, 0029 design doc §04 S3b) -
    // every other `requireBibleRepository`/`getBibleRepository` call in this
    // file (and in `studyHandlers.ts`/`searchHandlers.ts`, which share this
    // loader through the getter) stays the plain synchronous `.get()` it
    // always was.
    await bibleLoader.ensure(abbreviation);
    const bibleRepo = requireBibleRepository(abbreviation);

    const verse = bibleRepo.getVerse(verseId);
    if (!verse) return null;

    // Parse verseId to get book_number, chapter, verse
    const parsed = VerseIdHelper.parse(verse.verseId);

    // Format verse text with HTML
    const { textHtml, isParagraphStart } = formatVerseText(verse);

    return {
      verse_id: verse.verseId,
      book_number: parsed.bookNumber,
      chapter: parsed.chapter,
      verse: parsed.verse,
      text: verse.text,
      text_html: textHtml,
      is_paragraph_start: isParagraphStart,
      words_of_christ: verse.hasWordsOfChrist(),
      formatting: verse.formattingData,
      metadata: verse.metadata
    };
  });

  // Handler: Get multiple verses
  ipcHandler<[string, number, number], any[]>('bible:getVerses', (abbreviation, startId, endId) => {
    validateAbbreviation(abbreviation);
    validateVerseId(startId);
    validateVerseId(endId);
    const bibleRepo = requireBibleRepository(abbreviation);

    const verses = bibleRepo.getVerseRange(startId, endId);

    return verses.map(verse => {
      const parsed = VerseIdHelper.parse(verse.verseId);
      const { textHtml, isParagraphStart } = formatVerseText(verse);
      return {
        verse_id: verse.verseId,
        book_number: parsed.bookNumber,
        chapter: parsed.chapter,
        verse: parsed.verse,
        text: verse.text,
        text_html: textHtml,
        is_paragraph_start: isParagraphStart,
        words_of_christ: verse.hasWordsOfChrist(),
        formatting: verse.formattingData,
        metadata: verse.metadata
      };
    });
  });

  // Handler: Get chapter
  // Cache of which modules have interlinear data (checked once per module)
  const interlinearCache = new Map<string, boolean>();

  ipcHandler<[string, number, number], { verses: any[]; hasInterlinearData: boolean }>(
    'bible:getChapter',
    async (abbreviation, bookNumber, chapter) => {
      validateAbbreviation(abbreviation);
      validateBookNumber(bookNumber);
      validateChapter(chapter);

      const bibleRepo = await ensureRequiredBibleRepository(abbreviation);
      const verses = bibleRepo.getChapter(bookNumber, chapter);

      // Check interlinear data availability (cached per module, avoids separate IPC call)
      if (!interlinearCache.has(abbreviation)) {
        interlinearCache.set(abbreviation, bibleRepo.hasInterlinearData());
      }

      const result = verses.map(verse => {
        const parsed = VerseIdHelper.parse(verse.verseId);
        const { textHtml, isParagraphStart } = formatVerseText(verse);
        return {
          verse_id: verse.verseId,
          book_number: parsed.bookNumber,
          chapter: parsed.chapter,
          verse: parsed.verse,
          text: verse.text,
          text_html: textHtml,
          is_paragraph_start: isParagraphStart,
          words_of_christ: verse.hasWordsOfChrist(),
          formatting: verse.formattingData,
          metadata: verse.metadata
        };
      });

      return {
        verses: result,
        hasInterlinearData: interlinearCache.get(abbreviation) || false
      };
    }
  );

  // Handler: Get initial Bible data in one call (for faster startup)
  // Returns available Bibles, default chapter verses, and book name.
  //
  // The renderer usually cannot name a Bible yet - this call is what tells it
  // which ones are installed - so it may send none, and the choice is made here
  // with the same rule the renderer uses once it knows.
  ipcHandler<[string | null | undefined, number | undefined, number | undefined], any>(
    'bible:getInitialData',
    async (requestedAbbreviation, defaultBook = 43, defaultChapter = 3) => {
      if (requestedAbbreviation != null) {
        validateAbbreviation(requestedAbbreviation);
      }
      validateBookNumber(defaultBook);
      validateChapter(defaultChapter);
      await whenModuleScanSettled();

      // Get available Bibles
      let availableBibles: any[] = [];
      {
        const moduleMetadataRepo = getSharedModuleMetadataRepo();
        const bibles = moduleMetadataRepo.getByType('bible');
        availableBibles = bibles.map(module => ({
          module_id: module.moduleId,
          abbreviation: module.abbreviation || module.getAbbreviation(),
          name: module.moduleName,
          language_code: module.languageCode,
          version: module.version,
          database_path: module.databasePath
        }));
      }

      // The requested Bible if installed, else the app's default rule. Chosen
      // from the metadata list, so a Bible that is not installed is never
      // opened just to find out it is missing.
      const targetAbbr = pickDefaultBible(availableBibles, requestedAbbreviation, getMainLocale());

      let defaultVerses: any[] = [];
      let bookName = 'John';
      let hasInterlinear = false;

      if (targetAbbr) {
        // Get default chapter verses
        const bibleRepo = await ensureBibleRepository(targetAbbr);
        if (bibleRepo) {
          const verses = bibleRepo.getChapter(defaultBook, defaultChapter);
          defaultVerses = verses.map(verse => {
            const parsed = VerseIdHelper.parse(verse.verseId);
            const { textHtml, isParagraphStart } = formatVerseText(verse);
            return {
              verse_id: verse.verseId,
              book_number: parsed.bookNumber,
              chapter: parsed.chapter,
              verse: parsed.verse,
              text: verse.text,
              text_html: textHtml,
              is_paragraph_start: isParagraphStart,
              words_of_christ: verse.hasWordsOfChrist(),
              formatting: verse.formattingData,
              metadata: verse.metadata
            };
          });

          // Check interlinear data availability (piggybacked, avoids separate IPC)
          if (!interlinearCache.has(targetAbbr)) {
            interlinearCache.set(targetAbbr, bibleRepo.hasInterlinearData());
          }
          hasInterlinear = interlinearCache.get(targetAbbr) || false;
        }

        // Get book name
        {
          const bookRepo = getSharedBookRepo();
          const book = bookRepo.getByBookNumber(defaultBook);
          bookName = book?.bookName ?? 'Unknown';
        }
      }

      return {
        availableBibles,
        defaultBible: targetAbbr ? availableBibles.find(b => b.abbreviation === targetAbbr) : null,
        defaultVerses,
        hasInterlinearData: hasInterlinear,
        bookName,
        bookNumber: defaultBook,
        chapter: defaultChapter
      };
    }
  );

  // Handler: Search
  ipcHandler<[string, string], any[]>('bible:search', (abbreviation, query) => {
    validateAbbreviation(abbreviation);
    validateString(query, 'search query', 1000);
    const bibleRepo = requireBibleRepository(abbreviation);

    const results = bibleRepo.searchVerses(query);

    return results.map(verse => {
      const parsed = VerseIdHelper.parse(verse.verseId);
      const { textHtml, isParagraphStart } = formatVerseText(verse);
      return {
        verse_id: verse.verseId,
        book_number: parsed.bookNumber,
        chapter: parsed.chapter,
        verse: parsed.verse,
        text: verse.text,
        text_html: textHtml,
        is_paragraph_start: isParagraphStart,
        words_of_christ: verse.hasWordsOfChrist(),
        formatting: verse.formattingData,
        metadata: verse.metadata
      };
    });
  });
}

/**
 * Clean up Bible database connections
 */
export function closeBibleDb(): void {
  bibleLoader.closeAll();
}
