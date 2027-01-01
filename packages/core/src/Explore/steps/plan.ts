/** What a step asks (design section 2, "Not translated yet"; section 3, pool). */
import type { WrittenQuestion } from '../content';
import { WRITTEN_KINDS } from '../content';
import type { FillSpec } from '../types';
import { MAX_STEP_QUESTIONS } from './composer';

export const MIN_STEP_QUESTIONS = 4;

/** Most questions of a step that lists its fills (older modules). */
export const MAX_LISTED_STEP = 15;

export interface StepPlan {
  status: 'ok' | 'skip';
  /** Playable written questions (words in the language, known kind), without spare ones, by sort order. */
  writtenKeys: string[];
  spareKeys: string[];
  /** Made questions to make; the first run's pool is `writtenKeys` plus these, at most `MAX_LISTED_STEP`. */
  fill: FillSpec[];
  /** Count of questions the run will have if every made one can be made. */
  planned: number;
}

const playable = (q: WrittenQuestion) => !!q.body && (WRITTEN_KINDS as readonly string[]).includes(q.kind);

export function planStep(i: { written: WrittenQuestion[]; fill: FillSpec[]; cap?: number; min?: number; madeAvailable?: number }): StepPlan {
  const cap = i.cap ?? MAX_LISTED_STEP, min = i.min ?? MIN_STEP_QUESTIONS;
  const ok = i.written.filter(playable).sort((a, b) => a.sortOrder - b.sortOrder);
  const writtenKeys = ok.filter((q) => !q.spare).map((q) => q.key).slice(0, cap);
  const spareKeys = ok.filter((q) => q.spare).map((q) => q.key);
  let room = cap - writtenKeys.length;
  const fill: FillSpec[] = [];
  for (const f of i.fill) {
    const count = Math.min(f.count, room);
    if (count > 0) { fill.push({ ...f, count }); room -= count; }
  }
  // Too few written questions: more made ones of the first fill kind, or blanks, down to the minimum.
  const made = () => fill.reduce((n, f) => n + f.count, 0);
  const lack = min - writtenKeys.length - made();
  if (lack > 0 && room > 0) {
    const add = Math.min(lack, room);
    const f = fill[0];
    if (f) f.count += add; else fill.push({ kind: 'blanks', count: add, help: 'bank' });
  }
  const makeable = Math.min(made(), i.madeAvailable ?? made());
  const planned = writtenKeys.length + made();
  return { status: writtenKeys.length + makeable >= min ? 'ok' : 'skip', writtenKeys, spareKeys, fill, planned };
}

/** Kinds per step, for tests and the validator's three-kinds rule. */
export function variety(questions: Array<{ kind: string }>): { kinds: Record<string, number>; distinct: number } {
  const kinds: Record<string, number> = {};
  for (const q of questions) kinds[q.kind] = (kinds[q.kind] ?? 0) + 1;
  return { kinds, distinct: Object.keys(kinds).length };
}

/**
 * The app-made content model: a step lists no fills; its made questions come from `make/makeForStep`. This is the
 * plan for such a step once they are made: the written ones by sort order (spare ones kept for replays), and whether
 * the whole step has enough (written plus made) to be played.
 */
export function planMade(i: { written: WrittenQuestion[]; made: number; cap?: number; min?: number }): Omit<StepPlan, 'fill'> {
  const cap = i.cap ?? MAX_STEP_QUESTIONS, min = i.min ?? MIN_STEP_QUESTIONS;
  const ok = i.written.filter(playable).sort((a, b) => a.sortOrder - b.sortOrder);
  const writtenKeys = ok.filter((q) => !q.spare).map((q) => q.key).slice(0, cap);
  const spareKeys = ok.filter((q) => q.spare).map((q) => q.key);
  const made = Math.max(0, Math.min(i.made, cap - writtenKeys.length));
  return { status: writtenKeys.length + made >= min ? 'ok' : 'skip', writtenKeys, spareKeys, planned: writtenKeys.length + made };
}
