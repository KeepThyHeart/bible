/**
 * Stored progress read against the definition of today. Nothing here is written back: rows stay as they are, and the maps the rules
 * read are completed or cleaned in memory after every load.
 *
 *  - A section row counts only when one of the section's step rows is as old as it or older. The older activity flow wrote section rows
 *    with no steps behind them; the first step finished later must not turn such a section into a finished one.
 *  - A step that took the place of earlier ones (`was`) is done when all of them were, with their scores together.
 *  - A place left in a step of earlier content that does not list its questions cannot be taken up again: it is not read. (One that
 *    does is checked question by question when the content is at hand: `rowForContent`.)
 *  - A section that was finished stays finished when its steps are laid out anew: all its steps of today show as done.
 */
import { ms } from './rules';
import { stepScore } from './scores';
import { sectionKey, stepKey } from './types';
import type { BadgeDef, ExploreProgress, StepRow } from './types';

/** Oldest step row time of each `badge/section`, whatever the step is called. */
function oldestSteps(progress: ExploreProgress): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, row] of progress.steps) {
    const at = k.slice(0, k.lastIndexOf('/'));
    out.set(at, Math.min(out.get(at) ?? Infinity, ms(row.at)));
  }
  return out;
}

/** `badge/section` keys of section rows that are not a stepped completion. */
export function sectionRowsWithoutSteps(defs: readonly BadgeDef[], progress: ExploreProgress): string[] {
  const oldest = oldestSteps(progress);
  const out: string[] = [];
  for (const def of defs) for (const s of def.sections) {
    const k = sectionKey(def.key, s.key);
    const row = progress.sections.get(k);
    if (s.steps?.length && row && !((oldest.get(k) ?? Infinity) <= ms(row.at))) out.push(k);
  }
  return out;
}

/** Completes `progress` in place for the definitions of today. */
export function carryOver(defs: readonly BadgeDef[], progress: ExploreProgress): void {
  for (const k of sectionRowsWithoutSteps(defs, progress)) progress.sections.delete(k);
  for (const def of defs) for (const s of def.sections) {
    const finished = progress.sections.get(sectionKey(def.key, s.key));
    if (s.steps?.length && s.revision !== undefined) {
      for (const k of [sectionKey(def.key, s.key), ...s.steps.map((st) => stepKey(def.key, s.key, st.key))]) {
        const row = progress.resume.get(k);
        if (row && row.revision !== s.revision && !row.ids?.length) progress.resume.delete(k);
      }
    }
    for (const st of s.steps ?? []) {
      const key = stepKey(def.key, s.key, st.key);
      const old = (st.was ?? []).map((w) => stepKey(def.key, s.key, w));
      if (old.length) {
        const best = old.map((k) => progress.best.get(k)).filter((b): b is NonNullable<typeof b> => !!b);
        if (best.length === old.length) {
          const sum = { at: best.reduce((a, b) => (ms(b.at) > ms(a) ? b.at : a), best[0]!.at), right: best.reduce((a, b) => a + b.right, 0), asked: best.reduce((a, b) => a + b.asked, 0) };
          const own = progress.best.get(key);
          if (!own || stepScore(sum.right, sum.asked) > stepScore(own.right, own.asked)) progress.best.set(key, { ...sum, ...(best.some((b) => b.test) ? { test: true as const } : {}) });
        }
      }
      if (progress.steps.has(key)) continue;
      const rows = old.map((k) => progress.steps.get(k));
      if (rows.length && rows.every((r): r is StepRow => !!r)) progress.steps.set(key, rows.reduce((a, r) => (ms(r.at) > ms(a.at) ? r : a)));
      else if (finished) progress.steps.set(key, { ...finished, how: 'played' });
    }
  }
}
