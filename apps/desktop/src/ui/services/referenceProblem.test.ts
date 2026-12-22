import { describe, it, expect, afterEach } from 'vitest';
import { setReferenceNumberingForTests } from './referenceNumbering';
import { describeReferenceProblem } from './referenceProblem';

describe('describeReferenceProblem (B-039/B-040)', () => {
  it.each(['Ps 151', 'Rev 23', 'John 3:999', 'Gen 0:1', '1 Jn'])('flags %s', (q) => {
    expect(describeReferenceProblem(q)).toBeDefined();
  });
  it.each(['Ps 150', 'Rev 22:21', 'John 3:16', 'John', 'love one another', 'John 3:16-18'])('lets %s through', (q) => {
    expect(describeReferenceProblem(q)).toBeUndefined();
  });
  it('names the limit', () => {
    expect(describeReferenceProblem('Ps 151')?.params).toMatchObject({ count: 150 });
    expect(describeReferenceProblem('John 3:999')?.params).toMatchObject({ count: 36 });
  });
});

describe('display numbering', () => {
  afterEach(() => setReferenceNumberingForTests(null));

  it('KJV: Ps 22:31 is fine, Ps 151 is not', () => {
    setReferenceNumberingForTests('kjv');
    expect(describeReferenceProblem('Ps 22:31')).toBeUndefined();
    expect(describeReferenceProblem('Ps 151')).toBeDefined();
  });
  it('Synodal: Ps 22 has 6 verses, Ps 22:31 is a problem', () => {
    setReferenceNumberingForTests('synodal');
    expect(describeReferenceProblem('Ps 22:6')).toBeUndefined();
    expect(describeReferenceProblem('Ps 22:31')?.params).toMatchObject({ count: 6 });
  });
  it('Synodal: Psalms has 150 chapters, 151 is a problem', () => {
    setReferenceNumberingForTests('synodal');
    expect(describeReferenceProblem('Ps 150')).toBeUndefined();
    expect(describeReferenceProblem('Ps 151')?.params).toMatchObject({ count: 150 });
  });
  it('Synodal: Rom 14:24 exists, Rom 16:25 does not', () => {
    setReferenceNumberingForTests('synodal');
    expect(describeReferenceProblem('Rom 14:24')).toBeUndefined();
    expect(describeReferenceProblem('Rom 14:27')).toBeDefined();
  });
});
