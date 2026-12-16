/**
 * Strong's key and head parsing now lives in core (`Services/Api/dictionary/strongs`).
 * This file keeps the old import path for the web server's tests and callers.
 */
import { strongsHelpers } from '../apiServices.js';

export type { StrongsHead } from '@bible/core/Services/Api/dictionary/strongs';
export const strongsLanguageOf = strongsHelpers.strongsLanguageOf;
export const parseStrongsKeyInput = strongsHelpers.parseStrongsKeyInput;
export const parseStrongsHead = strongsHelpers.parseStrongsHead;
export const hebrewLemma = strongsHelpers.hebrewLemma;
export const looseStrongsMatches = strongsHelpers.looseStrongsMatches;
