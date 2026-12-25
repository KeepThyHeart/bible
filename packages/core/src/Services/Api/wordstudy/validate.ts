/**
 * Validation of word study requests, shared by the web routes and the phone. Failures throw
 * `ServiceError('invalid_input')` with the message the web API has always sent. The limits are
 * parameters: web and phone use {@link WEB_WORD_STUDY_LIMITS}. (Desktop validates at its IPC
 * boundary with its own limits and messages and does not use this.)
 */
import { fail } from '../ServiceError';
import { StrongsNumberHelper } from '../../../Data/Core/StrongsNumberHelper';
import type { WordOccurrenceQuery, WordStudyOptions, WordStudySubject } from '../../../WordStudy/types';

export interface WordStudyValidationLimits {
  maxTerms: number;
  maxTermLength: number;
  maxOccurrenceLimit: number;
}

export const WEB_WORD_STUDY_LIMITS: Readonly<WordStudyValidationLimits> = Object.freeze({
  maxTerms: 60,
  maxTermLength: 80,
  maxOccurrenceLimit: 500,
});

const invalid = (message: string): never => fail('invalid_input', message);

/** Same rule as the web `validateModuleName`: letters, digits, `_` and `-`, up to 100 characters, no `..`. */
export function isValidModuleName(value: string): boolean {
  return !!value && value.length <= 100 && !/[^a-zA-Z0-9_-]/.test(value) && !value.includes('..');
}

function parseTermList(value: unknown, field: string, required: boolean, lim: WordStudyValidationLimits): string[] {
  if (value === undefined || value === null) return required ? invalid(`${field} is required`) : [];
  if (!Array.isArray(value)) return invalid(`${field} must be an array of strings`);
  if (value.length > lim.maxTerms) return invalid(`${field} may hold at most ${lim.maxTerms} entries`);
  const out: string[] = [];
  for (const t of value) {
    if (typeof t !== 'string') return invalid(`${field} must be an array of strings`);
    const trimmed = t.trim();
    if (!trimmed) continue;
    if (trimmed.length > lim.maxTermLength) return invalid(`each ${field} entry may be at most ${lim.maxTermLength} characters`);
    out.push(trimmed);
  }
  return out;
}

/** Strictly validate a request's `subject` into a {@link WordStudySubject}. */
export function parseSubject(raw: unknown, lim: WordStudyValidationLimits = WEB_WORD_STUDY_LIMITS): WordStudySubject {
  if (!raw || typeof raw !== 'object') return invalid('subject is required');
  const s = raw as Record<string, unknown>;
  if (s.kind === 'strongs') {
    if (typeof s.strongs !== 'string') return invalid("subject.strongs must be a Strong's number (e.g. G25, H157)");
    const display = StrongsNumberHelper.toDisplayFormat(s.strongs.trim());
    if (!display) return invalid("Invalid Strong's number format (e.g., G2316, H1234)");
    return { kind: 'strongs', strongs: display };
  }
  if (s.kind === 'group') {
    const g = s.group;
    if (!g || typeof g !== 'object') return invalid('subject.group is required');
    const group = g as Record<string, unknown>;
    if (typeof group.label !== 'string' || !group.label.trim() || group.label.length > lim.maxTermLength) {
      return invalid(`group.label is required (at most ${lim.maxTermLength} characters)`);
    }
    const id = group.id === undefined ? 'adhoc' : group.id;
    if (typeof id !== 'string' || id.length > 100) return invalid('group.id must be a string of at most 100 characters');
    const terms = parseTermList(group.terms, 'group.terms', true, lim);
    if (terms.length === 0) return invalid('group.terms must contain at least one term');
    const exclude = parseTermList(group.exclude, 'group.exclude', false, lim);
    if (group.stem !== undefined && typeof group.stem !== 'boolean') return invalid('group.stem must be a boolean');
    return {
      kind: 'group',
      group: {
        id,
        label: group.label.trim(),
        terms,
        ...(exclude.length ? { exclude } : {}),
        ...(group.stem !== undefined ? { stem: group.stem as boolean } : {}),
      },
    };
  }
  return invalid('subject.kind must be "strongs" or "group"');
}

function parseModule(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !isValidModuleName(value)) return invalid('Invalid module name');
  return value;
}

function parseRenderingMode(value: unknown): 'head' | 'phrase' | undefined {
  if (value === undefined || value === null) return undefined;
  if (value === 'head' || value === 'phrase') return value;
  return invalid('renderingMode must be "head" or "phrase"');
}

function parseInt0(value: unknown, field: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    return invalid(`${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

/** Validate the `options` object of an overview request. */
export function parseOverviewOptions(raw: unknown): WordStudyOptions {
  const opts = (raw ?? {}) as Record<string, unknown>;
  if (typeof opts !== 'object' || Array.isArray(opts)) return invalid('options must be an object');
  const module = parseModule(opts.module);
  const mode = parseRenderingMode(opts.renderingMode);
  return { ...(module ? { module } : {}), ...(mode ? { renderingMode: mode } : {}) };
}

/**
 * Validate the `query` object of an occurrences request. `isServed` runs right after the module name is
 * checked (before the other fields), so a module the host does not serve answers `not_found` first.
 */
export function parseOccurrenceQuery(
  raw: unknown,
  lim: WordStudyValidationLimits = WEB_WORD_STUDY_LIMITS,
  isServed?: (module: string) => boolean,
): WordOccurrenceQuery {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid('query is required');
  const query = raw as Record<string, unknown>;
  let module: string | undefined;
  try {
    module = parseModule(query.module);
  } catch {
    module = undefined;
  }
  if (!module) return invalid('query.module is required and must be a valid module name');
  if (isServed && !isServed(module)) return fail('not_found', `Module not available: ${module}`);
  const book = parseInt0(query.book, 'query.book', 1, 66);
  const offset = parseInt0(query.offset, 'query.offset', 0, 10_000_000);
  const limit = parseInt0(query.limit, 'query.limit', 1, lim.maxOccurrenceLimit);
  const mode = parseRenderingMode(query.renderingMode);
  if (query.form !== undefined && (typeof query.form !== 'string' || query.form.length > 200)) {
    return invalid('query.form must be a string of at most 200 characters');
  }
  return {
    module,
    ...(book !== undefined ? { book } : {}),
    ...(query.form !== undefined ? { form: query.form as string } : {}),
    ...(mode ? { renderingMode: mode } : {}),
    ...(offset !== undefined ? { offset } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}
