import { describe, it, expect } from 'vitest';
import { parseStrongsHeadline, stripStrongsHeadline } from './strongsHeadline';

const RAW = "25 ἀγαπάω ajgapavw agapao {ag-ap-ah'-o} \n perhaps from agan (much); to love:--(be-)love(-ed).";
describe('strongsHeadline (B-018)', () => {
  it('prefers the readable transliteration and the pronunciation', () => {
    expect(parseStrongsHeadline(RAW)).toEqual({ word: 'ἀγαπάω', transliteration: 'agapao', pronunciation: "ag-ap-ah'-o" });
  });
  it('strips the raw opening line from the body', () => {
    expect(stripStrongsHeadline(RAW).startsWith('perhaps from agan')).toBe(true);
  });
  it('parses and strips the rebuilt layout (no encoded token, line break after the word)', () => {
    const NEW = "25 ἀγαπάω\nagapao {ag-ap-ah'-o} perhaps from agan (much); to love:--(be-)love(-ed).";
    expect(parseStrongsHeadline(NEW)).toEqual({ word: 'ἀγαπάω', transliteration: 'agapao', pronunciation: "ag-ap-ah'-o" });
    expect(stripStrongsHeadline(NEW).startsWith('perhaps from agan')).toBe(true);
  });
});
