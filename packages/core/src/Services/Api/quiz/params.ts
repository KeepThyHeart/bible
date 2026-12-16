/** Query-string parsing for the web quiz routes. */
import type { QuizPassage } from '../../../Quiz/types';

export const MAX_QUIZ_RANGES = 50;

/** A valid verse id: book 1..66, chapter 1..150, verse 0..999 (999 = end of chapter). */
export function validVerseId(id: number): boolean {
  const book = Math.floor(id / 1_000_000);
  const chapter = Math.floor((id % 1_000_000) / 1000);
  const verse = id % 1000;
  return book >= 1 && book <= 66 && chapter >= 1 && chapter <= 150 && verse <= 999;
}

/** Reads every `range=START-END` query value; null when any is malformed or there are 0 or too many. */
export function parseRanges(raw: unknown, maxRanges = MAX_QUIZ_RANGES): QuizPassage[] | null {
  const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  if (values.length < 1 || values.length > maxRanges) return null;
  const passages: QuizPassage[] = [];
  for (const v of values) {
    if (typeof v !== 'string') return null;
    const m = /^(\d{1,10})-(\d{1,10})$/.exec(v);
    if (!m) return null;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (!validVerseId(a) || !validVerseId(b)) return null;
    if (Math.floor(a / 1_000_000) !== Math.floor(b / 1_000_000)) return null; // one book per range
    passages.push(a <= b ? { start: a, end: b } : { start: b, end: a });
  }
  return passages;
}

/** A repeated or comma-separated query value as a list of non-empty strings. */
export function listParam(raw: unknown): string[] {
  const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  return values
    .filter((v): v is string => typeof v === 'string')
    .flatMap(v => v.split(','))
    .map(v => v.trim())
    .filter(Boolean);
}
