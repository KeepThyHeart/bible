/**
 * Scores (design section 4). Pure.
 *
 * Step score = own questions right on the first try / own questions asked, whole percent, rounded down.
 * Section score = mean of the steps' best scores, rounded down (steps never played, and skipped steps,
 * are left out; no step played: no score). Best only rises: the store keeps the highest.
 * Testing out counts at most 90, so a perfect mark always takes a full run.
 */
import { playableSteps, sectionStatus } from './rules';
import { stepKey } from './types';
import type { BadgeDef, ExploreProgress, SectionDef } from './types';

export const TESTED_CAP = 90;
export const PERFECT = 100;

/** Whole percent, rounded down. 0 when nothing was asked. */
export function stepScore(right: number, asked: number): number {
  return asked > 0 ? Math.floor((100 * right) / asked) : 0;
}

/**
 * The numbers to store for a step passed by "I know this part": the share is capped at 90. Returns
 * numbers that give exactly that score (`stepScore(right, asked) === score`), for `saveBest`.
 */
export function testedScore(right: number, asked: number): { right: number; asked: number; score: number } {
  const score = stepScore(right, asked);
  return score > TESTED_CAP ? { right: TESTED_CAP / 10, asked: 10, score: TESTED_CAP } : { right, asked, score };
}

export const isPerfect = (score: number | undefined): boolean => score === PERFECT;

/** The best score of a step, or undefined when never played. */
export function bestStepScore(badge: string, section: string, step: string, progress: ExploreProgress): number | undefined {
  const b = progress.best.get(stepKey(badge, section, step));
  return b ? stepScore(b.right, b.asked) : undefined;
}

/** The section score: mean of the best scores of the steps played, rounded down; undefined when none was. */
export function sectionScore(badge: string, section: SectionDef, progress: ExploreProgress, skipped?: ReadonlySet<string>): number | undefined {
  const scores = playableSteps(section, skipped)
    .map((s) => bestStepScore(badge, section.key, s.key, progress))
    .filter((x): x is number => x !== undefined);
  if (!scores.length) return undefined;
  return Math.floor(scores.reduce((a, b) => a + b, 0) / scores.length);
}

/** A section is perfect when it is done and every playable step's best is 100. */
export function isSectionPerfect(badge: string, section: SectionDef, progress: ExploreProgress, skipped?: ReadonlySet<string>): boolean {
  const steps = playableSteps(section, skipped);
  if (!steps.length || sectionStatus(badge, section, progress, { skipped }).state !== 'done') return false;
  return steps.every((s) => bestStepScore(badge, section.key, s.key, progress) === PERFECT);
}

/** "N of M sections perfect". */
export function perfectSections(def: BadgeDef, progress: ExploreProgress, skipped?: ReadonlySet<string>): { perfect: number; total: number } {
  return {
    perfect: def.sections.filter((s) => isSectionPerfect(def.key, s, progress, skipped)).length,
    total: def.sections.length,
  };
}
