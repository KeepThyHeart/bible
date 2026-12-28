import { describe, it, expect } from 'vitest';
import type { Explore } from '@bible/core/browser';
import { englishT } from './HomeTestT';
import { waitingText, whenText } from './waitingText';
import type { WaitingCtx } from './waitingText';

const NOW = Date.parse('2026-03-02T10:00:00Z'); // a Monday
const DAY = 86_400_000;
const at = (n: number): Explore.DayRef => ({ day: n, atMs: NOW + n * DAY });
const names: Record<string, string> = { fall: 'The fall', joseph: 'Joseph', flood: 'Noah and the flood' };
const ctx: WaitingCtx = { lang: 'en', nowMs: NOW, sectionName: (k) => names[k] ?? k };

describe('waitingText', () => {
  it('says each case in the words of the design table', async () => {
    const t = await englishT();
    const say = (w: Explore.Waiting) => waitingText(t, w, ctx);
    expect(say({ kind: 'thirdSection', section: 'flood', opens: at(1) }))
      .toBe('Two sections finished today. The last step of this one opens tomorrow. Everything else is open.');
    expect(say({ kind: 'reviewNotDue', section: 'flood', n: 1, opens: at(3) })).toBe('Next review on Thursday.');
    expect(say({ kind: 'reviewNotDue', section: 'flood', n: 2, opens: at(1) })).toBe('Next review tomorrow.');
    expect(say({ kind: 'reviewReady', section: 'flood', n: 1, minutes: 8 })).toBe('Review ready.');
    expect(say({ kind: 'stageNext', level: 1, stage: 2, passed: 1, opens: at(4) }))
      .toBe('Part 1 done. Part 2 opens on Friday. A little time between them helps it stay.');
    expect(say({ kind: 'stageNotPassed', level: 1, stage: 1, weak: ['fall', 'joseph'], opens: at(1) }))
      .toBe('Most of it is there. 2 parts to go over again: The fall and Joseph. The questions on them open tomorrow.');
    expect(say({ kind: 'stageNotPassed', level: 1, stage: 1, weak: ['fall'] }))
      .toBe('Most of it is there. One part to go over again: The fall.');
    expect(say({ kind: 'stageLocked', level: 1, stage: 1, reason: 'sections' })).toBe('The badge review opens when the sections are done.');
    expect(say({ kind: 'stageLocked', level: 1, stage: 2, reason: 'previous' })).toBe('This part opens when the one before it is passed.');
  });

  it('never says late, too fast or a clock', async () => {
    const t = await englishT();
    const all: Explore.Waiting[] = [
      { kind: 'thirdSection', section: 'a', opens: at(1) }, { kind: 'reviewNotDue', section: 'a', n: 1, opens: at(2) },
      { kind: 'reviewReady', section: 'a', n: 3, minutes: 5 }, { kind: 'stageNext', level: 1, stage: 3, passed: 2, opens: at(2) },
      { kind: 'stageNotPassed', level: 1, stage: 1, weak: ['fall'], opens: at(1) },
    ];
    for (const w of all) expect(waitingText(t, w, ctx)).not.toMatch(/late|too fast|overdue|\d+:\d\d|hours? left|\bin \d+ days?/i);
  });

  it('names days in the UI language and uses tomorrow for the next day', async () => {
    const t = await englishT();
    expect(whenText(t, at(1), ctx)).toBe('tomorrow');
    expect(whenText(t, at(0), ctx)).toBe('today');
    expect(whenText(t, at(-2), ctx)).toBe('today');
    expect(whenText(t, at(3), ctx)).toBe('on Thursday');
    expect(whenText(t, at(3), { ...ctx, lang: 'de' })).toBe('on Donnerstag');
    expect(whenText(t, at(20), ctx)).toBe('on Mar 22');
  });
});
