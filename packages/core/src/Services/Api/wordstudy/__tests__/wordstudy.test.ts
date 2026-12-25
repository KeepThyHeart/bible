import { describe, it, expect, vi } from 'vitest';
import { WordStudyFacade } from '../WordStudyFacade';
import { parseSubject, parseOverviewOptions, parseOccurrenceQuery, isValidModuleName, WEB_WORD_STUDY_LIMITS } from '../validate';
import { ServiceError } from '../../ServiceError';
import type { IBibleRepository } from '../../../../Data/Repositories/IBibleRepository';

const svc = {
  resolve: vi.fn(() => [{ strongs: 'G25' }]),
  getOverview: vi.fn(() => ({ ok: true })),
  getOccurrences: vi.fn(() => ({ total: 0, items: [] })),
};
const served = () => new Map([['KJV', {} as IBibleRepository]]);

function code(fn: () => unknown): string | undefined {
  try { fn(); } catch (e) { return e instanceof ServiceError ? `${e.code}:${e.message}` : 'other'; }
  return undefined;
}

describe('WordStudyFacade', () => {
  it('passes calls through and defaults options', () => {
    const f = new WordStudyFacade(svc as never, served);
    expect(f.resolve('G25')).toEqual([{ strongs: 'G25' }]);
    f.getOverview({ kind: 'strongs', strongs: 'G25' });
    expect(svc.getOverview).toHaveBeenCalledWith({ kind: 'strongs', strongs: 'G25' }, {});
  });

  it('throws not_found for an unserved module unless checkModule is off', () => {
    const subject = { kind: 'strongs', strongs: 'G25' } as const;
    expect(code(() => new WordStudyFacade(svc as never, served).getOccurrences(subject, { module: 'X' })))
      .toBe('not_found:Module not available: X');
    expect(new WordStudyFacade(svc as never, served).getOccurrences(subject, { module: 'KJV' })).toEqual({ total: 0, items: [] });
    expect(new WordStudyFacade(svc as never, served, { checkModule: false }).getOccurrences(subject, { module: 'X' }))
      .toEqual({ total: 0, items: [] });
  });

  it('fromContext serves only visible Bibles', () => {
    const meta = (a: string) => ({ abbreviation: a, getAbbreviation: () => a });
    const ctx = {
      modules: {
        list: () => [meta('KJV'), meta('HIDDEN')],
        repo: () => ({}),
        dictionary: () => null,
      },
      visibility: { isVisible: (_t: string, a: string) => a !== 'HIDDEN' },
    };
    const f = WordStudyFacade.fromContext(ctx as never);
    const subject = { kind: 'strongs', strongs: 'G25' } as const;
    expect(code(() => f.getOccurrences(subject, { module: 'HIDDEN' }))).toBe('not_found:Module not available: HIDDEN');
  });
});

describe('word study validation', () => {
  it('normalises a Strong\'s subject', () => {
    expect(parseSubject({ kind: 'strongs', strongs: ' g25 ' })).toEqual({ kind: 'strongs', strongs: 'G25' });
    expect(code(() => parseSubject({ kind: 'strongs', strongs: 'zz' }))).toMatch(/^invalid_input:Invalid Strong/);
  });

  it('parses a group and enforces the limits it is given', () => {
    const g = { kind: 'group', group: { label: ' love ', terms: [' love ', ''], stem: true } };
    expect(parseSubject(g)).toEqual({ kind: 'group', group: { id: 'adhoc', label: 'love', terms: ['love'], stem: true } });
    const many = { kind: 'group', group: { label: 'x', terms: Array(61).fill('a') } };
    expect(code(() => parseSubject(many))).toBe('invalid_input:group.terms may hold at most 60 entries');
    expect(parseSubject(many, { ...WEB_WORD_STUDY_LIMITS, maxTerms: 100 })).toMatchObject({ kind: 'group' });
    expect(code(() => parseSubject({ kind: 'other' }))).toBe('invalid_input:subject.kind must be "strongs" or "group"');
  });

  it('validates overview options', () => {
    expect(parseOverviewOptions(undefined)).toEqual({});
    expect(parseOverviewOptions({ module: 'KJV', renderingMode: 'phrase' })).toEqual({ module: 'KJV', renderingMode: 'phrase' });
    expect(code(() => parseOverviewOptions({ module: '../x' }))).toBe('invalid_input:Invalid module name');
    expect(code(() => parseOverviewOptions({ renderingMode: 'x' }))).toMatch(/renderingMode/);
  });

  it('validates an occurrence query, checking the module before the other fields', () => {
    expect(parseOccurrenceQuery({ module: 'KJV', book: 43, limit: 500, form: 'love' }))
      .toEqual({ module: 'KJV', book: 43, form: 'love', limit: 500 });
    expect(code(() => parseOccurrenceQuery({ book: 1 }))).toMatch(/^invalid_input:query.module is required/);
    expect(code(() => parseOccurrenceQuery({ module: 'X', book: 999 }, WEB_WORD_STUDY_LIMITS, () => false)))
      .toBe('not_found:Module not available: X');
    expect(code(() => parseOccurrenceQuery({ module: 'KJV', limit: 501 }))).toMatch(/^invalid_input:query.limit/);
    expect(isValidModuleName('a..b')).toBe(false);
  });
});
