import type {
  IDictionaryDataProvider,
  DictionaryModuleData,
  DictionaryHomeSuggestionData,
  DictionaryTabSuggestionData,
  DictionaryEntryData,
  DictionaryLetterData,
  DictionaryBrowseData,
  DictionaryAdjacentData,
} from '../../../Providers';
import type { IDictionaryRepository } from '../../../Data/Repositories/IDictionaryRepository';
import { readNewlineHandling } from '../../DictionaryDefinitionFormatter';
import { fail } from '../ServiceError';
import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';
import { strongsLanguageOf, parseStrongsKeyInput, parseStrongsHead, looseStrongsMatches } from './strongs';

export type DictionaryServiceContext = Pick<ServiceContext, 'modules' | 'visibility'>;

/** How many characters of a definition a search suggestion carries. */
const SNIPPET = 200;

/**
 * Dictionary lookups in the web wire shape: Strong's direct keys ("G26"), loose transliteration,
 * head parsing, truncated snippets, sorting. Desktop keeps raw rows through its own mapper.
 * A hidden or missing dictionary answers with an empty result, except `getEntry`.
 */
export class DictionaryService implements SyncOf<IDictionaryDataProvider> {
  constructor(private readonly ctx: DictionaryServiceContext) {}

  private visible(name: string): boolean {
    return this.ctx.visibility?.isVisible('dictionary', name) ?? true;
  }

  private repo(name: string): IDictionaryRepository | null {
    return this.visible(name) ? this.ctx.modules.dictionary(name) : null;
  }

  getAvailable(): DictionaryModuleData[] {
    return this.ctx.modules
      .list('dictionary')
      .filter((m) => this.visible(m.abbreviation || m.getAbbreviation()))
      .map((m) => {
        const abbr = m.abbreviation || m.getAbbreviation();
        const shown = this.ctx.visibility?.display?.('dictionary', abbr);
        return {
          abbreviation: shown?.abbreviation || abbr,
          name: shown?.name || m.moduleName,
          language_code: m.languageCode,
        } as DictionaryModuleData;
      });
  }

  /** Search every visible dictionary by entry title; `prefer` breaks ties for one module. */
  searchAll(query: string, prefer = '', limit = 40): DictionaryHomeSuggestionData[] {
    if (!query) return [];
    const dicts: Array<{ abbreviation: string; name: string; repo: IDictionaryRepository }> = [];
    for (const m of this.ctx.modules.list('dictionary')) {
      const abbreviation = m.abbreviation || m.getAbbreviation();
      const repo = this.ctx.modules.dictionary(abbreviation);
      if (repo && this.visible(abbreviation)) dicts.push({ abbreviation, name: m.moduleName, repo });
    }
    const hits: DictionaryHomeSuggestionData[] = [];
    const numberQuery = parseStrongsKeyInput(query);
    for (const { abbreviation, name, repo } of dicts) {
      const lang = strongsLanguageOf(abbreviation);
      // "G26" / "H430" / "26" name an entry directly; the prefix picks the lexicon.
      if (lang && numberQuery && (!numberQuery.prefix || numberQuery.prefix === lang)) {
        const direct = repo.getEntryByKey(numberQuery.key);
        if (direct) {
          const head = parseStrongsHead(direct.definition ?? '', lang, direct.word);
          hits.push({
            entry_key: direct.entryKey,
            word: head?.word || head?.transliteration || direct.entryKey,
            transliteration: head?.word ? head.transliteration : undefined,
            definition: (head?.body ?? direct.definition)?.substring(0, SNIPPET),
            part_of_speech: undefined,
            module_abbr: abbreviation,
            module_name: name,
          });
        }
        continue;
      }
      let entries = repo.searchByTitle(query, { limit: 30 });
      // "elohim" for the lexicon's "elohiym": a looser transliteration match when nothing else hit (B-178).
      const looseHits = !!lang && entries.length === 0;
      if (lang && looseHits) entries = looseStrongsMatches(repo, lang, query);
      for (const e of entries) {
        const head = looseHits && lang ? parseStrongsHead(e.definition ?? '', lang, e.word) : null;
        hits.push({
          entry_key: e.entryKey,
          word: head ? (head.word || head.transliteration) : (e.word ?? e.entryKey),
          transliteration: head ? (head.word ? head.transliteration : undefined) : e.transliteration,
          definition: (head?.body ?? e.definition)?.substring(0, SNIPPET),
          part_of_speech: e.partOfSpeech,
          module_abbr: abbreviation,
          module_name: name,
        });
      }
    }
    // Exact title matches first, then starts-with, then the preferred module, then alphabetical.
    const lowerQuery = query.toLowerCase();
    hits.sort((a, b) => {
      const aExact = (a.word?.toLowerCase() === lowerQuery || a.entry_key.toLowerCase() === lowerQuery) ? 0 : 1;
      const bExact = (b.word?.toLowerCase() === lowerQuery || b.entry_key.toLowerCase() === lowerQuery) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aStarts = (a.word?.toLowerCase().startsWith(lowerQuery) || a.entry_key.toLowerCase().startsWith(lowerQuery)) ? 0 : 1;
      const bStarts = (b.word?.toLowerCase().startsWith(lowerQuery) || b.entry_key.toLowerCase().startsWith(lowerQuery)) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      if (prefer) {
        const aPref = a.module_abbr === prefer ? 0 : 1;
        const bPref = b.module_abbr === prefer ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
      }
      return (a.word ?? a.entry_key).localeCompare(b.word ?? b.entry_key);
    });
    return hits.slice(0, limit);
  }

  search(module: string, query: string): DictionaryTabSuggestionData[] {
    if (!query) return [];
    const repo = this.repo(module);
    if (!repo) return [];
    const lang = strongsLanguageOf(module);
    const numberQuery = lang ? parseStrongsKeyInput(query) : null;
    let entries = repo.searchEntries(query, { limit: 30 });
    if (lang && !numberQuery && entries.length === 0) entries = looseStrongsMatches(repo, lang, query);
    if (numberQuery && (!numberQuery.prefix || numberQuery.prefix === lang)) {
      const direct = repo.getEntryByKey(numberQuery.key);
      entries = direct ? [direct, ...entries.filter((e) => e.entryKey !== direct.entryKey)] : entries;
    }
    const lowerQuery = (numberQuery ? numberQuery.key : query).toLowerCase();
    const mapped = entries.map((e) => {
      const head = lang ? parseStrongsHead(e.definition ?? '', lang, e.word) : null;
      return {
        entry_key: e.entryKey,
        word: head ? (head.word || head.transliteration) : e.word,
        transliteration: head ? (head.word ? head.transliteration : undefined) : e.transliteration,
        definition: (head?.body ?? e.definition)?.substring(0, SNIPPET),
        part_of_speech: e.partOfSpeech,
      };
    });
    // Title match quality: exact > starts-with > alphabetical.
    mapped.sort((a, b) => {
      const aWord = (a.word ?? a.entry_key).toLowerCase();
      const bWord = (b.word ?? b.entry_key).toLowerCase();
      const aKey = a.entry_key.toLowerCase();
      const bKey = b.entry_key.toLowerCase();
      const aExact = (aWord === lowerQuery || aKey === lowerQuery) ? 0 : 1;
      const bExact = (bWord === lowerQuery || bKey === lowerQuery) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aStarts = (aWord.startsWith(lowerQuery) || aKey.startsWith(lowerQuery)) ? 0 : 1;
      const bStarts = (bWord.startsWith(lowerQuery) || bKey.startsWith(lowerQuery)) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return aWord.localeCompare(bWord);
    });
    return mapped as DictionaryTabSuggestionData[];
  }

  getEntry(module: string, entryKey: string): DictionaryEntryData {
    const repo = this.repo(module) ?? fail('module_not_found', 'Dictionary not found');
    const lang = strongsLanguageOf(module);
    const parsedKey = lang ? parseStrongsKeyInput(entryKey) : null;
    const entry = repo.getEntryByKey(parsedKey?.key ?? entryKey) ?? repo.getEntryByKey(entryKey);
    if (!entry) fail('not_found', 'Entry not found');
    const head = lang ? parseStrongsHead(entry.definition ?? '', lang, entry.word) : null;
    return {
      entry_key: entry.entryKey,
      word: head ? (head.word || head.transliteration) : entry.word,
      transliteration: head ? (head.word ? head.transliteration : undefined) : entry.transliteration,
      pronunciation: head ? head.pronunciation : entry.pronunciation,
      part_of_speech: entry.partOfSpeech,
      definition: head ? head.body : entry.definition,
      etymology: entry.etymology,
      usage_notes: entry.usageNotes,
      semantic_range: entry.semanticRange,
      related_words: entry.relatedWords,
      example_verses: entry.exampleVerses,
      // The module's declared `newline_handling` travels with the entry, so a client never has to
      // fetch module info to know how to render the definition.
      newline_handling: readNewlineHandling(repo.getModuleInfo()?.metadata),
    } as unknown as DictionaryEntryData;
  }

  getLetters(module: string): DictionaryLetterData[] {
    return this.repo(module)?.getLetterIndex() ?? [];
  }

  browse(module: string, letter: string, limit: number, offset = 0): DictionaryBrowseData {
    const repo = this.repo(module);
    if (!repo) return { entries: [], total: 0 };
    const lang = strongsLanguageOf(module);
    const result = repo.browseByLetter(letter || null, limit, offset);
    return {
      // Strong's rows keep the number in the word column; the head of the definition has the word (B-179).
      entries: result.entries.map((e) => {
        const full = lang ? repo.getEntryByKey(e.entryKey) : undefined;
        const head = lang ? parseStrongsHead(full?.definition ?? '', lang, full?.word) : null;
        return { entry_key: e.entryKey, word: head ? (head.word || head.transliteration) : e.word };
      }),
      total: result.total,
      letter: letter || null,
    };
  }

  getAdjacent(module: string, entryKey: string): DictionaryAdjacentData {
    const repo = this.repo(module);
    if (!repo) return { prev: null, next: null };
    const result = repo.getAdjacentEntries(entryKey);
    return {
      prev: result.prev ? { entry_key: result.prev.entryKey, word: result.prev.word } : null,
      next: result.next ? { entry_key: result.next.entryKey, word: result.next.word } : null,
    };
  }

  getCount(module: string): { count: number } {
    return { count: this.repo(module)?.getEntryCount() ?? 0 };
  }
}
