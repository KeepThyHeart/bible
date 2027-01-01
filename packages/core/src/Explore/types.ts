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

/**
 * The stages of a section, in order: the order of its events, a closer look part by part, connections, key verses, and the
 * Review (`check`). `understand` is found in older modules only.
 */
export const STEP_STAGES = ['outline', 'know', 'understand', 'connect', 'verses', 'check'] as const;
export type StepStage = (typeof STEP_STAGES)[number];

/** Help given in a made question: a word bank, first letters, nothing, or a whole verse from first letters. */
export type BlankHelp = 'tap' | 'more' | 'bank' | 'letters' | 'none' | 'verse';

/** How a verse is cut into slips: up to `single` words one word a slip, longer verses into phrases of about `words` words. */
export interface SlipSize { single: number; words: number }

/** Kinds made from the open Bible version (design section 2), plus `review` (the section check's review fill). */
export type FillKind = 'blanks' | 'place' | 'odd' | 'who_said' | 'verse_order' | 'review';

/** "Make this many questions of this kind." Written in the step, made by the app. */
export interface FillSpec {
  kind: FillKind;
  count: number;
  help?: BlankHelp;
  /** `key`: take the section's key verses instead of the step's ranges. */
  from?: 'key';
}

/** One step of a section (design section 3). `key` is stored in progress: never renamed. */
export interface StepDef {
  key: string;
  stage: StepStage;
  sortOrder: number;
  /** The step's verses; a step stored with none (every step but "know") covers the whole passage. */
  ranges: VerseRange[];
  /** Old modules only: made questions listed by the step. Modules of the app-made content model always give `[]`. */
  fill: FillSpec[];
  /** `whole` (know): a short section whose one part starts with the order. Older modules: `order`, `closer`, `names`, `help`, `memory`. */
  recipe?: 'whole' | 'order' | 'closer' | 'names' | 'help' | 'memory';
  /** Keys of earlier steps this one took the place of: the step counts as done when all of them were. */
  was?: string[];
}

/** One stage of a badge or star review (design section 5). `{ minutes, mix, help, needsReviews, gapDays }`. */
export interface StageDef {
  /** The order, and the key in stored progress: a number is never used again for another review. */
  stage: number;
  minutes: number;
  mix: 'sections' | 'mixed' | 'book' | 'star';
  /** `bank` and `letters` are the older words for `tap` and `more`. */
  help: 'tap' | 'more' | 'bank' | 'letters' | 'none';
  /** Section reviews each section needs before this stage opens. */
  needsReviews: number;
  /** Days after the previous stage. */
  gapDays: number;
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
  /** `no_place` ranges: never shown by the `place` question; other questions may use them. */
  noPlace?: VerseRange[];
  /** `no_order` ranges: never among the verses to put in order (near repeats, verses that look back). */
  noOrder?: VerseRange[];
  points: PointDef[];
  activities: ActivityDef[];
  after: AfterDef[];
  review?: SectionReviewRule;
  /** Round 2: the steps, in order. Absent (or empty) in a module built before steps existed. */
  steps?: StepDef[];
  /** Planned minutes for the whole section, and for each of its three section reviews. */
  minutes?: number;
  reviewMinutes?: number;
  /** Raised when the section's questions change. 1 when absent. */
  revision?: number;
  /** Passages outside the section that questions may show (`explore_range` role `connected`). */
  connected?: VerseRange[];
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
  /** Round 2: badge review stages (level 1) or the star review (level 2 and up). Absent in an old module. */
  stages?: StageDef[];
}

export interface BadgeDef {
  key: string;
  version: number;
  questions?: number;
  pass?: number;
  levels: LevelDef[];
  groups: GroupDef[];
  sections: SectionDef[];
  /** Slip size of this pack; the app's default when absent. */
  slips?: SlipSize;
}

// ---------- stored progress, validated (spec section 7) ----------

export interface FinishRow {
  /** Full UTC timestamp (ISO 8601). */
  at: string;
  version: number;
  /** Written while the testing switch was on; "Delete test progress" removes these. */
  test?: true;
}

export interface AwardRow extends FinishRow {
  sections: string[];
  score: number;
  questions: number;
  pass: number;
  /** Round 2: the passed review stages, in order. */
  stages?: Array<{ right: number; asked: number }>;
}

/** A finished step. `tested` = passed by "I know this part". First finish is kept. */
export interface StepRow extends FinishRow { how: 'played' | 'tested' }
/** Best score of a step: the score is also in the storage key, so the highest wins on every device. */
export interface BestRow { at: string; right: number; asked: number; test?: true }
/** A section review (1, 2 or 3) or a badge stage that was passed. */
export interface ReviewRow extends FinishRow { right: number; asked: number }
export interface StageRow extends ReviewRow { sections: string[] }
/** An unpassed badge-stage try: the weak sections to go over, and every section's [right, asked]. */
export interface TryRow { at: string; weak: string[]; scores: Record<string, [number, number]>; test?: true }
/** A question missed in a step, a review or a stage; only missed ones have a row. */
export interface MissRow { at: string; wrong: number; right: number; test?: true }
export type DoneList = Array<[string, 0 | 1 | 2]>;
/** The place in a half-finished step or review stage. `done` = [question id, 1 right on the first try, 0 missed, 2 right after a look at the Study sheet]. */
export interface ResumeRow {
  at: string; step: string; seed: number; revision: number; bible: string; done: DoneList; test?: true;
  /** A step's own question ids in run order, and its fixed total: a resume rebuilds the same run. Absent in older rows. */
  ids?: string[]; total?: number;
}
/** Steers variety of replays: how many runs, and the question ids of the last one. */
export interface RunRow { at: string; n: number; last: string[]; /** Last "I know this part" attempt, for one attempt a day. */ testOutAt?: string; test?: true }
/** A cleared badge starts a new round. `awards: true` removes the earned patch and stars too. */
export interface RestartRow { at: string; awards: boolean }
/** The round a badge is in, from its `restarts` rows. */
export interface RestartInfo { round: number; at: string; awards: boolean }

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
  // ---- round 2. Keys carry no round: the store reads the present round only and hands out plain badge keys. ----
  /** `badge/section/step` */
  steps: Map<string, StepRow>;
  /** `badge/section/step`: the highest score kept for the step. */
  best: Map<string, BestRow>;
  /** `badge/section/n` (n = 1, 2, 3) */
  reviews: Map<string, ReviewRow>;
  /** `badge/level/stage` */
  stages: Map<string, StageRow>;
  /** `badge/level/stage`: the last unpassed try. */
  tries: Map<string, TryRow>;
  /** `badge/section/questionId` */
  misses: Map<string, MissRow>;
  /** `badge/section` (a section's step) or `badge/level/stage` */
  resume: Map<string, ResumeRow>;
  /** `badge/section/step` */
  runs: Map<string, RunRow>;
  /** `badge`: only badges that were cleared at least once. */
  restarts: Map<string, RestartInfo>;
}

export function emptyProgress(): ExploreProgress {
  return {
    activities: new Map(), sections: new Map(), awards: new Map(), badges: new Map(),
    steps: new Map(), best: new Map(), reviews: new Map(), stages: new Map(), tries: new Map(),
    misses: new Map(), resume: new Map(), runs: new Map(), restarts: new Map(),
  };
}

export const activityKey = (badge: string, section: string, activity: string) => `${badge}/${section}/${activity}`;
export const sectionKey = (badge: string, section: string) => `${badge}/${section}`;
export const awardKey = (badge: string, level: number) => `${badge}/${level}`;
export const stepKey = (badge: string, section: string, step: string) => `${badge}/${section}/${step}`;
export const reviewKey = (badge: string, section: string, n: number) => `${badge}/${section}/${n}`;
export const stageKey = (badge: string, level: number, stage: number) => `${badge}/${level}/${stage}`;
export const missKey = (badge: string, section: string, questionId: string) => `${badge}/${section}/${questionId}`;
