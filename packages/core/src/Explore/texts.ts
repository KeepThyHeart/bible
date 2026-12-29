/**
 * Tour text with the spec's fallbacks (section 9). A string is shown only in the UI language or its
 * base language, never another language. Without text: a section's title is its passage reference
 * with localized book names; its summary is left out; a point shows the opening words of its verse;
 * a badge's name is its localized book names.
 */
import type { ExploreBadge } from './content';
import { openingWords, sectionReference } from './generators';
import { normalizeRanges } from './ranges';
import type { SectionDef, StepDef, VerseRange } from './types';
import { fullLabel } from '../Quiz/Practice/book';

export type BookName = (book: number) => string;

/** The badge's name: its title, else its localized book names ("Genesis", "Ezra, Nehemiah"). */
export function badgeTitle(b: ExploreBadge, bookName: BookName): string {
  return b.strings.badge.title ?? b.books.map(bookName).join(', ');
}

export function badgeSummary(b: ExploreBadge): string | undefined {
  return b.strings.badge.summary;
}

export function groupTitle(b: ExploreBadge, group: string): string | undefined {
  return b.strings.groups[group]?.title;
}

/** The section's title, else its passage reference. `hasText` tells the UI whether it is a real title. */
export function sectionTitle(b: ExploreBadge, s: SectionDef, bookName: BookName): string {
  return b.strings.sections[s.key]?.title ?? sectionReference(s, bookName);
}

export function sectionSummary(b: ExploreBadge, s: SectionDef): string | undefined {
  return b.strings.sections[s.key]?.summary;
}

/** The reference line of a section (its passages). */
export function sectionRef(s: SectionDef, bookName: BookName): string {
  return sectionReference(s, bookName);
}

/** The suggested reading: the `reading` ranges, else the passages. */
export function readingRef(s: SectionDef, bookName: BookName): string {
  const r = s.reading && s.reading.length ? s.reading : s.ranges;
  return r.map((x) => fullLabel(x, bookName)).join('; ');
}

/**
 * What to read before a step, from what its questions use (round 3):
 * - `own`: a know step (or any step stored with verses) asks about its own verses;
 * - `whole`: understand and check steps (and a verses step without key verses) ask about the whole passage;
 * - `key`: a verses step works on the section's key verses;
 * - `elsewhere`: a connect step shows passages outside the section.
 * Null when the step uses no verses that can be named (a connect step without connected passages).
 */
export type StepReadingKind = 'own' | 'whole' | 'key' | 'elsewhere';
export interface StepReading { kind: StepReadingKind; ranges: VerseRange[] }

export function stepReading(section: Pick<SectionDef, 'ranges' | 'reading' | 'keyVerses' | 'connected'>, step: Pick<StepDef, 'stage' | 'ranges'>): StepReading | null {
  const whole = (): StepReading | null => {
    const r = normalizeRanges(section.reading && section.reading.length ? section.reading : section.ranges);
    return r.length ? { kind: 'whole', ranges: r } : null;
  };
  if (step.stage === 'verses') return section.keyVerses.length ? { kind: 'key', ranges: normalizeRanges(section.keyVerses) } : whole();
  if (step.stage === 'connect') {
    const c = section.connected ?? [];
    return c.length ? { kind: 'elsewhere', ranges: normalizeRanges(c) } : null;
  }
  // The loader gives a step stored without verses the section's passages: that is the whole section, not its own part.
  const own = normalizeRanges(step.ranges);
  const passage = normalizeRanges(section.ranges);
  const same = own.length === passage.length && own.every((r, i) => r.start === passage[i]!.start && r.end === passage[i]!.end);
  if (own.length && (step.stage === 'know' || !same)) return { kind: 'own', ranges: own };
  return whole();
}

/** References joined with "; ", the book name given once per run of the same book ("Genesis 1:1; 1:27; John 1:1"). */
export function rangesRef(ranges: readonly VerseRange[], bookName: BookName): string {
  let book = -1;
  return ranges.map((r) => {
    const b = Math.floor(r.start / 1_000_000);
    const same = b === book;
    book = b;
    return same ? fullLabel(r, () => '').trim() : fullLabel(r, bookName);
  }).join('; ');
}

/** A point's label, else the opening words of its verse (given when known), else its reference. */
export function pointLabel(b: ExploreBadge, s: SectionDef, pointKey: string, bookName: BookName, verseText?: string): string {
  const label = b.strings.points[`${s.key}/${pointKey}`]?.title;
  if (label) return label;
  if (verseText) return openingWords(verseText);
  const p = s.points.find((x) => x.key === pointKey);
  return p ? fullLabel(p.range, bookName) : pointKey;
}

export function levelTitle(b: ExploreBadge, level: number): string | undefined {
  return b.strings.levels[String(level)]?.title;
}
