import { describe, it, expect } from 'vitest';
import { normalizeSpacedReference, getLocalizedReferenceParser } from './localizedReferenceParser';
import { ReferenceClassifier } from './ReferenceClassifier';
import { describeReferenceProblem } from './referenceProblem';

describe('spaced / dotted references', () => {
  it.each([
    ['john 3 16', 'john 3:16'],
    ['romans 8 28', 'romans 8:28'],
    ['Romans 8.28', 'Romans 8:28'],
    ['ROM 8 28', 'ROM 8:28'],
    ['1 cor 13 4-7', '1 cor 13:4-7'],
    ['john 3.16-18', 'john 3:16-18'],
  ])('normalizes %s', (input, out) => {
    expect(normalizeSpacedReference(input)).toBe(out);
    expect(getLocalizedReferenceParser().parse(out).isValid).toBe(true);
  });

  it.each(['faith 3 4', 'love one another', 'shepherd', 'john 3:16', 'john 3', 'faith 3'])('leaves %s alone', (q) => {
    expect(normalizeSpacedReference(q)).toBe(q);
  });

  it('classifies them as references', () => {
    const c = new ReferenceClassifier();
    for (const q of ['john 3 16', 'romans 8 28', 'Romans 8.28']) expect(c.looksLikeReference(q)).toBe(true);
    expect(c.looksLikeReference('love one another')).toBe(false);
  });

  it('reports a problem (so no search tab is opened) for impossible ones', () => {
    expect(describeReferenceProblem('romans 99 1')).toBeDefined();
    expect(describeReferenceProblem('john 3 99')).toBeDefined();
    expect(describeReferenceProblem('romans 8 28')).toBeUndefined();
    expect(describeReferenceProblem('faith 3 4')).toBeUndefined();
  });
});
