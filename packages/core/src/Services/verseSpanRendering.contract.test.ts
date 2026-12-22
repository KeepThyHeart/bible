/**
 * Every span type a module can carry is either shown by the HTML formatter or listed here as
 * deliberately not shown. KJV italics were lost because `supplied` spans were stored, parsed and
 * typed, and then silently dropped by the formatter: nothing compared the two lists.
 */
import { describe, it, expect } from 'vitest';
import { BibleVerse } from '../Data/Models/Bible/BibleVerse';
import { VERSE_SPAN_TYPES, parseVerseFormatting, type VerseSpanType } from '../Data/Text/VerseFormatting';
import { formatVerseText } from './VerseFormatter';
import { formatVerseFields, parseStoredVerseFormatting } from './VerseTextFormatter';

const RENDERED: Partial<Record<VerseSpanType, string>> = {
  words_of_christ: 'christ-words',
  supplied: 'supplied',
  divine_name: 'divine-name',
};
/** Known to the format, no HTML treatment yet. Moving one out of here means rendering it. */
const NOT_RENDERED: readonly VerseSpanType[] = ['emphasis', 'quotation', 'transliteration', 'musical_direction'];

const TEXT = 'one Two three';
const stored = (type: string) => `{"v":1,"spans":[{"type":"${type}","start":1,"end":1}]}`;
/** The server and desktop path. */
const viaModel = (raw: string) => formatVerseText(new BibleVerse({ verseId: 1001001, text: TEXT, formatting: parseVerseFormatting(raw) })).textHtml;
/** The web app's offline path. */
const viaStored = (raw: string) => formatVerseFields(TEXT, parseStoredVerseFormatting(raw)).textHtml;

describe('verse span rendering contract', () => {
  it('accounts for every span type', () => {
    expect([...Object.keys(RENDERED), ...NOT_RENDERED].sort()).toEqual([...VERSE_SPAN_TYPES].sort());
  });

  it.each(Object.entries(RENDERED))('%s reaches the HTML as .%s, online and offline', (type, className) => {
    const expected = `one <span class="${className}">Two</span> three`;
    expect(viaModel(stored(type))).toBe(expected);
    expect(viaStored(stored(type))).toBe(expected);
  });

  it.each(NOT_RENDERED)('%s leaves the text plain', (type) => {
    expect(viaModel(stored(type))).toBe(TEXT);
    expect(viaStored(stored(type))).toBe(TEXT);
  });
});
