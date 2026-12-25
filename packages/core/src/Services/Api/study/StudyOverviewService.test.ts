import { describe, it, expect, vi } from 'vitest';
import { StudyOverviewService } from './StudyOverviewService';
import { ServiceError } from '../ServiceError';
import type { ISql } from '../../../Data/Core/ISql';
import type { ServiceContext } from '../ServiceContext';

const PARENT = { topicId: 5189, name: 'Condescension Of God' };

function sqlWith(row: unknown): ISql {
  return { queryOne: vi.fn(() => row) } as unknown as ISql;
}

function svcWithTopical(withModule = true) {
  const getParentChain = vi.fn(() => [PARENT, { name: 'No Id' }]);
  const getRecursiveVerseCount = vi.fn(() => 268);
  const ctx = {
    modules: { repo: (_t: string, abbr: string) => (withModule && abbr === 'Nave' ? { getParentChain, getRecursiveVerseCount } : null) },
  } as unknown as Pick<ServiceContext, 'modules'>;
  return { svc: new StudyOverviewService(ctx), getParentChain };
}

const row = (topics: unknown) => ({
  commentary_overview: '[{"m":"x"}]',
  topics: JSON.stringify(topics),
  crossrefs: '{"1":[]}',
  entities: '{}',
});

describe('StudyOverviewService.validateChapter', () => {
  it('rejects bad books and chapters with the web messages', () => {
    const svc = new StudyOverviewService();
    for (const [b, c, msg] of [[0, 1, 'Invalid book number'], [67, 1, 'Invalid book number'], [1.5, 1, 'Invalid book number'],
      [NaN, 1, 'Invalid book number'], [1, 0, 'Invalid chapter number'], [1, NaN, 'Invalid chapter number']] as const) {
      try { svc.validateChapter(b, c); throw new Error('no throw'); } catch (e) {
        expect(e).toBeInstanceOf(ServiceError);
        expect((e as ServiceError).code).toBe('invalid_input');
        expect((e as ServiceError).message).toBe(msg);
      }
    }
    expect(() => svc.validateChapter(66, 1)).not.toThrow();
  });
});

describe('StudyOverviewService.readCached', () => {
  it('returns null when there is no row', () => {
    expect(new StudyOverviewService().readCached(sqlWith(undefined), 1, 1)).toBeNull();
  });

  it('parses a row and marks it cached', () => {
    const out = new StudyOverviewService().readCached(sqlWith(row({})), 1, 1);
    expect(out).toEqual({ commentary: [{ m: 'x' }], topics: {}, crossrefs: { 1: [] }, entities: {}, cached: true });
  });

  it('backfills id-less ancestors once per topic and leaves modern rows alone', () => {
    const { svc, getParentChain } = svcWithTopical();
    const topic = (id: number, extra: object) => ({ id, n: 'T', vc: 1, src: 'Nave', sn: 'N', ...extra });
    const out = svc.readCached(
      sqlWith(row({ '1': [topic(9, { p: 'A > B' }), topic(9, { p: 'A > B' }), topic(10, { p: 'A', a: [[1, 'A', 2]] }), topic(11, {})] })),
      1, 1,
    )!;
    expect(out.topics['1'][0].a).toEqual([[5189, 'Condescension Of God', 268]]);
    expect(out.topics['1'][1].a).toEqual([[5189, 'Condescension Of God', 268]]);
    expect(out.topics['1'][2].a).toEqual([[1, 'A', 2]]);
    expect(out.topics['1'][3].a).toBeUndefined();
    expect(getParentChain).toHaveBeenCalledTimes(1);
  });

  it('leaves ancestors id-less when the module is not installed', () => {
    const { svc } = svcWithTopical(false);
    const out = svc.readCached(sqlWith(row({ '1': [{ id: 9, n: 'T', vc: 1, src: 'Nave', sn: 'N', p: 'A > B' }] })), 1, 1)!;
    expect(out.topics['1'][0].a).toBeUndefined();
  });

  it('validates before querying', () => {
    const sql = sqlWith(row({}));
    expect(() => new StudyOverviewService().readCached(sql, 0, 1)).toThrow(ServiceError);
    expect(sql.queryOne).not.toHaveBeenCalled();
  });
});

describe('StudyOverviewService.compute and empty', () => {
  it('fills only the requested sections', () => {
    const context = {
      commentaryModules: [],
      crossRefModules: [],
      topicService: { getChapterTopics: vi.fn(() => ({ 1: [] })) },
      tagGraph: null,
    };
    const svc = new StudyOverviewService();
    const out = svc.compute(context as never, 1, 1, ['topics']);
    expect(out.topics).toEqual({ 1: [] });
    expect(out.commentary).toEqual([]);
    expect(out.crossrefs).toEqual({});
    expect(out.entities).toEqual({});
    expect(context.topicService.getChapterTopics).toHaveBeenCalledWith(1, 1);
    expect(svc.compute(context as never, 1, 1, []).topics).toEqual({});
  });

  it('builds the empty payload', () => {
    expect(StudyOverviewService.empty(false)).toEqual({ commentary: [], topics: {}, crossrefs: {}, entities: {}, cached: false });
  });
});
