import { describe, it, expect } from 'vitest';
import { boundariesOf, chooseStop, verseSeconds } from './stopTimer';
import type { TimedVerse } from './stopTimer';

/** `n` chapters of John, `perChapter` verses each, `secs` seconds a verse, paragraphs every `para` verses. */
function chapters(n: number, perChapter: number, secs: number, para = 0, from = 1): TimedVerse[] {
  const out: TimedVerse[] = [];
  for (let c = from; c < from + n; c++) {
    for (let v = 1; v <= perChapter; v++) {
      out.push({ book: 43, chapter: c, verse: v, seconds: secs, paragraphStart: v === 1 || (para > 0 && (v - 1) % para === 0) });
    }
  }
  return out;
}

describe('boundariesOf', () => {
  it('chapters: one boundary per chapter end, with the time from now', () => {
    const b = boundariesOf(chapters(3, 10, 6), 'chapter');
    expect(b.map(x => [x.chapter, x.verse, x.at])).toEqual([[1, 10, 60], [2, 10, 120], [3, 10, 180]]);
    expect(b.every(x => x.chapterEnd)).toBe(true);
  });

  it('paragraphs: also before every paragraph start', () => {
    const b = boundariesOf(chapters(1, 10, 6, 4), 'paragraph');
    expect(b.map(x => x.verse)).toEqual([4, 8, 10]);
    expect(b.map(x => x.chapterEnd)).toEqual([false, false, true]);
  });
});

describe('chooseStop: the 20/80 rule', () => {
  // Chapters of 300 s (5 min).
  const v = chapters(10, 50, 6);

  it('stops at the end of the chapter the target falls in, once 20 % into it', () => {
    // Target 22 min = 1320 s: chapter 5 runs 1200-1500, 120 s in = 40 %: finish chapter 5.
    const c = chooseStop(v, 1320, 'chapter');
    expect(c.bounds[c.index]).toMatchObject({ chapter: 5, at: 1500 });
  });

  it('stops at the end of the previous chapter when the target is in the first 20 %', () => {
    // 1250 s is 50 s (17 %) into chapter 5: stop after chapter 4.
    const c = chooseStop(v, 1250, 'chapter');
    expect(c.bounds[c.index]).toMatchObject({ chapter: 4, at: 1200 });
  });

  it('exactly 20 % in finishes the chapter', () => {
    const c = chooseStop(v, 1260, 'chapter');
    expect(c.bounds[c.index]).toMatchObject({ chapter: 5 });
  });

  it('in the first unit, it never stops before anything is read', () => {
    const c = chooseStop(v, 10, 'chapter');
    expect(c.bounds[c.index]).toMatchObject({ chapter: 1 });
  });

  it('a target past the end of the reading stops at its end', () => {
    const c = chooseStop(chapters(2, 10, 6), 9999, 'chapter');
    expect(c.bounds[c.index]).toMatchObject({ chapter: 2, verse: 10 });
  });

  it('a chapter that would run far past the target is cut at a paragraph', () => {
    // One 40-minute chapter (Psalm 119-like), paragraphs every 8 verses (8 × 6 s = 48 s).
    const long = chapters(1, 400, 6, 8);
    const c = chooseStop(long, 600, 'chapter');
    const stop = c.bounds[c.index];
    expect(stop.chapterEnd).toBe(false);
    expect(Math.abs(stop.at - 600)).toBeLessThanOrEqual(48);
  });

  it('nothing ahead: no stop', () => {
    expect(chooseStop([], 100, 'chapter').index).toBe(-1);
  });
});

describe('verseSeconds', () => {
  it('scales with the text and the speed', () => {
    expect(verseSeconds('a'.repeat(100), 0.07, 1)).toBeCloseTo(7);
    expect(verseSeconds('a'.repeat(100), 0.07, 2)).toBeCloseTo(3.5);
    expect(verseSeconds('  a   b  ', 0.1, 1)).toBeCloseTo(0.3);
  });
});
