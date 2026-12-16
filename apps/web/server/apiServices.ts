/**
 * CJS bridge for the core API services (G2/G3), like `core.ts`: `@bible/core` is CJS and Node's
 * ESM named-export detection misses some of its re-exports, so the classes are required by deep
 * path. Replace with `core.ts` lines once the coordinator exports the services from the barrel.
 */
import { createRequire } from 'module';
import type { fail as failType } from '@bible/core/Services/Api/ServiceError';
import type { BibleService as BibleServiceType, plainVerseTexts as plainVerseTextsType } from '@bible/core/Services/Api/bible/BibleService';
import type { DictionaryService as DictionaryServiceType } from '@bible/core/Services/Api/dictionary/DictionaryService';
import type * as StrongsHelpers from '@bible/core/Services/Api/dictionary/strongs';
import type { InterlinearReadService as InterlinearReadServiceType } from '@bible/core/Services/Api/interlinear/InterlinearReadService';
import type { StrongsService as StrongsServiceType } from '@bible/core/Services/Api/interlinear/StrongsService';

const require = createRequire(import.meta.url);
const serviceError = require('@bible/core/Services/Api/ServiceError');
const bible = require('@bible/core/Services/Api/bible/BibleService');
const dictionary = require('@bible/core/Services/Api/dictionary/DictionaryService');
const strongs = require('@bible/core/Services/Api/dictionary/strongs');
const interlinear = require('@bible/core/Services/Api/interlinear/InterlinearReadService');
const strongsEntry = require('@bible/core/Services/Api/interlinear/StrongsService');

export const fail: typeof failType = serviceError.fail;
export const BibleService: typeof BibleServiceType = bible.BibleService;
export const plainVerseTexts: typeof plainVerseTextsType = bible.plainVerseTexts;
export const DictionaryService: typeof DictionaryServiceType = dictionary.DictionaryService;
export const InterlinearReadService: typeof InterlinearReadServiceType = interlinear.InterlinearReadService;
export const StrongsService: typeof StrongsServiceType = strongsEntry.StrongsService;
export const strongsHelpers: typeof StrongsHelpers = strongs;
