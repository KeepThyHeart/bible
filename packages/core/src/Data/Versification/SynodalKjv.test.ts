import { describe, expect, it } from 'vitest';
import {
  SYNODAL_KJV_TABLE,
  VersificationMapper,
  displayVersificationOf,
  getSynodalMapper,
  validateVersificationTable,
} from './SynodalKjv';

const id = (b: number, c: number, v: number) => b * 1_000_000 + c * 1_000 + v;
const PS = 19;

describe('synodal-kjv.json', () => {
  it('records its SWORD source', () => {
    expect(SYNODAL_KJV_TABLE.source.library).toMatch(/SWORD \d+\.\d+\.\d+/);
    expect(SYNODAL_KJV_TABLE.source.file).toContain('canon_synodal.h');
  });

  it('is internally consistent (each KJV verse reached at most once, every Synodal verse in the canon)', () => {
    expect(validateVersificationTable(SYNODAL_KJV_TABLE)).toEqual([]);
  });

  it('covers the 66 books only', () => {
    const books = Object.keys(SYNODAL_KJV_TABLE.synodalVerseCounts).map(Number);
    expect(books).toHaveLength(66);
    expect(Math.min(...books)).toBe(1);
    expect(Math.max(...books)).toBe(66);
  });
});

describe('VersificationMapper (Synodal)', () => {
  const m = getSynodalMapper();

  it('maps the known anchors', () => {
    expect(m.synodalToKjv(id(PS, 22, 1))).toEqual([id(PS, 23, 0), id(PS, 23, 1)]);
    expect(m.synodalToKjv(id(PS, 50, 3))).toEqual([id(PS, 51, 1)]);
    expect(m.synodalToKjv(id(29, 2, 28))).toEqual([id(29, 2, 28)]); // Joel 2:28
  });

  it('handles the Psalm 9/10 merge', () => {
    expect(m.synodalToKjv(id(PS, 9, 22))).toEqual([id(PS, 10, 1)]);
    expect(m.kjvToSynodal(id(PS, 10, 18))).toEqual([id(PS, 9, 39)]);
  });

  it('handles the Psalm 114/115 and 116 splits and Psalm 147', () => {
    expect(m.kjvToSynodal(id(PS, 115, 1))).toEqual([id(PS, 113, 9)]);
    expect(m.kjvToSynodal(id(PS, 116, 10))).toEqual([id(PS, 115, 1)]);
    expect(m.kjvToSynodal(id(PS, 147, 12))).toEqual([id(PS, 147, 1)]);
  });

  it('places Romans 16:25-27 after 14:23', () => {
    expect(m.synodalToKjv(id(45, 14, 24))).toEqual([id(45, 16, 25)]);
    expect(m.kjvToSynodal(id(45, 16, 27))).toEqual([id(45, 14, 26)]);
    expect(m.kjvToSynodal(id(45, 14, 23))).toEqual([id(45, 14, 23)]);
  });

  it('maps Synodal 1 Sam 20:43 to KJV 20:42 (correction over SWORD)', () => {
    expect(m.synodalToKjv(id(9, 20, 43))).toEqual([id(9, 20, 42)]);
    expect(m.kjvToSynodal(id(9, 20, 42))).toEqual([id(9, 20, 42), id(9, 20, 43)]);
    expect(SYNODAL_KJV_TABLE.synodalOnly).not.toContain(id(9, 20, 43));
    expect(SYNODAL_KJV_TABLE.corrections?.flatMap((c) => c.verses.map(([s]) => s))).toContain(id(9, 20, 43));
  });

  it('places the Proverbs 13 and 18 additions where CrossWire RusSynodal has them (corrections over SWORD)', () => {
    expect(m.synodalToKjv(id(20, 13, 15))).toEqual([id(20, 13, 14)]);
    expect(m.synodalToKjv(id(20, 13, 26))).toEqual([id(20, 13, 25)]);
    expect(m.synodalToKjv(id(20, 13, 14))).toEqual([]);
    expect(SYNODAL_KJV_TABLE.synodalOnly).toContain(id(20, 13, 14));
    expect(SYNODAL_KJV_TABLE.synodalOnly).not.toContain(id(20, 13, 26));
    expect(m.synodalToKjv(id(20, 18, 9))).toEqual([id(20, 18, 8)]);
    expect(m.synodalToKjv(id(20, 18, 25))).toEqual([id(20, 18, 24)]);
    expect(m.synodalToKjv(id(20, 18, 8))).toEqual([]);
    expect(SYNODAL_KJV_TABLE.synodalOnly).toContain(id(20, 18, 8));
    expect(m.kjvToSynodal(id(20, 13, 25))).toEqual([id(20, 13, 26)]);
    expect(m.kjvToSynodal(id(20, 18, 8))).toEqual([id(20, 18, 9)]);
  });

  it('keeps N:M splits and merges as groups', () => {
    // 3 John 1:14-15 (Synodal) are KJV 1:14.
    expect(m.kjvToSynodal(id(64, 1, 14))).toEqual([id(64, 1, 14), id(64, 1, 15)]);
    // 2 Cor 13:12 (Synodal) spans KJV 13:12-13.
    expect(m.synodalToKjv(id(47, 13, 12))).toEqual([id(47, 13, 12), id(47, 13, 13)]);
  });

  it('treats a title-only Synodal verse as a title', () => {
    expect(m.kjvToSynodal(id(PS, 51, 1))).toEqual([id(PS, 50, 3)]);
    expect(m.synodalToKjv(id(PS, 50, 1))).toEqual([id(PS, 51, 0)]);
    expect(m.kjvToSynodalVerses(id(22, 1, 1))).toEqual([]); // Song 1:1 is the Synodal heading
  });

  it('returns [] for deuterocanonical and Synodal-only verses', () => {
    expect(m.synodalToKjv(id(27, 3, 30))).toEqual([]); // Song of the Three
    expect(m.synodalToKjv(id(27, 13, 1))).toEqual([]); // Susanna
    expect(m.synodalToKjv(id(PS, 151, 1))).toEqual([]);
  });

  it('identity elsewhere, with Synodal chapter and verse counts', () => {
    expect(m.synodalToKjv(id(43, 3, 16))).toEqual([id(43, 3, 16)]);
    expect(m.kjvToSynodal(id(1, 1, 1))).toEqual([id(1, 1, 1)]);
    expect(m.chapterCount(PS)).toBe(151);
    expect(m.verseCount(PS, 21)).toBe(32); // KJV Ps 22
    expect(m.verseCount(PS, 22)).toBe(6); // KJV Ps 23
  });
});

describe('validateVersificationTable', () => {
  it('reports a KJV verse reached twice', () => {
    const broken = {
      ...SYNODAL_KJV_TABLE,
      groups: [...SYNODAL_KJV_TABLE.groups, { synodal: [id(1, 1, 1)], kjv: [id(PS, 23, 1)] }],
    };
    expect(validateVersificationTable(broken).some((e) => e.includes(String(id(PS, 23, 1))))).toBe(true);
  });

  it('reports a Synodal verse outside the canon', () => {
    const broken = { ...SYNODAL_KJV_TABLE, groups: [{ synodal: [id(1, 1, 99)], kjv: [id(1, 1, 1)] }] };
    expect(validateVersificationTable(broken).some((e) => e.includes('not in the Synodal canon'))).toBe(true);
  });

  it('a mapper over a custom table works', () => {
    const mapper = new VersificationMapper({ ...SYNODAL_KJV_TABLE, groups: [] });
    expect(mapper.synodalToKjv(id(PS, 22, 1))).toEqual([id(PS, 22, 1)]);
  });
});

describe('displayVersificationOf', () => {
  it('reads object and JSON metadata', () => {
    expect(displayVersificationOf({ display_versification: 'synodal' })).toBe('synodal');
    expect(displayVersificationOf('{"display_versification":"synodal"}')).toBe('synodal');
    expect(displayVersificationOf(null)).toBe('kjv');
    expect(displayVersificationOf('not json')).toBe('kjv');
    expect(displayVersificationOf({ display_versification: 'lxx' })).toBe('kjv');
  });
});
