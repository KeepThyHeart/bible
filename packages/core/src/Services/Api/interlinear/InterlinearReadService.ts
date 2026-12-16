import type { IInterlinearDataProvider, InterlinearData, InterlinearWordData, StrongsEntryData } from '../../../Providers';
import type { IBibleRepository } from '../../../Data/Repositories/IBibleRepository';
import { stripOsisTags } from '../../VerseTextFormatter';
import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';
import { extractBriefMeaning, strongsDictionaryFor, strongsKeyForms } from './briefMeaning';

export type InterlinearServiceContext = Pick<ServiceContext, 'modules'>;

/**
 * Interlinear rows for a chapter in the web wire shape (flat rows with `language`, plus the
 * Strong's entries they cite). Desktop sends a by-verse map from its own mapper and does not use this.
 */
export class InterlinearReadService implements SyncOf<IInterlinearDataProvider> {
  constructor(private readonly ctx: InterlinearServiceContext) {}

  /**
   * `module` selects the translation; without one, KJV when it carries interlinear data, else the
   * first installed Bible that does. A module that cannot be resolved answers with no words, never
   * another module's (the client aligns rows against the requested text).
   */
  getInterlinear(book: number, chapter: number, module?: string): InterlinearData {
    const abbr = module || this.defaultModule();
    const repo = abbr ? this.ctx.modules.repo('bible', abbr) : null;
    if (!repo || !repo.hasInterlinearData()) return { words: [], strongsEntries: {} };
    return this.build(repo, book, chapter);
  }

  /** The Bible interlinear data is read from when a request names none, or null. */
  defaultModule(preferred = 'KJV'): string | null {
    if (this.ctx.modules.repo('bible', preferred)?.hasInterlinearData()) return preferred;
    for (const m of this.ctx.modules.list('bible')) {
      const abbr = m.abbreviation || m.getAbbreviation();
      if (abbr && this.ctx.modules.repo('bible', abbr)?.hasInterlinearData()) return abbr;
    }
    return null;
  }

  private build(repo: IBibleRepository, book: number, chapter: number): InterlinearData {
    const words: InterlinearWordData[] = [];
    const numbers = new Set<string>();
    for (const [verseId, row] of repo.getInterlinearWordsForChapter(book, chapter)) {
      for (const w of row) {
        if (w.strongsNumber) numbers.add(w.strongsNumber);
        words.push({
          verseId,
          position: w.wordPositionStart,
          // Inclusive end index; the client cannot align rows without it.
          positionEnd: w.wordPositionEnd,
          originalWord: stripOsisTags(w.originalWord || ''),
          transliteration: w.transliteration || '',
          strongsNumber: w.strongsNumber || '',
          morphology: w.morphology || '',
          gloss: stripOsisTags(w.gloss || ''),
          language: w.strongsNumber?.startsWith('H') ? 'Hebrew' : 'Greek',
        });
      }
    }
    const strongsEntries: Record<string, StrongsEntryData> = {};
    for (const sn of numbers) {
      const dict = this.ctx.modules.dictionary(strongsDictionaryFor(sn));
      if (!dict) continue;
      const entry = strongsKeyForms(sn).reduce<ReturnType<typeof dict.getEntryByKey>>((hit, key) => hit || dict.getEntryByKey(key), undefined);
      if (!entry) continue;
      // The raw head (word and definition as stored); `StrongsService` gives the parsed one.
      strongsEntries[sn] = {
        strongsNumber: sn,
        word: entry.word,
        transliteration: entry.transliteration,
        definition: entry.definition,
        partOfSpeech: entry.partOfSpeech,
        etymology: entry.etymology,
        briefMeaning: extractBriefMeaning(entry.definition),
      } as StrongsEntryData;
    }
    return { words, strongsEntries };
  }
}
