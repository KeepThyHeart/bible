import type { WrittenQuestion, SectionContent } from '../content';
import type { PlayQuestion } from '../play';
import type { StageDef, StepDef } from '../types';
import type { ExploreTextPort } from '../generators';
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
    async remove(rs: Array<{ collection: string; key: string }>) { for (const r of rs) rows.delete(`${r.collection}\n${r.key}`); },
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

// ---------- round 2: a small synthetic badge with steps (invented text, no Bible content) ----------


const rg = (a: number, z: number) => ({ start: a, end: z });

/** Steps `know`, `understand` (made `place` is not used) and `check`; verses 1001001-1001012 split in three. */
export function stepsOf(): StepDef[] {
  return [
    { key: 'one', stage: 'know', sortOrder: 1, ranges: [rg(1001001, 1001004)], fill: [{ kind: 'blanks', count: 2, help: 'bank' }] },
    { key: 'two', stage: 'know', sortOrder: 2, ranges: [rg(1001005, 1001008)], fill: [{ kind: 'blanks', count: 2, help: 'letters' }] },
    { key: 'check', stage: 'check', sortOrder: 3, ranges: [rg(1001001, 1001012)], fill: [{ kind: 'review', count: 4 }] },
  ];
}

export const FIXTURE_STAGES: StageDef[] = [
  { stage: 1, minutes: 25, mix: 'sections', help: 'bank', needsReviews: 1, gapDays: 0 },
  { stage: 2, minutes: 25, mix: 'mixed', help: 'letters', needsReviews: 2, gapDays: 2 },
  { stage: 3, minutes: 25, mix: 'book', help: 'none', needsReviews: 3, gapDays: 2 },
];

/** Two required-or-elective sections `a` and `b`, three steps each, level 1 with three stages and a star level with one. */
export function stepBadge(o: Partial<BadgeDef> = {}): BadgeDef {
  const sec = (key: string, sortOrder: number, required: boolean): SectionDef => section(key, {
    required, sortOrder, group: 'g1', ranges: [rg(1001001, 1001012)], keyVerses: [rg(1001002, 1001002), rg(1001006, 1001006)],
    steps: stepsOf(), minutes: 15, reviewMinutes: 5, revision: 1, activities: [{ key: 'steps', kind: 'steps' }],
  });
  return {
    key: 'kth.test', version: 2,
    levels: [
      { level: 1, electives: 1, stages: FIXTURE_STAGES },
      { level: 2, electives: 2, stages: [{ stage: 1, minutes: 20, mix: 'star', help: 'none', needsReviews: 3, gapDays: 0 }] },
    ],
    groups: [{ key: 'g1', sortOrder: 1, minimum: {} }],
    sections: [sec('a', 1, true), sec('b', 2, false), sec('c', 3, false)],
    ...o,
  };
}

/** Eight written questions per know step and ten for the check: choice, truefalse, sequence, match, in turn. */
export function stepQuestions(sectionKey: string, steps: StepDef[] = stepsOf()): WrittenQuestion[] {
  const out: WrittenQuestion[] = [];
  let n = 0;
  for (const st of steps) {
    const count = st.stage === 'check' ? 10 : 8;
    for (let i = 0; i < count; i++) {
      n++;
      const key = `q${String(n).padStart(3, '0')}`;
      const verse = st.ranges[0]!.start + (i % 4);
      const base = { key, step: st.key, tier: 1 + (i % 3), sortOrder: n, spare: false };
      const word = `${sectionKey}${n}`;
      const verses = [rg(verse, verse)];
      switch (i % 4) {
        case 0:
          out.push({ ...base, kind: 'choice', data: { verses }, body: { ask: `Which lamp is number ${word}?`, right: `Lamp ${word}`, wrong: [`Lamp x${n}`, `Lamp y${n}`, `Lamp z${n}`], typed: [`lamp ${word}`], why: `It was lamp ${word}.` } });
          break;
        case 1:
          out.push({ ...base, kind: 'truefalse', data: { verses, answer: n % 2 === 0 }, body: { say: `Lamp ${word} was lit.`, why: `Lamp ${word} was ${n % 2 === 0 ? '' : 'not '}lit.` } });
          break;
        case 2:
          out.push({ ...base, kind: 'sequence', data: { verses, itemVerses: [rg(verse, verse), rg(verse + 1, verse + 1), rg(verse + 2, verse + 2)] }, body: { ask: 'Put these in order.', items: [`First ${word}`, `Second ${word}`, `Third ${word}`], why: 'This is the order.' } });
          break;
        default:
          out.push({ ...base, kind: 'match', data: { verses }, body: { ask: 'Match each lamp.', pairs: [[`A${word}`, `One ${word}`], [`B${word}`, `Two ${word}`], [`C${word}`, `Three ${word}`]], why: 'These go together.' } });
      }
    }
  }
  return out;
}

export function stepSectionContent(badgeKey: string, sectionKey: string): SectionContent {
  const steps = stepsOf();
  return { badge: badgeKey, section: sectionKey, revision: 1, steps: steps.map((s) => ({ key: s.key, stage: s.stage })), questions: stepQuestions(sectionKey, steps), quotes: [] };
}

/** Invented verse text: `Word<verse> alpha beta ...`, so blanks have words to hide. Verses 1001001-1001012 and 1002001-1002012. */
export function fakeText(): ExploreTextPort {
  const lines = ['lamp keeper climbed slowly toward bright morning hills', 'river carried quiet boats beyond winter shadows gently', 'baker kneaded warm bread before dawn arrived softly'];
  return {
    async getChapter(_t, book, chapter) {
      return Array.from({ length: 12 }, (_, i) => ({
        id: book * 1_000_000 + chapter * 1000 + i + 1, book, chapter, verse: i + 1,
        text: `Verse${i + 1} ${lines[i % 3]} number${i + 1} ending`, 
      }));
    },
  };
}

/** A written choice question as a PlayQuestion, for engine tests. */
export function playChoice(id: string, o: Partial<Extract<PlayQuestion, { form: 'choice' }>> = {}): PlayQuestion {
  return { form: 'choice', id, kind: 'choice', tier: 1, verses: [rg(1001001, 1001001)], ask: `Question ${id}?`, choices: ['A', 'B', 'C', 'D'], correct: 0, why: 'Because.', ...o };
}
