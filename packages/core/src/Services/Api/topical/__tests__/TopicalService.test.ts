import { describe, it, expect } from 'vitest';
import { TopicalService } from '../TopicalService';
import type { ServiceContext, ServiceLimits } from '../../ServiceContext';

function fakeRepo(name: string, topics: Record<number, { name: string; parent?: number }>) {
  const t = (id: number) => ({ topicId: id, name: topics[id].name, parentTopicId: topics[id].parent });
  return {
    getModuleInfo: () => ({ fullName: name }),
    getTopicsByVerse: () => Object.keys(topics).map(Number).map(t),
    getParentChain: (id: number) => (topics[id].parent ? [t(topics[id].parent!)] : []),
    getRecursiveVerseCount: (id: number) => id * 10,
    getRecursiveReferenceCount: (id: number) => id * 100,
    getReferenceCount: (id: number) => id,
    getTopic: (id: number) => (topics[id] ? t(id) : undefined),
    getChildren: (id: number) => Object.keys(topics).map(Number).filter(k => topics[k].parent === id).map(t),
    searchTopics: (_q: string, o: { limit?: number }) => { lastSearchLimit = o.limit; return Object.keys(topics).map(Number).map(t); },
    getRecursiveVersesForTopic: () => [{ topicId: 1, startVerseId: 1, endVerseId: 2, context: undefined, sortOrder: 0 }],
    getChildCounts: () => new Map(),
  };
}
let lastSearchLimit: number | undefined;

function build(limits: ServiceLimits, abbrs: string[]) {
  const repos = Object.fromEntries(abbrs.map(a => [a, fakeRepo(`Full ${a}`, { 1: { name: 'Root' }, 2: { name: 'Kid', parent: 1 } })]));
  return new TopicalService({
    modules: {
      list: () => abbrs.map(a => ({ abbreviation: a, getAbbreviation: () => a })),
      repo: (type: string, abbr: string) => (type === 'topicalIndex' ? (repos[abbr] ?? null) : null),
    },
    limits,
  } as unknown as ServiceContext);
}

describe('TopicalService', () => {
  it('lists modules with full names', () => {
    expect(build({}, ['A', 'B']).getModules()).toEqual([
      { abbreviation: 'A', name: 'Full A' }, { abbreviation: 'B', name: 'Full B' },
    ]);
  });

  it('caps modules after excluding, and desktop methods do not cap', () => {
    const svc = build({ maxTopicalModules: 2 }, ['A', 'B', 'C', 'D']);
    const sources = (rows: { source_abbreviation: string }[]) => [...new Set(rows.map(r => r.source_abbreviation))];
    expect(sources(svc.getTopicsForVerse(1))).toEqual(['A', 'B']);
    expect(sources(svc.getTopicsForVerse(1, ['A']))).toEqual(['B', 'C']);
    expect(sources(svc.desktopTopicsForVerse(1))).toEqual(['A', 'B', 'C', 'D']);
  });

  it('web rows carry ancestors with reference_count; desktop rows do not', () => {
    const svc = build({}, ['A']);
    const web = svc.getTopicsForVerse(1).find(r => r.topic_id === 2)!;
    expect(web.parent_name).toBe('Root');
    expect(web.ancestors[0]).toEqual({ topic_id: 1, name: 'Root', verse_count: 10, reference_count: 100 });
    const desk = svc.desktopTopicsForVerse(1).find(r => r.topic_id === 2)!;
    expect(desk.ancestors[0]).toEqual({ topic_id: 1, name: 'Root', verse_count: 10 });
    expect(desk).not.toHaveProperty('reference_count');
  });

  it('getTopic: null for missing topic or module; hasModule tells them apart', () => {
    const svc = build({}, ['A']);
    expect(svc.getTopic('A', 99)).toBeNull();
    expect(svc.getTopic('NOPE', 1)).toBeNull();
    expect(svc.hasModule('A')).toBe(true);
    expect(svc.hasModule('NOPE')).toBe(false);
    const d = svc.getTopic('A', 1)!;
    expect(d.children[0]).toMatchObject({ topic_id: 2, reference_count: 200, child_count: 0 });
    expect(d.reference_count).toBe(100);
    expect(svc.desktopTopic('A', 1)).toMatchObject({ source_abbreviation: 'A', source_name: 'Full A' });
  });

  it('search: empty query is empty, per-module limit is min(50, maxPage)', () => {
    const svc = build({ maxPage: 20 }, ['A']);
    expect(svc.searchTopics('')).toEqual([]);
    svc.searchTopics('x');
    expect(lastSearchLimit).toBe(20);
    build({}, ['A']).searchTopics('x');
    expect(lastSearchLimit).toBe(50);
  });

  it('verses: mirror gives [] for a missing module, the primitive gives null', () => {
    const svc = build({}, ['A']);
    expect(svc.getVersesForTopic('NOPE', 1)).toEqual([]);
    expect(svc.versesForTopic('NOPE', 1)).toBeNull();
    expect(svc.getVersesForTopic('A', 1)).toHaveLength(1);
  });
});
