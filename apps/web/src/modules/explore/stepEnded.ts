import type { Explore } from '@bible/core/browser';

/**
 * What a finished step leaves for the section page to show on top. In memory only: taken once, by the section page that opens next,
 * so a reload, another page or another step never brings it back.
 */
export type StepEnded =
  | { kind: 'done'; badge: string; section: string; step: string; outcome: Explore.StepOutcome }
  | { kind: 'testFailed'; badge: string; section: string; step: string; right: number; total: number };

let held: StepEnded | null = null;
export function holdStepEnded(e: StepEnded): void { held = e; }
export function takeStepEnded(badge: string, section: string): StepEnded | null {
  const e = held;
  held = null;
  return e && e.badge === badge && e.section === section ? e : null;
}
