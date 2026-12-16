import { describe, it, expect, vi } from 'vitest';
import { TagGraphService } from './TagGraphService';
import { parseEntityCategory, parseEntityCategories, validateEntityCategories } from './categories';
import { ServiceError } from '../ServiceError';
import type { ServiceContext } from '../ServiceContext';

function makeCtx(repo: unknown, topical?: unknown, limits: ServiceContext['limits'] = {}): ServiceContext {
  return {
    modules: {
      single: () => repo,
      repo: (_t: string, abbr: string) => (abbr === 'Nave' ? topical : null),
    },
    limits,
  } as unknown as ServiceContext;
}

describe('categories', () => {
  it('parses allowed values only', () => {
    expect(parseEntityCategory('people')).toBe('people');
    expect(parseEntityCategory('x UNION SELECT')).toBeNull();
    expect(parseEntityCategory(5)).toBeNull();
  });

  it('parses a comma list', () => {
    expect(parseEntityCategories(undefined)).toBeUndefined();
    expect(parseEntityCategories('')).toBeUndefined();
    expect(parseEntityCategories(' , ')).toBeUndefined();
    expect(parseEntityCategories('people, places')).toEqual(['people', 'places']);
  });

  it('throws invalid_input with the web message', () => {
    for (const bad of ['people,bogus', 5 as unknown]) {
      try {
        parseEntityCategories(bad);
        throw new Error('should throw');
      } catch (e) {
        expect(e).toBeInstanceOf(ServiceError);
        expect((e as ServiceError).code).toBe('invalid_input');
        expect((e as ServiceError).message).toBe(
          'Invalid categories: must be a comma-separated list of people, places, objects, themes',
        );
      }
    }
    expect(() => validateEntityCategories(['themes', 'nope'])).toThrow(ServiceError);
  });
});

describe('TagGraphService', () => {
  it('reports unavailable and answers empty without a repo', () => {
    const svc = new TagGraphService(makeCtx(null));
    expect(svc.isAvailable()).toBe(false);
    expect(svc.getEntitiesForVerse(1001001)).toEqual([]);
    expect(svc.getEntity('people', 'x')).toBeNull();
    expect(svc.getAssociations('people', 'x')).toEqual([]);
    expect(svc.getVersesForEntity('people', 'x')).toEqual([]);
    expect(svc.getFacets('people', 'x')).toEqual([]);
    expect(svc.searchEntities('a')).toEqual([]);
    expect(svc.getTopicLinksForEntity('people', 'x')).toEqual([]);
    expect(svc.getDataset()).toBeNull();
    expect(svc.entityForTopic('Nave', 1)).toBeUndefined();
    expect(svc.peopleRelationships('x')).toEqual([]);
  });

  it('maps verse entities to snake_case', () => {
    const repo = {
      getEntitiesForVerse: () => [{ entityId: 'e1', category: 'people', name: 'Adam', notes: 'n', source: 's' }],
    };
    expect(new TagGraphService(makeCtx(repo)).getEntitiesForVerse(1001001)).toEqual([
      { entity_id: 'e1', category: 'people', name: 'Adam', notes: 'n', source: 's' },
    ]);
  });

  it('uses category-specific getters and passes unknown categories through', () => {
    const repo = {
      getPerson: vi.fn(() => ({ id: 'p' })),
      getPlace: vi.fn(() => undefined),
      getEntity: vi.fn(() => ({ id: 'raw' })),
    };
    const svc = new TagGraphService(makeCtx(repo));
    expect(svc.getEntity('people', 'p')).toEqual({ id: 'p' });
    expect(svc.getEntity('places', 'p')).toBeNull();
    expect(svc.getEntity('weird', 'q')).toEqual({ id: 'raw' });
    expect(repo.getEntity).toHaveBeenCalledWith('q', 'weird');
  });

  it('caps verses and search results by limits.maxPage only', () => {
    const rows = Array.from({ length: 300 }, (_, i) => i);
    const repo = { getVersesForEntity: () => rows, searchEntities: () => rows };
    const capped = new TagGraphService(makeCtx(repo, undefined, { maxPage: 200 }));
    expect(capped.getVersesForEntity('people', 'x')).toHaveLength(200);
    expect(capped.searchEntities('a')).toHaveLength(200);
    const open = new TagGraphService(makeCtx(repo));
    expect(open.getVersesForEntity('people', 'x')).toHaveLength(300);
  });

  it('validates search categories before touching the repo, then answers [] for an empty query', () => {
    const searchEntities = vi.fn(() => []);
    const noRepo = new TagGraphService(makeCtx(null));
    expect(() => noRepo.searchEntities('a', ['bogus'])).toThrow(ServiceError);
    const svc = new TagGraphService(makeCtx({ searchEntities }));
    expect(svc.searchEntities('', ['people'])).toEqual([]);
    expect(searchEntities).not.toHaveBeenCalled();
    svc.searchEntities('adam', ['people']);
    expect(searchEntities).toHaveBeenCalledWith('adam', ['people']);
    svc.searchEntities('adam');
    expect(searchEntities).toHaveBeenLastCalledWith('adam', undefined);
  });

  it('enriches topic links from the topical module, leaving missing modules bare', () => {
    const repo = {
      getTopicLinksForEntity: () => [
        { entityId: 'e', entityCategory: 'people', sourceModule: 'Nave', topicId: 7, matchType: 'exact' },
        { entityId: 'e', entityCategory: 'people', sourceModule: 'Gone', topicId: 8, matchType: 'stem' },
      ],
    };
    const topical = {
      getTopic: () => ({ name: 'Adam' }),
      getRecursiveVerseCount: () => 12,
      getModuleInfo: () => ({ fullName: "Nave's" }),
    };
    expect(new TagGraphService(makeCtx(repo, topical)).getTopicLinksForEntity('people', 'e')).toEqual([
      {
        entity_id: 'e', entity_category: 'people', source_module: 'Nave', topic_id: 7, match_type: 'exact',
        topic_name: 'Adam', source_name: "Nave's", verse_count: 12,
      },
      {
        entity_id: 'e', entity_category: 'people', source_module: 'Gone', topic_id: 8, match_type: 'stem',
        topic_name: undefined, source_name: undefined, verse_count: undefined,
      },
    ]);
  });

  it('serves genealogy and desktop primitives unchanged', () => {
    const dataset = { module: 'genealogy', persons: [] };
    const getTopicLinksForEntity = vi.fn(() => ['raw']);
    const repo = {
      getGenealogyDataset: vi.fn(() => dataset),
      getTopicLinksForEntity,
      getEntityAliases: () => ['a'],
      getEntityByName: () => ({ id: 'n' }),
    };
    const svc = new TagGraphService(makeCtx(repo));
    expect(svc.getDataset('anything')).toBe(dataset);
    expect(repo.getGenealogyDataset).toHaveBeenCalledWith('genealogy');
    expect(svc.rawTopicLinks('e', 'people', 'Nave')).toEqual(['raw']);
    expect(getTopicLinksForEntity).toHaveBeenCalledWith('e', 'people', 'Nave');
    expect(svc.entityAliases('e', 'people')).toEqual(['a']);
    expect(svc.entityByName('x')).toEqual({ id: 'n' });
    const searchEntities = vi.fn(() => ['r']);
    const raw = new TagGraphService(makeCtx({ searchEntities }, undefined, { maxPage: 1 }));
    expect(raw.rawSearch('', [])).toEqual(['r']);
    expect(searchEntities).toHaveBeenCalledWith('', []);
    expect(new TagGraphService(makeCtx(null)).rawSearch('a')).toEqual([]);
  });
});
