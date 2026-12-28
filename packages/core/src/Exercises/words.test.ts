import { describe, expect, it } from 'vitest';
import { typedWordMatches, wordsMatch } from './words';

// [typed, target, answer of @bible/memory's wordsMatch]. The answers were computed once by running Memory's
// own function on these pairs (core cannot import memory without a package cycle). If Memory's rule changes,
// regenerate this list.
const MEMORY_ANSWERS: Array<[string, string, boolean]> = [
  ['LORD', 'Lord', true], ['ungodly', 'ungodly,', true], ['ungodly,', 'ungodly', true], ['LORDs', "LORD's", false],
  ['LORD\u2019s', "LORD's", true], ["sons'", 'sons', true], ["'tis", 'tis', true], ['Beer-sheba', 'Beer-sheba', true],
  ['Beersheba', 'Beer-sheba', false], ['caf\u00e9', 'cafe', false], ['cafe', 'caf\u00e9', false], ['', 'word', false],
  ['  the ', 'the', true], ['\u2014', '--', false], ['--', '--', true], ['\u2014', '', false], ['wor\u00add', 'word', true],
  ['\u201cword\u201d', 'word', true], ['word', 'wordd', false], ['thou', 'Thou', true], ['1000', '1,000', false],
  ['(shalt)', 'shalt', true], ['', '', true],
];

describe('wordsMatch (copy of Memory)', () => {
  it.each(MEMORY_ANSWERS)('%j vs %j', (typed, target, expected) => {
    expect(wordsMatch(typed, target)).toBe(expected);
  });
});

describe('typedWordMatches', () => {
  it('keeps everything Memory accepts', () => {
    for (const [a, b, ok] of MEMORY_ANSWERS) if (ok) expect(typedWordMatches(a, b)).toBe(true);
  });
  it('ignores accents', () => {
    expect(typedWordMatches('cafe', 'caf\u00e9')).toBe(true);
    expect(typedWordMatches('Caf\u00e9', 'cafe')).toBe(true);
  });
  it('allows one slip in words of five or more letters', () => {
    expect(typedWordMatches('shephard', 'shepherd')).toBe(true);
    expect(typedWordMatches('wrod!', 'Word,')).toBe(false); // four letters: no slip
    expect(typedWordMatches('wordd', 'words')).toBe(true);
    expect(typedWordMatches('wodrs', 'words')).toBe(true); // a transposition is one slip
    expect(typedWordMatches('wxxds', 'words')).toBe(false);
  });
  it('never accepts an empty answer', () => {
    expect(typedWordMatches('', 'word')).toBe(false);
  });
});
