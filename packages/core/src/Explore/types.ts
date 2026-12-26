/**
 * Explore: the in-memory domain model the rules work on (task 0288, spec sections 2, 5 and 7).
 *
 * This is the rules' OWN input type. It is deliberately not the storage shape of the module
 * schema: the repository maps `explore_*` rows onto it. Assumptions made about it:
 *
 *  - Verse ids are KJV-numbered `book * 1_000_000 + chapter * 1000 + verse`; ranges are inclusive.
 *  - An activity is identified by `(badge, section, activity_key)`; several may share a kind ('blanks', 'blanks-2').
 *  - A group minimum is given per level; a missing level means 0. Group minimums count electives only.
 *  - A section's `after` may name several sections; each entry is either advice or a lock.
 *  - A badge's `version` is whatever the repository stamps; the rules only copy it into stored rows.
 */

export type VerseId = number;

/** One run of verses, both ends inclusive. May span chapters or books. */
export interface VerseRange {
  start: VerseId;
  end: VerseId;
}

export type LevelNo = 1 | 2 | 3;
export const LEVEL_NUMBERS: readonly LevelNo[] = [1, 2, 3];

/** Activity kinds this app version can play. Others are skipped (spec section 6). */
export const KNOWN_ACTIVITY_KINDS = ['order', 'blanks', 'odd', 'who_said'] as const;
export type ActivityKind = (typeof KNOWN_ACTIVITY_KINDS)[number];

export const DEFAULT_REVIEW_QUESTIONS = 10;
export const DEFAULT_REVIEW_PASS = 8;

export function isKnownKind(kind: string): kind is ActivityKind {
  return (KNOWN_ACTIVITY_KINDS as readonly string[]).includes(kind);
}

export interface ActivityDef {
  /** Stored in progress ('order', 'blanks-2'). Never renamed. */
  key: string;
  /** May be a kind this version does not know; it is then not playable. */
  kind: string;
  sortOrder?: number;
  /** Per-kind options from the module, e.g. `{ difficulty: 'easy', count: 3 }`. */
  options?: Record<string, unknown>;
}

export interface PointDef {
  key: string;
  range: VerseRange;
  label?: string;
}

export interface AfterDef {
  /** Section key this one is best done after. */
  section: string;
  /** True: cannot be started until `section` is done. False: only "Best after ...". */
  locked: boolean;
}

/** A section's own review rule: at least `questions` drawn, and `correct` of them right. */
export interface SectionReviewRule {
  questions: number;
  correct: number;
}

export interface SectionDef {
  key: string;
  required: boolean;
  /** Group key; sections without one belong to no group. */
  group?: string;
  sortOrder: number;
  /** The `passage` ranges: what the section covers. One or more, not adjacent, possibly several books. */
  ranges: VerseRange[];
  /** Suggested reading; empty = the passages. */
  reading?: VerseRange[];
  keyVerses: VerseRange[];
  /** `no_blank` ranges: poor for blanks. */
  noBlank?: VerseRange[];
  points: PointDef[];
  activities: ActivityDef[];
  after: AfterDef[];
  review?: SectionReviewRule;
}

export interface GroupDef {
  key: string;
  sortOrder: number;
  /** Electives that must be done in this group, by level. A missing level means 0. */
  minimum: Partial<Record<LevelNo, number>>;
}

export interface LevelDef {
  level: LevelNo;
  /** How many electives must be done (any group). */
  electives: number;
  /** Per-level question count and pass mark; fall back to the badge's, then to 10 and 8. */
  questions?: number;
  pass?: number;
}

export interface BadgeDef {
  key: string;
  version: number;
  questions?: number;
  pass?: number;
  levels: LevelDef[];
  groups: GroupDef[];
  sections: SectionDef[];
}

// ---------- stored progress, validated (spec section 7) ----------

export interface FinishRow {
  /** Full UTC timestamp (ISO 8601). */
  at: string;
  version: number;
}

export interface AwardRow extends FinishRow {
  sections: string[];
  score: number;
  questions: number;
  pass: number;
}

export interface BadgeFlagRow {
  on: boolean;
  at: string;
}

export interface ExploreSettings {
  /** Bible module abbreviation; undefined = same as the Bible app. */
  bible?: string;
}

/** Everything stored, after validation. Maps are keyed as in storage. */
export interface ExploreProgress {
  /** `badge/section/activity_key` */
  activities: Map<string, FinishRow>;
  /** `badge/section` */
  sections: Map<string, FinishRow>;
  /** `badge/level` */
  awards: Map<string, AwardRow>;
  /** `badge` */
  badges: Map<string, BadgeFlagRow>;
}

export function emptyProgress(): ExploreProgress {
  return { activities: new Map(), sections: new Map(), awards: new Map(), badges: new Map() };
}

export const activityKey = (badge: string, section: string, activity: string) => `${badge}/${section}/${activity}`;
export const sectionKey = (badge: string, section: string) => `${badge}/${section}`;
export const awardKey = (badge: string, level: number) => `${badge}/${level}`;
