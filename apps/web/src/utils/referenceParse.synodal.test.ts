/**
 * Typed references are read in the app-wide numbering (task 0244 round 2): Synodal in a Russian UI.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setReferenceNumberingForTests } from './referenceNumbering';
import { parseReference, setActiveTabSource } from './referenceParse';

describe('parseReference numbering', () => {
  afterEach(() => {
    setReferenceNumberingForTests(null);
    setActiveTabSource(null);
  });

  it('synodal: typed numbers are Synodal and come back as KJV', () => {
    setReferenceNumberingForTests('synodal');
    expect(parseReference('Ps 22')).toMatchObject({ book: 19, chapter: 23 });
    expect(parseReference('Ps 22:1')).toMatchObject({ book: 19, chapter: 23, verse: 1 });
    expect(parseReference('Rom 14:24')).toMatchObject({ book: 45, chapter: 16, verse: 25 });
  });

  it('synodal: a whole chapter starting mid KJV chapter opens at that verse', () => {
    setReferenceNumberingForTests('synodal');
    expect(parseReference('Ps 115')).toMatchObject({ book: 19, chapter: 116, verse: 10 });
    expect(parseReference('Ps 147')).toMatchObject({ book: 19, chapter: 147, verse: 12 });
    expect(parseReference('Ps 22')?.verse).toBeUndefined();
  });

  it('synodal: a verse with no KJV counterpart is not navigable', () => {
    setReferenceNumberingForTests('synodal');
    expect(parseReference('Ps 151')).toBeNull();
  });

  it('synodal: a bookless number is read against the displayed heading chapter', () => {
    setReferenceNumberingForTests('synodal');
    setActiveTabSource(() => ({ book: 19, chapter: 23 }));
    expect(parseReference('1')).toMatchObject({ book: 19, chapter: 23, verse: 1 });
    expect(parseReference('22:1')).toMatchObject({ book: 19, chapter: 23, verse: 1 });
  });

  it('kjv: unchanged', () => {
    setReferenceNumberingForTests('kjv');
    expect(parseReference('Ps 23')).toMatchObject({ book: 19, chapter: 23 });
    expect(parseReference('Ps 23:1')).toMatchObject({ book: 19, chapter: 23, verse: 1 });
    setActiveTabSource(() => ({ book: 19, chapter: 23 }));
    expect(parseReference('4')).toMatchObject({ book: 19, chapter: 23, verse: 4 });
  });
});
