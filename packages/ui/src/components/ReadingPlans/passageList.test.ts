import { ReadingPlans, getBookName } from '@bible/core/browser';
import { dayLinesToDays, formatPassage, lastPieceStart, parseDayLines, parsePassageList } from './passageList';

const { booksRange, vid } = ReadingPlans;
const read = (text: string, locale?: string) => {
  const r = parsePassageList(text, locale);
  return r.ok ? r.ranges.map((x) => formatPassage(x, (b) => getBookName(b))) : `bad: ${r.bad}`;
};

describe('parsePassageList', () => {
  it('reads a whole book by its bare name', () => {
    expect(parsePassageList('John')).toEqual({ ok: true, ranges: [booksRange(43)] });
    expect(parsePassageList('Jude')).toEqual({ ok: true, ranges: [booksRange(65)] });
  });

  it('reads a mixed list with whole books, a span of books and a Roman numeral', () => {
    expect(parsePassageList('Genesis 1-3; John; I Corinthians-Ephesians; Revelation')).toEqual({
      ok: true,
      ranges: [{ start: vid(1, 1, 1), end: vid(1, 3, 24) }, booksRange(43), booksRange(46, 49), booksRange(66)],
    });
  });

  it('forgives a typo in a book name, alone or in a span', () => {
    expect(parsePassageList('I Corinthains-Ephesians')).toEqual({ ok: true, ranges: [booksRange(46, 49)] });
    expect(parsePassageList('Revelaton')).toEqual({ ok: true, ranges: [booksRange(66)] });
  });

  it('spans may start or end inside a book, with any dash', () => {
    expect(read('1 Corinthians 5 \u2013 Ephesians 2')).toEqual(['1 Corinthians 5 \u2013 Ephesians 2']);
    expect(read('1 John-3 John')).toEqual(['1 John \u2013 3 John']);
  });

  it('keeps single passages and verse lists working', () => {
    expect(read('John 3:16-18')).toEqual(['John 3:16-18']);
    expect(read('John 3:16, 18; Ruth, Psalm 23')).toEqual(['John 3:16', 'John 3:18', 'Ruth', 'Psalms 23']);
    expect(read('John 3:16-4:2')).toEqual(['John 3:16-4:2']);
  });

  it('reads names in the active language', () => {
    expect(parsePassageList('John', 'es')).toEqual({ ok: true, ranges: [booksRange(43)] });
  });

  it('names the piece it cannot read', () => {
    for (const bad of ['zzz', 'John 99', 'John 3:99', 'Ephesians-Genesis', 'Nonsense 99']) expect(read(`Ruth; ${bad}`)).toBe(`bad: ${bad}`);
    expect(read(' ; ')).toBe('bad: ');
  });

  it('finds the piece being typed', () => {
    expect(lastPieceStart('Genesis 1-3; Jo')).toBe(13);
    expect(lastPieceStart('Jo')).toBe(0);
  });
});

describe('parseDayLines', () => {
  it('a trailing semicolon (or several) does no harm', () => {
    const lines = parseDayLines('Psalm 23;\nGenesis 1-2; Psalm 1; Matthew 1;;\n;');
    expect(lines.map((l) => l.ok)).toEqual([true, true]);
    expect(lines[0].ok && lines[0].ranges).toHaveLength(1);
    expect(lines[1].ok && lines[1].ranges).toHaveLength(3);
  });

  it('skips blank lines and numbers lines from 1 in the text', () => {
    const lines = parseDayLines('John 1\n\n  \nJohn 2\r\nJohn 3');
    expect(lines.map((l) => l.line)).toEqual([1, 4, 5]);
  });

  it('reads several passages on one line as one day', () => {
    const [l] = parseDayLines('Genesis 1-3; Matthew 1');
    expect(l.ok).toBe(true);
    expect(l.ok && l.ranges).toEqual([{ start: vid(1, 1, 1), end: vid(1, 3, 24) }, { start: vid(40, 1, 1), end: vid(40, 1, 25) }]);
  });

  it('marks a bad line with the piece that failed', () => {
    const lines = parseDayLines('John 1\nZzzzz 3');
    expect(lines[0].ok).toBe(true);
    expect(lines[1].ok).toBe(false);
    expect(!lines[1].ok && lines[1].bad).toBeTruthy();
  });
});

describe('dayLinesToDays', () => {
  it('drops bad lines and splits a span of books into one reading per book', () => {
    const days = dayLinesToDays(parseDayLines('Zzzzz\nJohn-Acts\nGenesis 1'));
    expect(days).toHaveLength(2);
    expect(days[0].readings).toHaveLength(2);
    expect(days[0].readings[0]).toEqual({ start: booksRange(43).start, end: booksRange(43).end });
  });
});
