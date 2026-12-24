import { describe, it, expect } from 'vitest';
import { compileMatcher, fold, highlight, isEmptyQuery, parseLocalQuery, plainText } from './localKeywordSearch';

const matches = (query: string, text: string) => compileMatcher(parseLocalQuery(query))(fold(plainText(text)));

describe('offline keyword search', () => {
  it('needs every word, in any order, as whole words, ignoring case', () => {
    expect(matches('shepherd LORD', 'The LORD is my shepherd; I shall not want.')).toBe(true);
    expect(matches('shepherd sheep', 'The LORD is my shepherd; I shall not want.')).toBe(false);
    expect(matches('shepherd', 'the shepherds abiding in the field')).toBe(false);
    expect(isEmptyQuery(parseLocalQuery('and'))).toBe(true); // AND alone is no query
  });

  it('matches a quoted phrase as written', () => {
    expect(matches('"my shepherd"', 'The LORD is my shepherd')).toBe(true);
    expect(matches('"shepherd my"', 'The LORD is my shepherd')).toBe(false);
  });

  it('ignores accents and markup in the stored text', () => {
    expect(matches('jesus', '<span class="christ-words">Jésus</span> wept.')).toBe(true);
  });

  it('marks each match in an escaped snippet', () => {
    expect(highlight('The LORD is my shepherd <x>', parseLocalQuery('lord shepherd')))
      .toBe('The <mark>LORD</mark> is my <mark>shepherd</mark> &lt;x&gt;');
  });
});
