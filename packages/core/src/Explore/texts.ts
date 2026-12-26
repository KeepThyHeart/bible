/**
 * Tour text with the spec's fallbacks (section 9). A string is shown only in the UI language or its
 * base language, never another language. Without text: a section's title is its passage reference
 * with localized book names; its summary is left out; a point shows the opening words of its verse;
 * a badge's name is its localized book names.
 */
import type { ExploreBadge } from './content';
import { openingWords, sectionReference } from './generators';
import type { SectionDef } from './types';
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
