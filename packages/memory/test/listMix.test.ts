/** A run inside one list mixes reviews with learning (`todayQueue` with `mix`, `flows.ts`). */
import { describe, expect, it } from 'vitest';
import { flowRemaining, nextFlowTarget } from '../src/ui/flows';
import type { Flow } from '../src/ui/state';
import { listStatus } from '../src/core/listStatus';
import { DAY, HOUR, NOW, makePassageView, makePlan, makeRung } from './helpers/planFactory';

const past = { attempts: 2, level: 2, lastPractisedAt: NOW - 3 * DAY, firstPractisedAt: NOW - 9 * DAY };
const due = (id: number) => makePassageView({ id, rungs: [makeRung('blanks', { ...past, dueAt: NOW - HOUR })] });
const learning = (id: number) => makePassageView({ id, rungs: [makeRung('blanks', { ...past, dueAt: NOW + DAY })] });
const fresh = (id: number) => makePassageView({ id });

/** Every verse the run serves, with what was left before each. */
function run(plan: ReturnType<typeof makePlan>, list?: number): { ids: number[]; left: (number | null)[] } {
  const ids: number[] = [];
  const left: (number | null)[] = [];
  let flow: Flow = { kind: 'today', skipped: [], ...(list !== undefined ? { list } : {}) };
  for (;;) {
    // Every new verse served so far was started today.
    const opts = { startedToday: ids.filter((id) => id >= 5).length };
    const t = nextFlowTarget(plan, flow, NOW, Math.random, opts);
    if (!t) return { ids, left };
    left.push(flowRemaining(plan, flow, NOW, opts));
    ids.push(t.passageId);
    flow = { ...flow, skipped: [...(flow as { skipped: readonly number[] }).skipped, t.passageId] } as Flow;
  }
}

describe('list run', () => {
  const plan = makePlan({ passages: [due(1), due(2), due(3), learning(4), fresh(5), fresh(6), fresh(7), fresh(8), fresh(9)] });

  it('alternates reviews with learning, caps new verses at three a day, and counts down', () => {
    expect(run(plan, 1)).toEqual({ ids: [1, 4, 2, 5, 3, 6, 7], left: [7, 6, 5, 4, 3, 2, 1] });
  });

  it('leaves the main Today queue as it was: reviews, then new, nothing early', () => {
    expect(run(plan).ids).toEqual([1, 2, 3, 5, 6, 7]);
  });
});

describe('listStatus after practice today', () => {
  it('counts verses, and a verse practised today with another activity due comes back tomorrow', () => {
    const pv = makePassageView({ verseCount: 4, rungs: [
      makeRung('refmatch', { ...past, lastPractisedAt: NOW - HOUR, dueAt: NOW + 3 * DAY }),
      makeRung('blanks', { ...past, dueAt: NOW - HOUR }),
    ] });
    const tomorrow = new Date(NOW + DAY).setHours(0, 0, 0, 0);
    expect(listStatus([pv], NOW)).toMatchObject({ verses: 4, dueCount: 0, nextReviewAt: tomorrow });
  });
});
