/** Round 3: the reading given before each step, from what its questions use. */
import { describe, expect, it } from 'vitest';
import { rangesRef, stepReading } from '../texts';

const v = (b: number, c: number, n: number) => b * 1_000_000 + c * 1000 + n;
const names: Record<number, string> = { 1: 'Genesis', 43: 'John', 45: 'Romans', 58: 'Hebrews' };
const bn = (b: number) => names[b] ?? `B${b}`;

// A section like Genesis "abram": several passages, key verses, connected passages elsewhere.
const section = {
  ranges: [{ start: v(1, 12, 1), end: v(1, 12, 9) }, { start: v(1, 15, 1), end: v(1, 15, 999) }],
  keyVerses: [{ start: v(1, 15, 5), end: v(1, 15, 6) }, { start: v(1, 12, 2), end: v(1, 12, 2) }],
  connected: [{ start: v(58, 11, 8), end: v(58, 11, 8) }, { start: v(45, 4, 3), end: v(45, 4, 3) }],
};

describe('stepReading', () => {
  it('a know step reads its own verses, not the whole section', () => {
    const r = stepReading(section, { stage: 'know', ranges: [{ start: v(1, 15, 1), end: v(1, 15, 6) }] });
    expect(r).toEqual({ kind: 'own', ranges: [{ start: v(1, 15, 1), end: v(1, 15, 6) }] });
    expect(rangesRef(r!.ranges, bn)).toBe('Genesis 15:1-6');
  });

  it('understand and check steps cover the whole section, and say so', () => {
    for (const stage of ['understand', 'check'] as const) {
      const r = stepReading(section, { stage, ranges: [] });
      expect(r?.kind).toBe('whole');
      expect(rangesRef(r!.ranges, bn)).toBe('Genesis 12:1-9; 15');
    }
  });

  it('a step loaded with the section\'s passages (stored without verses) is the whole section', () => {
    expect(stepReading(section, { stage: 'understand', ranges: section.ranges })?.kind).toBe('whole');
    expect(stepReading(section, { stage: 'check', ranges: [...section.ranges].reverse() })?.kind).toBe('whole');
    expect(stepReading(section, { stage: 'verses', ranges: section.ranges })?.kind).toBe('key');
    expect(stepReading(section, { stage: 'connect', ranges: section.ranges })?.kind).toBe('elsewhere');
    // A check stored with a part of the section names that part.
    expect(stepReading(section, { stage: 'check', ranges: [{ start: v(1, 15, 1), end: v(1, 15, 6) }] })?.kind).toBe('own');
  });

  it('the section\'s own suggested reading wins for a whole-section step', () => {
    const r = stepReading({ ...section, reading: [{ start: v(1, 12, 1), end: v(1, 12, 5) }] }, { stage: 'check', ranges: [] });
    expect(rangesRef(r!.ranges, bn)).toBe('Genesis 12:1-5');
  });

  it('a verses step reads the key verses, in Bible order, the book named once', () => {
    const r = stepReading(section, { stage: 'verses', ranges: [] });
    expect(r?.kind).toBe('key');
    expect(rangesRef(r!.ranges, bn)).toBe('Genesis 12:2; 15:5-6');
  });

  it('a verses step without key verses falls back to the whole section', () => {
    expect(stepReading({ ...section, keyVerses: [] }, { stage: 'verses', ranges: [] })?.kind).toBe('whole');
  });

  it('a connect step reads the passages elsewhere; without any it shows no reading', () => {
    const r = stepReading(section, { stage: 'connect', ranges: [] });
    expect(r?.kind).toBe('elsewhere');
    expect(rangesRef(r!.ranges, bn)).toBe('Romans 4:3; Hebrews 11:8');
    expect(stepReading({ ...section, connected: [] }, { stage: 'connect', ranges: [] })).toBeNull();
    expect(stepReading({ ranges: [], keyVerses: [] }, { stage: 'check', ranges: [] })).toBeNull();
  });
});
