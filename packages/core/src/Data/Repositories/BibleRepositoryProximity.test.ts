import { describe, it, expect } from 'vitest';
import { BibleRepository } from './BibleRepository';
import { BibleSearchService } from '../../Services/BibleSearchService';

/** A repository stub with fixed book text; each character offset maps to its own "verse" (offset + 1). */
function repoFor(language: string, text: string): BibleRepository {
  const repo = Object.create(BibleRepository.prototype) as BibleRepository;
  const r = repo as unknown as Record<string, unknown>;
  r.moduleLanguage = () => language;
  r.getBookTextForIndex = () => text;
  r.getVerseIdAtPosition = (_b: number, pos: number) => pos + 1;
  return repo;
}

describe('searchProximityInBook', () => {
  it('zh: a non-CJK term stays a word and still matches', () => {
    // Index text has one character per token, as prepareIndexText produces.
    const repo = repoFor('zh-Hans', '神 爱 Jesus 世 人 12');
    expect(repo.searchProximityInBook(1, ['Jesus', '爱'], 3).length).toBeGreaterThan(0);
    expect(repo.searchProximityInBook(1, ['12', '世'], 3).length).toBeGreaterThan(0);
  });

  it('zh: distance is the gap between phrases, like FTS5 NEAR', () => {
    const repo = repoFor('zh-Hans', '耶 和 华 的 话 神');
    // "耶和华" then 2 tokens then "神": gap 2.
    expect(repo.searchProximityInBook(1, ['耶和华', '神'], 2).length).toBeGreaterThan(0);
    expect(repo.searchProximityInBook(1, ['耶和华', '神'], 1)).toEqual([]);
    // Reverse order measures from the end of the earlier phrase.
    const rev = repoFor('zh-Hans', '神 的 话 耶 和 华');
    expect(rev.searchProximityInBook(1, ['耶和华', '神'], 2).length).toBeGreaterThan(0);
    expect(rev.searchProximityInBook(1, ['耶和华', '神'], 1)).toEqual([]);
  });

  it('es: a short word matches exactly, not as a prefix', () => {
    const repo = repoFor('es', 'fe feliz Dios');
    const ids = repo.searchProximityInBook(1, ['fe', 'Dios'], 5);
    // only the offset of "fe" (0) and "Dios" (9), never "feliz" (3)
    expect(ids).toEqual([1, 10]);
  });
});

describe('highlighting stemmed forms', () => {
  it('es: corazones marks corazón; ru: сыны marks Сына', () => {
    const svc = Object.create(BibleSearchService.prototype) as unknown as {
      foldedTermRanges(t: string, terms: string[], l?: string): { startPos: number; endPos: number }[];
    };
    const es = svc.foldedTermRanges('Mi corazón canta', ['corazones'], 'es');
    expect(es.map(r => 'Mi corazón canta'.slice(r.startPos, r.endPos))).toEqual(['corazón']);
    const ru = svc.foldedTermRanges('И Сына Его', ['сыны'], 'ru');
    expect(ru.map(r => 'И Сына Его'.slice(r.startPos, r.endPos))).toEqual(['Сына']);
    const fe = svc.foldedTermRanges('fe feliz', ['fe'], 'es');
    expect(fe.map(r => 'fe feliz'.slice(r.startPos, r.endPos))).toEqual(['fe']);
  });
});

describe('ensureSearchTablesExist', () => {
  it('a busy database degrades to false and is not cached', () => {
    const repo = Object.create(BibleRepository.prototype) as BibleRepository;
    let calls = 0;
    const err = Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    Object.assign(repo, {
      sql: { queryOne: () => undefined, transaction: () => { calls++; throw err; } },
    });
    expect(repo.ensureSearchTablesExist()).toBe(false);
    expect(repo.ensureSearchTablesExist()).toBe(false);
    expect(calls).toBe(2);
  });
});
