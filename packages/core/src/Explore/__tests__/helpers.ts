import type { ExploreRecordPort, ExploreRow } from '../store';
import { activityKey, awardKey, emptyProgress, sectionKey } from '../types';
import type { BadgeDef, ExploreProgress, SectionDef } from '../types';

export function memoryPort(): ExploreRecordPort & { rows: Map<string, ExploreRow>; writes: number } {
  const rows = new Map<string, ExploreRow>();
  const port = {
    rows, writes: 0,
    async list(collection: string) {
      return [...rows.values()].filter((r) => r.collection === collection).map((r) => ({ key: r.key, value: r.value }));
    },
    async put(rs: ExploreRow[]) { port.writes++; for (const r of rs) rows.set(`${r.collection}\n${r.key}`, JSON.parse(JSON.stringify(r))); },
  };
  return port;
}

export function section(key: string, o: Partial<SectionDef> = {}): SectionDef {
  return {
    key, required: false, group: 'g1', sortOrder: 0, ranges: [{ start: 1001001, end: 1001010 }], keyVerses: [], points: [],
    activities: [{ key: 'order', kind: 'order' }, { key: 'blanks', kind: 'blanks' }], after: [], ...o,
  };
}

/** Ten sections s1..s10 in groups g1 (s1-s5) and g2 (s6-s10); s1 required. */
export function badge(o: Partial<BadgeDef> = {}): BadgeDef {
  const sections: SectionDef[] = [];
  for (let i = 1; i <= 10; i++) sections.push(section(`s${i}`, { sortOrder: i, group: i <= 5 ? 'g1' : 'g2', required: i === 1 }));
  return {
    key: 'kth.test', version: 1,
    levels: [{ level: 1, electives: 3 }, { level: 2, electives: 6 }, { level: 3, electives: 9 }],
    groups: [{ key: 'g1', sortOrder: 1, minimum: { 1: 1, 2: 2 } }, { key: 'g2', sortOrder: 2, minimum: { 1: 1, 2: 2 } }],
    sections, ...o,
  };
}

export const T = (n: number) => `2026-01-01T00:00:${String(n).padStart(2, '0')}Z`;

/** Mark whole sections done (all activities + section row) at time T(n). */
export function finish(p: ExploreProgress, def: BadgeDef, keys: string[], n = 1): ExploreProgress {
  for (const k of keys) {
    const s = def.sections.find((x) => x.key === k)!;
    for (const a of s.activities) p.activities.set(activityKey(def.key, k, a.key), { at: T(n), version: 1 });
    p.sections.set(sectionKey(def.key, k), { at: T(n), version: 1 });
  }
  return p;
}

export function award(p: ExploreProgress, def: BadgeDef, level: number, n: number, sections: string[] = ['s1']): ExploreProgress {
  p.awards.set(awardKey(def.key, level), { at: T(n), version: 1, sections, score: 9, questions: 10, pass: 8 });
  return p;
}

export { emptyProgress };

/** A deterministic rng. */
export function seq(seed = 1): () => number {
  let a = seed;
  return () => { a = (a * 1664525 + 1013904223) % 4294967296; return a / 4294967296; };
}
