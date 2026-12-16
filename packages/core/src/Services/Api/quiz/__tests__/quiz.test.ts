import { describe, it, expect } from 'vitest';
import { QuizContentService } from '../QuizContentService';
import { parseRanges, listParam } from '../params';
import { ServiceError } from '../../ServiceError';

const q = (key: string) => ({ key }) as never;
const repo = (uuid: string, keys: string[]) => ({
  getInfo: () => ({ uuid, abbreviation: uuid, name: uuid }),
  getCoverage: () => [],
  getQuestions: () => keys.map(q),
}) as never;

describe('QuizContentService', () => {
  it('merges questions; the first module wins a duplicate key', () => {
    const s = new QuizContentService(() => [repo('a', ['1', '2']), repo('b', ['2', '3'])]);
    expect(s.getQuestions([{ start: 1, end: 2 }]).map(x => x.key)).toEqual(['1', '2', '3']);
  });

  it('caps questions', () => {
    const keys = Array.from({ length: 5 }, (_, i) => String(i));
    expect(new QuizContentService(() => [repo('a', keys)], { maxQuestions: 3 }).getQuestions([]).length).toBe(3);
    expect(new QuizContentService(() => [repo('a', keys)], { maxQuestions: Infinity }).getQuestions([]).length).toBe(5);
  });

  it('answers not_found with no module, or empty when emptyOk', () => {
    const none = new QuizContentService(() => []);
    for (const fn of [() => none.getCatalog(), () => none.getQuestions([])]) {
      try { fn(); throw new Error('no throw'); } catch (e) { expect((e as ServiceError).code).toBe('not_found'); }
    }
    const ok = new QuizContentService(() => [], { emptyOk: true });
    expect(ok.getCatalog()).toEqual({ modules: [], coverage: [] });
    expect(ok.getQuestions([])).toEqual([]);
  });

  it('builds a merged catalog', () => {
    expect(new QuizContentService(() => [repo('a', [])]).getCatalog().modules).toHaveLength(1);
  });
});

describe('quiz params', () => {
  it('parses ranges within one book and orders them', () => {
    expect(parseRanges(['41001999-41001001'])).toEqual([{ start: 41001001, end: 41001999 }]);
    expect(parseRanges('41001001-42001001')).toBeNull();
    expect(parseRanges(undefined)).toBeNull();
    expect(parseRanges(Array(51).fill('41001001-41001999'))).toBeNull();
    expect(parseRanges('99001001-99001002')).toBeNull();
  });
  it('splits list params', () => {
    expect(listParam(['a,b', ' c '])).toEqual(['a', 'b', 'c']);
    expect(listParam(undefined)).toEqual([]);
  });
});
