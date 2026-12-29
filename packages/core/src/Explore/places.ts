/**
 * The places kept in half-finished steps (round 3). One `resume` row per step, keyed `badge/section/step`;
 * rows written before that are keyed `badge/section` and hold the place of their `step`. Stage rows
 * (`badge/level/stage`) carry `step: 'stage:…'`, so `row.step === step` tells them apart.
 */
import type { ExploreProgress, ResumeRow } from './types';

export const stepPlaceKey = (badge: string, section: string, step: string) => `${badge}/${section}/${step}`;

const newer = (a: ResumeRow | undefined, b: ResumeRow | undefined): ResumeRow | undefined =>
  !a ? b : !b ? a : Date.parse(b.at) > Date.parse(a.at) ? b : a;

/** The kept place of one step, or undefined. */
export function stepPlace(p: Pick<ExploreProgress, 'resume'>, badge: string, section: string, step: string): ResumeRow | undefined {
  const own = p.resume.get(stepPlaceKey(badge, section, step));
  const old = p.resume.get(`${badge}/${section}`);
  return newer(own?.step === step ? own : undefined, old?.step === step ? old : undefined);
}

/** Every kept place of a section's steps (`steps`: the step keys to look at), newest first. */
export function sectionPlaces(p: Pick<ExploreProgress, 'resume'>, badge: string, section: string, steps: readonly string[]): Array<{ step: string; row: ResumeRow }> {
  const out: Array<{ step: string; row: ResumeRow }> = [];
  for (const step of steps) {
    const row = stepPlace(p, badge, section, step);
    if (row) out.push({ step, row });
  }
  return out.sort((a, b) => Date.parse(b.row.at) - Date.parse(a.row.at) || (a.step < b.step ? -1 : 1));
}

/** Forget a step's place in memory (both key forms). */
export function dropStepPlace(p: Pick<ExploreProgress, 'resume'>, badge: string, section: string, step: string): void {
  p.resume.delete(stepPlaceKey(badge, section, step));
  if (p.resume.get(`${badge}/${section}`)?.step === step) p.resume.delete(`${badge}/${section}`);
}
