import { describe, it, expect } from 'vitest';
import { XrefGraphFacade, checkEgoOptions } from '../XrefGraphFacade';
import { CrossReferenceRepository } from '../../../../Data/Repositories/CrossReferenceRepository';
import { TestSqliteProvider } from '../../../../__tests__/helpers/TestSqliteProvider';
import { ServiceError } from '../../ServiceError';
import type { ServiceContext } from '../../ServiceContext';

const JOHN_3_16 = 43003016;
const ROM_5_8 = 45005008;
const ROM_8_32 = 45008032;

function makeRepo(): CrossReferenceRepository {
  const provider = new TestSqliteProvider(':memory:');
  provider.exec(`
    CREATE TABLE module_info (info_id INTEGER PRIMARY KEY, abbreviation TEXT, full_name TEXT, version TEXT);
    INSERT INTO module_info VALUES (1, 'TSK', 'Test', '1');
    CREATE TABLE cross_reference_group (group_id INTEGER PRIMARY KEY, verse_id_start INTEGER, verse_id_end INTEGER, phrase TEXT, sort_order INTEGER, metadata TEXT);
    CREATE TABLE verse_link (link_id INTEGER PRIMARY KEY AUTOINCREMENT, source_type TEXT, source_id INTEGER, verse_id_start INTEGER, verse_id_end INTEGER, link_type TEXT DEFAULT 'cross_reference', sort_order INTEGER DEFAULT 0, context TEXT, metadata TEXT);
    INSERT INTO cross_reference_group VALUES (1, ${JOHN_3_16}, ${JOHN_3_16}, 'God so loved', 0, NULL);
    INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, sort_order) VALUES
      ('cross_reference_group', 1, ${ROM_5_8}, ${ROM_5_8}, 0),
      ('cross_reference_group', 1, ${ROM_8_32}, ${ROM_8_32}, 1);
  `);
  return new CrossReferenceRepository(provider);
}

function facade(installed = true) {
  const repo = makeRepo();
  const mod = { abbreviation: 'TSK', moduleName: 'Treasury', getAbbreviation: () => 'TSK' };
  return new XrefGraphFacade({
    modules: {
      list: () => (installed ? [mod] : []),
      repo: (type: string, abbr: string) => (type === 'crossRef' && abbr === 'TSK' ? repo : null),
    },
    limits: {},
  } as unknown as ServiceContext);
}

describe('XrefGraphFacade', () => {
  it('lists sources and builds ego graphs and neighbours', () => {
    const f = facade();
    expect(f.sources()).toEqual([{ abbreviation: 'TSK', name: 'Treasury' }]);
    const graph = f.getEgoGraph(JOHN_3_16, { depth: 1 });
    expect(graph.nodes.map((n) => n.verseId)).toContain(ROM_5_8);
    expect(f.getNeighbours(JOHN_3_16, 1)).toHaveLength(1);
    expect(f.getNeighbours(JOHN_3_16).length).toBe(2);
  });

  it('caches the index by fingerprint and serves arcs, filtered arcs and the book matrix', () => {
    const f = facade();
    expect(f.index()).toBe(f.index());
    const arcs = f.getChapterArcs();
    expect(arcs.pairs.length).toBeGreaterThan(0);
    expect(f.getChapterArcs(1).pairs.length).toBeLessThanOrEqual(arcs.pairs.length);
    expect(f.getBookMatrix()).toBe(f.index().books);
    f.reset();
    expect(f.index()).not.toBeUndefined();
  });

  it('validates like the web route', () => {
    const f = facade();
    const code = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof ServiceError ? e.code : 'other'; } return 'none'; };
    expect(code(() => f.getEgoGraph(JOHN_3_16, { depth: 9 as 1 }))).toBe('invalid_input');
    expect(code(() => f.getEgoGraph(JOHN_3_16, { depth: 1, minWeight: 2 }))).toBe('invalid_input');
    expect(code(() => f.getEgoGraph(JOHN_3_16, { depth: 1, maxNodes: NaN }))).toBe('invalid_input');
    expect(code(() => f.getEgoGraph(JOHN_3_16, { depth: 1, sources: ['bad name'] }))).toBe('invalid_input');
    expect(code(() => f.getNeighbours(JOHN_3_16, 0))).toBe('invalid_input');
    expect(code(() => f.getNeighbours(JOHN_3_16, 501))).toBe('invalid_input');
    expect(() => checkEgoOptions({ depth: 3, sources: ['TSK'] })).not.toThrow();
  });

  it('primitives skip validation (desktop keeps its own)', () => {
    const f = facade();
    expect(f.neighboursFor(JOHN_3_16, 0)).toBeDefined();
  });
});
