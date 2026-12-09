import { describe, it, expect } from 'vitest';
import { parseTskReferenceList, tskAnchorValues, tskBookNumber, tskEntryReferenceVerseIds, tskReferenceVerseIds } from '../tsk';

const john3 = { bookNumber: 43, chapter: 3 };
const ids = (text: string, ctx = john3) => tskReferenceVerseIds(parseTskReferenceList(text, ctx));

describe('TSK reference lists', () => {
  it('knows TSK abbreviations', () => {
    expect(tskBookNumber('Ge')).toBe(1);
    expect(tskBookNumber('Joh')).toBe(43);
    expect(tskBookNumber('1Jo')).toBe(62);
    expect(tskBookNumber('Re')).toBe(66);
    expect(tskBookNumber('Php')).toBe(50);
    expect(tskBookNumber('Mr')).toBe(41);
    expect(tskBookNumber('Xx')).toBeUndefined();
  });

  it('carries the book and chapter forward', () => {
    expect(ids('Lu 2:14; Ro 5:8; 2Co 5:19-21; Tit 3:4; 1Jo 4:9,10,19')).toEqual([
      42002014, 45005008, 47005019, 47005020, 47005021, 56003004, 62004009, 62004010, 62004019,
    ]);
    expect(ids('Re 1:2,8,11; 2:8; 21:6; 22:13')).toEqual([66001002, 66001008, 66001011, 66002008, 66021006, 66022013]);
  });

  it('reads bare numbers and C:V in the studied book', () => {
    // John 3: "2" is John 3:2, "1:14,18" is John 1:14 and 1:18
    expect(ids('2; Ge 1:1; Pr 8:22-31').slice(0, 2)).toEqual([43003002, 1001001]);
    expect(ids('1:14,18; Ge 22:12')).toEqual([43001014, 43001018, 1022012]);
    expect(ids('10:30-33; 20:28; Ps 45:6')).toEqual([43010030, 43010031, 43010032, 43010033, 43020028, 19045006]);
  });

  it('skips editorial marks and whole chapters, and reads one-chapter books', () => {
    expect(ids('Php 2:6; 1Ti 3:16; *Gr:')).toEqual([50002006, 54003016]);
    expect(ids('Ps 23')).toEqual([]);
    expect(ids('Jude 3; Joh 1:1')).toEqual([65001003, 43001001]);
  });

  it('keeps both ends of a range across chapters', () => {
    expect(ids('Ge 1:1-2:3')).toEqual([1001001, 1002003]);
  });

  it('takes the references from a commentary entry and drops its keywords', () => {
    const html = '<br />God.<br /><a href="passagestudy.jsp?action=showRef&type=scripRef&value=Lu+2%3A14%3B+Ro+5%3A8&module=">Lu 2:14; Ro 5:8</a><br />gave.<br /><a href="passagestudy.jsp?action=showRef&type=scripRef&value=1%3A14%2C18&module=">1:14,18</a>';
    expect(tskAnchorValues(html)).toEqual(['Lu 2:14; Ro 5:8', '1:14,18']);
    expect(tskEntryReferenceVerseIds(html, john3)).toEqual([42002014, 45005008, 43001014, 43001018]);
  });
});
