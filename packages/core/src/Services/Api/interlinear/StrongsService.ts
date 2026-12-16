import type { IStrongsProvider, StrongsEntryData } from '../../../Providers';
import { fail } from '../ServiceError';
import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';
import { parseStrongsHead } from '../dictionary/strongs';
import { strongsDictionaryFor, strongsKeyForms } from './briefMeaning';

export type StrongsServiceContext = Pick<ServiceContext, 'modules'>;

/** One Strong's entry (G2316, H430) with the lexicon head parsed out of the raw definition. */
export class StrongsService implements SyncOf<IStrongsProvider> {
  constructor(private readonly ctx: StrongsServiceContext) {}

  getEntry(strongsNumber: string): StrongsEntryData {
    if (!/^[GHA]\d+$/i.test(strongsNumber ?? '')) {
      fail('invalid_input', "Invalid Strong's number format (e.g., G2316, H1234)");
    }
    // Case matters below: /h430 must not fall through to the Greek dictionary (W-007).
    const number = strongsNumber.toUpperCase();
    // 'A' (Aramaic) has no dictionary of its own here; do not call it Greek.
    if (!/^[GH]/.test(number)) fail('not_found', `Entry not found: ${number}`);
    const dict = this.ctx.modules.dictionary(strongsDictionaryFor(number)) ?? fail('not_found', 'Dictionary not available');
    const entry = strongsKeyForms(number).reduce<ReturnType<typeof dict.getEntryByKey>>((hit, key) => hit || dict.getEntryByKey(key), undefined)
      ?? fail('not_found', `Entry not found: ${number}`);
    // The stored word is the raw key and the definition opens with the raw lexicon line:
    // show the parsed word/transliteration/pronunciation instead (B-177, as B-165).
    const head = parseStrongsHead(entry.definition ?? '', number.startsWith('H') ? 'H' : 'G', entry.word);
    return {
      strongsNumber: number,
      word: head ? (head.word || head.transliteration) : entry.word,
      transliteration: head ? (head.word ? head.transliteration : undefined) : entry.transliteration,
      pronunciation: head ? head.pronunciation : undefined,
      definition: head ? head.body : entry.definition,
      partOfSpeech: entry.partOfSpeech,
      etymology: entry.etymology,
    } as StrongsEntryData;
  }
}
