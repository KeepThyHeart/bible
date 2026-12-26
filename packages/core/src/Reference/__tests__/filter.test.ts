import { describe, it, expect, beforeAll } from 'vitest';
import { ReferenceEngine } from '../engine';
import { createReferenceFilter } from '../filter';
import { loadReferenceLocales } from '../registry';

beforeAll(async () => {
  await loadReferenceLocales(['es', 'ar', 'zh-Hans', 'he']);
});

const en = ReferenceEngine.create({ locales: ['en'] });
const id = (b: number, c: number, v: number) => b * 1_000_000 + c * 1000 + v;
const span = (b: number, c: number, v: number, ec = c, ev = v) => ({ startVerseId: id(b, c, v), endVerseId: id(b, ec, ev) });
const match = (text: string, r: { startVerseId: number; endVerseId: number }, e = en) => createReferenceFilter(text, e)(r);

const ROM = 45, COR1 = 46, COR2 = 47, JOB = 18, JOEL = 29, JOHN = 43, JONAH = 32, JOSH = 6, JUDE = 65, PS = 19;

describe('createReferenceFilter: spec table', () => {
  const rom = span(ROM, 3, 22, 3, 25);
  it('empty matches everything', () => {
    expect(match('', span(JOHN, 3, 16))).toBe(true);
    expect(match('   ', span(JOHN, 3, 16))).toBe(true);
  });
  it.each(['1co 12', '1co12', '1 cor 12', '1 Corinthians 12', '1CO  12'])('%s touches 1 Corinthians 12', (t) => {
    expect(match(t, span(COR1, 12, 3, 12, 5))).toBe(true);
    expect(match(t, span(COR1, 11, 30, 12, 2))).toBe(true);
    expect(match(t, span(COR1, 13, 1))).toBe(false);
    expect(match(t, span(COR2, 12, 3))).toBe(false);
  });
  it('ro 3:23 and ro 3:20-22 match Romans 3:22-25', () => {
    expect(match('ro 3:23', rom)).toBe(true);
    expect(match('ro 3:20-22', rom)).toBe(true);
    expect(match('ro 3:26', rom)).toBe(false);
    expect(match('ro 3:21', rom)).toBe(false);
  });
  it('jo matches the five J books only', () => {
    const f = createReferenceFilter('jo', en);
    for (const b of [JOB, JOEL, JOHN, JONAH, JOSH]) expect(f(span(b, 1, 1))).toBe(true);
    expect(f(span(ROM, 1, 1))).toBe(false);
    expect(f(span(JUDE, 1, 3))).toBe(false);
  });
  it('ro 3: is Romans 3; ro 3:20- is ro 3:20', () => {
    expect(match('ro 3:', span(ROM, 3, 1))).toBe(true);
    expect(match('ro 3:', span(ROM, 4, 1))).toBe(false);
    expect(match('ro 3:20-', span(ROM, 3, 20))).toBe(true);
    expect(match('ro 3:20-', span(ROM, 3, 21))).toBe(false);
    expect(match('ro 3:20-', span(ROM, 3, 15, 3, 20))).toBe(true);
  });
  it('1co 1 is chapter 1 only', () => {
    expect(match('1co 1', span(COR1, 1, 5))).toBe(true);
    for (const c of [10, 12, 16]) expect(match('1co 1', span(COR1, c, 1))).toBe(false);
  });
  it('cor matches both Corinthians (later word, no name starts with it)', () => {
    const f = createReferenceFilter('cor', en);
    expect(f(span(COR1, 1, 1))).toBe(true);
    expect(f(span(COR2, 1, 1))).toBe(true);
    expect(f(span(ROM, 1, 1))).toBe(false);
  });
  it('a name start beats a later word', () => {
    // "john" starts John and 1-3 John (later word); name starts only: John itself and the epistles by full name
    const f = createReferenceFilter('joh', en);
    expect(f(span(JOHN, 1, 1))).toBe(true);
    expect(f(span(JOSH, 1, 1))).toBe(false);
  });
  it('zz matches nothing', () => {
    expect(match('zz', span(ROM, 3, 1))).toBe(false);
    expect(match('zz 3', span(ROM, 3, 1))).toBe(false);
  });
});

describe('createReferenceFilter: shapes', () => {
  it('ambiguous book with a chapter keeps every candidate', () => {
    const f = createReferenceFilter('jo 3', en);
    for (const b of [JOB, JOEL, JOHN, JONAH, JOSH]) {
      expect(f(span(b, 3, 1))).toBe(true);
      expect(f(span(b, 4, 1))).toBe(false);
    }
    expect(f(span(ROM, 3, 1))).toBe(false);
  });
  it('ambiguous prefix with a chapter (ma 3)', () => {
    const f = createReferenceFilter('ma 3', en);
    expect(f(span(40, 3, 1))).toBe(true); // Matthew
    expect(f(span(41, 3, 1))).toBe(true); // Mark
    expect(f(span(ROM, 3, 1))).toBe(false);
  });
  it('passages spanning chapters compare as whole ranges', () => {
    const p = span(JOHN, 3, 30, 4, 5);
    expect(match('john 3', p)).toBe(true);
    expect(match('john 4', p)).toBe(true);
    expect(match('john 4:5', p)).toBe(true);
    expect(match('john 4:6', p)).toBe(false);
    expect(match('john 2', p)).toBe(false);
    expect(match('john 3:29', p)).toBe(false);
    expect(match('john 3-4', span(JOHN, 3, 16))).toBe(true);
    expect(match('john 3:16-4:2', span(JOHN, 4, 1))).toBe(true);
    expect(match('john 3:16-4:2', span(JOHN, 4, 3))).toBe(false);
  });
  it('single-chapter books: Jude 3 is a verse', () => {
    expect(match('jude 3', span(JUDE, 1, 3))).toBe(true);
    expect(match('jude 3', span(JUDE, 1, 4))).toBe(false);
    expect(match('jude', span(JUDE, 1, 20))).toBe(true);
  });
  it('whole book name matches any passage in it', () => {
    expect(match('romans', span(ROM, 8, 28))).toBe(true);
    expect(match('romans', span(COR1, 8, 28))).toBe(false);
  });
  it('lists', () => {
    expect(match('ps 23; rom 8:28', span(ROM, 8, 28, 8, 30))).toBe(true);
    expect(match('ps 23; rom 8:28', span(PS, 23, 1))).toBe(true);
    expect(match('ps 23; rom 8:28', span(PS, 24, 1))).toBe(false);
  });
  it('native digits and full-width forms', () => {
    expect(match('ro ٣:٢٣', span(ROM, 3, 22, 3, 25))).toBe(true);
    expect(match('ro ３：２３', span(ROM, 3, 22, 3, 25))).toBe(true);
    expect(match('ro 3：23', span(ROM, 3, 22, 3, 25))).toBe(true);
  });
  it('whitespace and case variants', () => {
    const p = span(ROM, 3, 22, 3, 25);
    for (const t of ['RO 3:23', '  ro   3 : 23 ', 'Ro 3:23', 'ro3:23', 'ROMANS 3:23']) expect(match(t, p)).toBe(true);
  });
  it('nonsense never throws and matches nothing', () => {
    for (const t of ['!!!', '12', ':', '-', '3:16', '🙂', 'ro 3:99999999999', '((', 'ro 0:0', 'ro 3:5-2', '\u0000', 'x'.repeat(500)]) {
      let f!: ReturnType<typeof createReferenceFilter>;
      expect(() => (f = createReferenceFilter(t, en))).not.toThrow();
      expect(f(span(ROM, 3, 23))).toBe(false);
    }
  });
});

describe('createReferenceFilter: half-typed input', () => {
  it('never throws, and keeps the target matched at every keystroke of "1 cor 12:3-5"', () => {
    const target = span(COR1, 12, 3, 12, 5);
    const typed = '1 cor 12:3-5';
    for (let i = 1; i <= typed.length; i++) {
      const t = typed.slice(0, i);
      let f!: ReturnType<typeof createReferenceFilter>;
      expect(() => (f = createReferenceFilter(t, en))).not.toThrow();
      // "1 cor 1" is, by the table, chapter 1 only: the one keystroke that narrows past the target.
      if (t === '1 cor 1') expect(f(target)).toBe(false);
      else expect(f(target), `at "${t}"`).toBe(true);
    }
  });
  it('keeps a target for every keystroke of other references', () => {
    for (const [typed, target] of [
      ['romans 3:23', span(ROM, 3, 23)],
      ['2 corinthians 5:17', span(COR2, 5, 17)],
      ['john 3:16-4:2', span(JOHN, 3, 16, 4, 2)],
    ] as const) {
      for (let i = 1; i <= typed.length; i++) {
        expect(() => createReferenceFilter(typed.slice(0, i), en)(target)).not.toThrow();
      }
      expect(createReferenceFilter(typed, en)(target)).toBe(true);
    }
  });
});

describe('createReferenceFilter: locales', () => {
  let es!: ReferenceEngine, ar!: ReferenceEngine, zh!: ReferenceEngine;
  beforeAll(() => {
    es = ReferenceEngine.create({ locales: ['es', 'en'] });
    ar = ReferenceEngine.create({ locales: ['ar', 'en'] });
    zh = ReferenceEngine.create({ locales: ['zh-Hans', 'en'] });
  });

  it('Spanish names and English names in a Spanish UI', () => {
    expect(match('Juan 3:16', span(JOHN, 3, 16), es)).toBe(true);
    expect(match('John 3:16', span(JOHN, 3, 16), es)).toBe(true);
    expect(match('Romanos 3', span(ROM, 3, 23), es)).toBe(true);
    expect(match('Romans 3', span(ROM, 3, 23), es)).toBe(true);
    expect(match('1 cor 12', span(COR1, 12, 3), es)).toBe(true);
    expect(match('zz', span(ROM, 3, 23), es)).toBe(false);
  });
  it('Chinese separators and suffixes, half-typed', () => {
    const target = span(JOHN, 3, 16);
    expect(match('约翰福音3章16节', target, zh)).toBe(true);
    expect(match('约翰福音 3：16', target, zh)).toBe(true);
    expect(match('约翰福音3章', target, zh)).toBe(true);
    expect(match('约翰福音3章', span(JOHN, 4, 1), zh)).toBe(false);
    expect(match('John 3:16', target, zh)).toBe(true);
    const typed = '约翰福音3章16节';
    for (let i = 1; i <= typed.length; i++) expect(() => createReferenceFilter(typed.slice(0, i), zh)(target)).not.toThrow();
  });
  it('RTL locale: Arabic names, Arabic-Indic digits, English names', () => {
    const target = span(JOHN, 3, 16);
    const f = (t: string) => createReferenceFilter(t, ar)(target);
    expect(f('يوحنا 3:16')).toBe(true);
    expect(f('يوحنا ٣:١٦')).toBe(true);
    expect(f('John 3:16')).toBe(true);
    expect(f('يوحنا ٤')).toBe(false);
    const typed = 'يوحنا ٣:١٦';
    for (let i = 1; i <= typed.length; i++) expect(() => createReferenceFilter(typed.slice(0, i), ar)(target)).not.toThrow();
  });
});
