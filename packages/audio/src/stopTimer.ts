/**
 * The stop timer's arithmetic: where reading should stop so that it ends at a paragraph or chapter
 * boundary near "N minutes from now". Pure functions; `AudioStore` feeds them the text ahead and
 * applies the answer.
 *
 * The 20/80 rule: the unit (paragraph or chapter) that contains the target time T runs from s to e.
 * When T falls in its first 20 %, reading stops at s (a little early); otherwise it finishes the unit
 * and stops at e (up to 80 % of the unit late). A unit that would run more than `capSeconds` past T
 * (a very long chapter) falls back to the paragraph rule inside it.
 */

export type StopUnit = 'paragraph' | 'chapter';

/** A verse ahead, with what the estimate needs. */
export interface TimedVerse {
  book: number;
  chapter: number;
  verse: number;
  /** Estimated seconds to read it, at the current speed. */
  seconds: number;
  /** A paragraph starts at this verse. */
  paragraphStart: boolean;
}

/** A place reading can stop: after this verse, `at` seconds of reading from now. */
export interface StopBoundary {
  book: number;
  chapter: number;
  verse: number;
  at: number;
  /** The last verse of a chapter (or of the reading). */
  chapterEnd: boolean;
}

/** How far past the target a chapter may run before the paragraph rule is used inside it. */
/** The times the Timer panel lists. */
export const TIMER_MINUTES = [15, 30, 45, 60] as const;

export const TIMER_CAP_SECONDS = 10 * 60;
/** Default reading speed before any is measured: seconds per character at 1× (about 150 words a minute). */
export const DEFAULT_SECONDS_PER_CHAR = 0.07;
/** Spoken before each chapter when the intro is read ("John chapter 3"). */
export const CHAPTER_INTRO_SECONDS = 2;

/**
 * Every boundary of the verses ahead, in order. A chapter boundary is the end of a chapter (or of the
 * reading); a paragraph boundary is also every verse after which a paragraph starts.
 */
export function boundariesOf(verses: readonly TimedVerse[], unit: StopUnit): StopBoundary[] {
  const out: StopBoundary[] = [];
  let t = 0;
  for (let i = 0; i < verses.length; i++) {
    const v = verses[i];
    t += v.seconds;
    const next = verses[i + 1];
    const chapterEnd = !next || next.book !== v.book || next.chapter !== v.chapter;
    if (chapterEnd || (unit === 'paragraph' && next.paragraphStart)) {
      out.push({ book: v.book, chapter: v.chapter, verse: v.verse, at: t, chapterEnd });
    }
  }
  return out;
}

/** The 20/80 rule over one list of boundaries: the index to stop at (-1 when there are none). */
function pickByRule(bounds: readonly StopBoundary[], target: number): number {
  if (bounds.length === 0) return -1;
  const i = bounds.findIndex(b => b.at >= target);
  if (i === -1) return bounds.length - 1; // the reading ends before the target
  const start = i === 0 ? 0 : bounds[i - 1].at;
  const length = bounds[i].at - start;
  if (i > 0 && target - start < 0.2 * length) return i - 1;
  return i;
}

export interface StopChoice {
  /** The boundaries the reader can step through with ‹ / › (in the unit asked for, or paragraphs after the cap). */
  bounds: StopBoundary[];
  /** Index into `bounds` of the chosen stop (-1: nothing ahead). */
  index: number;
}

/**
 * Where to stop for `target` seconds of reading from now. With chapters, a chapter that would run more
 * than `cap` seconds past the target is cut at a paragraph instead (the paragraph boundaries are then
 * what ‹ / › step through).
 */
export function chooseStop(verses: readonly TimedVerse[], target: number, unit: StopUnit, cap = TIMER_CAP_SECONDS): StopChoice {
  const bounds = boundariesOf(verses, unit);
  const index = pickByRule(bounds, target);
  if (unit === 'chapter' && index >= 0 && bounds[index].at - target > cap) {
    const paragraphs = boundariesOf(verses, 'paragraph');
    return { bounds: paragraphs, index: pickByRule(paragraphs, target) };
  }
  return { bounds, index };
}

/** Estimated seconds for a verse's text at `rate`. */
export function verseSeconds(text: string, secondsPerChar: number, rate: number): number {
  const chars = text.replace(/\s+/g, ' ').trim().length;
  return (Math.max(chars, 1) * secondsPerChar) / Math.max(rate, 0.1);
}
