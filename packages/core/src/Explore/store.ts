/**
 * Explore progress in `user_data_item` (owner `app:explore`), spec section 7 and design section 8.
 *
 * | collection | key | value | conflicts |
 * |---|---|---|---|
 * | `activities` | `B/section/activity_key` | `{ at, version }` | first finish kept |
 * | `sections` | `B/section` | `{ at, version }` | first finish kept |
 * | `awards` | `B/level` | `{ at, version, sections, score, questions, pass, stages? }` | first kept |
 * | `steps` | `B/section/step` | `{ at, version, how }` | first finish kept |
 * | `best` | `B/section/step/<score>` | `{ at, right, asked }` | score in the key: highest wins |
 * | `reviews` | `B/section/n` | `{ at, version, right, asked }` | union |
 * | `stages` | `B/level/stage` | `{ at, version, right, asked, sections }` | union |
 * | `tries` | `B/level/stage` | `{ at, weak, scores }` | last write |
 * | `misses` | `B/section/questionId` | `{ at, wrong, right }` | last write |
 * | `resume` | `B/section/step` (older rows `B/section`) or `B/level/stage` | `{ at, step, seed, revision, bible, done, ids?, total? }` | last write |
 * | `runs` | `B/section/step` | `{ at, n, last }` | last write |
 * | `restarts` | `badge/round` | `{ at, awards }` | highest round wins |
 * | `badges` | `badge` | `{ on, at }` | last write |
 * | `settings` | `current` | `{ bible }` | |
 *
 * `B` is the badge with its round: `kth.genesis` (round 0) or `kth.genesis~n`. See `rounds.ts`.
 * `load()` applies the reading rule and hands out plain badge keys, so the rules need no change.
 * Every write goes out at once and re-reads just before, so a row another device synced in is respected.
 * Malformed rows are ignored. Every row may carry `test: true` (testing switch); "Delete test progress"
 * removes those. "Working on" is not stored; see `workingOn.ts`.
 */
import { UserDataItem, appOwner } from '../Data/Models/User/UserDataItem';
import type { IUserDataRepository } from '../Data/Repositories/IUserDataRepository';
import {
  RoundTable, awardCounts, parseRestartKey, presentRound, resolveRounds, restartInfoOf, restartKey, roundBadge, rowCounts, splitRoundBadge,
} from './rounds';
import type { RoundedProgress } from './rounds';
import { ms } from './rules';
import { activityKey, emptyProgress, isKnownKind, sectionKey, stageKey, stepKey } from './types';
import type { DoneList,
  AwardRow, BadgeFlagRow, BestRow, ExploreSettings, FinishRow, LevelNo, MissRow, ResumeRow, RunRow, SectionDef,
  StageRow, StepRow, ReviewRow, TryRow,
} from './types';

export const EXPLORE_OWNER = appOwner('explore');
export const COLLECTION_ACTIVITIES = 'activities';
export const COLLECTION_SECTIONS = 'sections';
export const COLLECTION_AWARDS = 'awards';
export const COLLECTION_BADGES = 'badges';
export const COLLECTION_SETTINGS = 'settings';
export const COLLECTION_STEPS = 'steps';
export const COLLECTION_BEST = 'best';
export const COLLECTION_REVIEWS = 'reviews';
export const COLLECTION_STAGES = 'stages';
export const COLLECTION_TRIES = 'tries';
export const COLLECTION_MISSES = 'misses';
export const COLLECTION_RESUME = 'resume';
export const COLLECTION_RUNS = 'runs';
export const COLLECTION_RESTARTS = 'restarts';
const SETTINGS_KEY = 'current';

/** Collections whose keys start with the badge part `B` (and so have rounds). */
export const ROUND_COLLECTIONS = [
  COLLECTION_ACTIVITIES, COLLECTION_SECTIONS, COLLECTION_AWARDS, COLLECTION_STEPS, COLLECTION_BEST, COLLECTION_REVIEWS,
  COLLECTION_STAGES, COLLECTION_TRIES, COLLECTION_MISSES, COLLECTION_RESUME, COLLECTION_RUNS,
] as const;
const ALL_COLLECTIONS = [...ROUND_COLLECTIONS, COLLECTION_RESTARTS, COLLECTION_BADGES] as const;

export interface ExploreRow { collection: string; key: string; value: unknown }

/** The user-data store narrowed to the Explore owner. Async so it can cross IPC. */
export interface ExploreRecordPort {
  list(collection: string): Promise<Array<{ key: string; value: unknown }>>;
  put(rows: ExploreRow[]): Promise<void>;
  /** Delete rows (really, not a tombstone value). Rows that are not there are fine. */
  remove(rows: Array<{ collection: string; key: string }>): Promise<void>;
}

export type RawRows = Array<{ key: string; value: unknown }>;
export type RawProgress = Partial<Record<(typeof ALL_COLLECTIONS)[number], RawRows>>;

// ---------- parsing ----------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const validAt = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && !Number.isNaN(Date.parse(v));
const nonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
/** An id piece: non-empty, no '/'. */
const piece = (s: string) => s.length > 0;
const testFlag = (v: Record<string, unknown>): { test?: true } => (v.test === true ? { test: true } : {});

export function parseFinishRow(v: unknown): FinishRow | null {
  if (!isObj(v) || !validAt(v.at)) return null;
  return { at: v.at, version: typeof v.version === 'number' && Number.isFinite(v.version) ? v.version : 0, ...testFlag(v) };
}

export function parseAwardRow(v: unknown): AwardRow | null {
  const f = parseFinishRow(v);
  if (!f || !isObj(v)) return null;
  const { sections, score, questions, pass } = v;
  if (!Array.isArray(sections) || !sections.every((s) => typeof s === 'string')) return null;
  if (!nonNegInt(score) || !nonNegInt(questions) || !nonNegInt(pass) || questions < 1 || score > questions) return null;
  const out: AwardRow = { ...f, sections: sections as string[], score, questions, pass };
  if (Array.isArray(v.stages)) {
    const st = v.stages.filter((x): x is { right: number; asked: number } => isObj(x) && nonNegInt(x.right) && nonNegInt(x.asked)).map((x) => ({ right: x.right, asked: x.asked }));
    if (st.length === v.stages.length) out.stages = st;
  }
  return out;
}

export function parseBadgeFlag(v: unknown): BadgeFlagRow | null {
  if (!isObj(v) || typeof v.on !== 'boolean' || !validAt(v.at)) return null;
  return { on: v.on, at: v.at };
}

export function parseSettings(v: unknown): ExploreSettings {
  return isObj(v) && typeof v.bible === 'string' && v.bible ? { bible: v.bible } : {};
}

export function parseStepRow(v: unknown): StepRow | null {
  const f = parseFinishRow(v);
  if (!f || !isObj(v) || (v.how !== 'played' && v.how !== 'tested')) return null;
  return { ...f, how: v.how };
}
export function parseBestRow(v: unknown): BestRow | null {
  if (!isObj(v) || !validAt(v.at) || !nonNegInt(v.right) || !nonNegInt(v.asked) || v.asked < 1 || v.right > v.asked) return null;
  return { at: v.at, right: v.right, asked: v.asked, ...testFlag(v) };
}
export function parseReviewRow(v: unknown): ReviewRow | null {
  const f = parseFinishRow(v);
  if (!f || !isObj(v) || !nonNegInt(v.right) || !nonNegInt(v.asked) || v.asked < 1 || v.right > v.asked) return null;
  return { ...f, right: v.right, asked: v.asked };
}
export function parseStageRow(v: unknown): StageRow | null {
  const r = parseReviewRow(v);
  if (!r || !isObj(v) || !strings(v.sections)) return null;
  return { ...r, sections: v.sections };
}
export function parseTryRow(v: unknown): TryRow | null {
  if (!isObj(v) || !validAt(v.at) || !strings(v.weak) || !isObj(v.scores)) return null;
  const scores: Record<string, [number, number]> = {};
  for (const [k, s] of Object.entries(v.scores)) {
    if (!Array.isArray(s) || s.length !== 2 || !nonNegInt(s[0]) || !nonNegInt(s[1])) return null;
    scores[k] = [s[0], s[1]];
  }
  return { at: v.at, weak: v.weak, scores, ...testFlag(v) };
}
export function parseMissRow(v: unknown): MissRow | null {
  if (!isObj(v) || !validAt(v.at) || !nonNegInt(v.wrong) || !nonNegInt(v.right)) return null;
  return { at: v.at, wrong: v.wrong, right: v.right, ...testFlag(v) };
}
export function parseResumeRow(v: unknown): ResumeRow | null {
  if (!isObj(v) || !validAt(v.at) || typeof v.step !== 'string' || typeof v.seed !== 'number' || !Number.isFinite(v.seed)
    || typeof v.revision !== 'number' || typeof v.bible !== 'string' || !Array.isArray(v.done)) return null;
  const done: DoneList = [];
  for (const d of v.done) {
    if (!Array.isArray(d) || d.length !== 2 || typeof d[0] !== 'string' || (d[1] !== 0 && d[1] !== 1 && d[1] !== 2)) return null;
    done.push([d[0], d[1]]);
  }
  return {
    at: v.at, step: v.step, seed: v.seed as number, revision: v.revision, bible: v.bible, done, ...testFlag(v),
    ...(strings(v.ids) ? { ids: v.ids } : {}),
    ...(nonNegInt(v.total) ? { total: v.total } : {}),
  };
}
export function parseRunRow(v: unknown): RunRow | null {
  if (!isObj(v) || !validAt(v.at) || !nonNegInt(v.n) || !strings(v.last)) return null;
  return { at: v.at, n: v.n, last: v.last, ...(validAt(v.testOutAt) ? { testOutAt: v.testOutAt } : {}), ...testFlag(v) };
}
export function parseRestartRow(v: unknown): { at: string; awards: boolean } | null {
  if (!isObj(v) || !validAt(v.at)) return null;
  return { at: v.at, awards: v.awards === true };
}

/** `a/b/c` pieces, or null unless exactly `n` non-empty pieces. */
function pieces(key: string, n: number): string[] | null {
  const p = key.split('/');
  return p.length === n && p.every(piece) ? p : null;
}

function isLevelKey(s: string): boolean {
  return /^[1-3]$/.test(s);
}
const isNum = (s: string) => /^\d+$/.test(s);

type MergeMode = 'first' | 'last';
interface Dated { at: string }

/** Is `b` preferred over the kept `a`? `first`: the older wins; `last`: the newer. Ties break on the text, so the order of rows never matters. */
function prefer(a: Dated, b: Dated, mode: MergeMode): boolean {
  const d = Date.parse(b.at) - Date.parse(a.at);
  if (d !== 0) return mode === 'first' ? d < 0 : d > 0;
  return JSON.stringify(b) < JSON.stringify(a);
}
function merge<V extends Dated>(m: Map<string, V>, key: string, row: V, mode: MergeMode) {
  const cur = m.get(key);
  if (!cur || prefer(cur, row, mode)) m.set(key, row);
}

/** What a collection's key and value must look like. `plain` is the key without its round, or null when malformed. */
interface Shape { n: number | number[]; ok?: (p: string[]) => boolean }
const SHAPES: Record<(typeof ROUND_COLLECTIONS)[number], Shape> = {
  [COLLECTION_ACTIVITIES]: { n: 3 },
  [COLLECTION_SECTIONS]: { n: 2 },
  [COLLECTION_AWARDS]: { n: 2, ok: (p) => isLevelKey(p[1]!) },
  [COLLECTION_STEPS]: { n: 3 },
  [COLLECTION_BEST]: { n: 4, ok: (p) => isNum(p[3]!) && Number(p[3]) <= 100 },
  [COLLECTION_REVIEWS]: { n: 3, ok: (p) => /^[1-3]$/.test(p[2]!) },
  [COLLECTION_STAGES]: { n: 3, ok: (p) => isNum(p[1]!) && isNum(p[2]!) },
  [COLLECTION_TRIES]: { n: 3, ok: (p) => isNum(p[1]!) && isNum(p[2]!) },
  [COLLECTION_MISSES]: { n: 3 },
  [COLLECTION_RESUME]: { n: [2, 3] },
  [COLLECTION_RUNS]: { n: 3 },
};

/** Key split into its badge, round and the plain key (`badge/rest`), or null when malformed. */
export function splitKey(collection: (typeof ROUND_COLLECTIONS)[number], key: string): { badge: string; round: number; plain: string; parts: string[] } | null {
  const shape = SHAPES[collection];
  const p = key.split('/');
  const counts = Array.isArray(shape.n) ? shape.n : [shape.n];
  if (!counts.includes(p.length) || !p.every(piece)) return null;
  const b = splitRoundBadge(p[0]!);
  if (!b) return null;
  const plain = [b.badge, ...p.slice(1)];
  if (shape.ok && !shape.ok(plain)) return null;
  return { badge: b.badge, round: b.round, plain: plain.join('/'), parts: plain };
}

const RAW_PARSERS: Record<(typeof ROUND_COLLECTIONS)[number], (v: unknown) => Dated | null> = {
  [COLLECTION_ACTIVITIES]: parseFinishRow, [COLLECTION_SECTIONS]: parseFinishRow, [COLLECTION_AWARDS]: parseAwardRow,
  [COLLECTION_STEPS]: parseStepRow, [COLLECTION_BEST]: parseBestRow, [COLLECTION_REVIEWS]: parseReviewRow,
  [COLLECTION_STAGES]: parseStageRow, [COLLECTION_TRIES]: parseTryRow, [COLLECTION_MISSES]: parseMissRow,
  [COLLECTION_RESUME]: parseResumeRow, [COLLECTION_RUNS]: parseRunRow,
};

/** The rounds of every badge, from raw `restarts` rows. */
export function roundsOf(raw: RawProgress): { table: RoundTable; rows: Array<{ badge: string; round: number; at: string; awards: boolean }> } {
  const rows: Array<{ badge: string; round: number; at: string; awards: boolean }> = [];
  for (const r of raw.restarts ?? []) {
    const k = parseRestartKey(r.key);
    const v = k && parseRestartRow(r.value);
    if (k && v) rows.push({ ...k, ...v });
  }
  return { table: resolveRounds(rows), rows };
}

/**
 * Validate raw rows of every collection, apply the reading rule of design section 6 and merge rounds
 * into plain badge keys. Accepts only some collections (old tests pass four). Pure.
 */
export function parseProgress(raw: RawProgress): RoundedProgress {
  const out: RoundedProgress = emptyProgress();
  const { table, rows: restartRows } = roundsOf(raw);
  for (const [badge, info] of table) {
    out.restarts.set(badge, restartInfoOf(info, restartRows.filter((r) => r.badge === badge)));
  }
  const presentAwards = new Set<string>();
  const maps: Record<(typeof ROUND_COLLECTIONS)[number], { map: Map<string, never>; mode: MergeMode }> = {
    [COLLECTION_ACTIVITIES]: { map: out.activities as never, mode: 'first' },
    [COLLECTION_SECTIONS]: { map: out.sections as never, mode: 'first' },
    [COLLECTION_AWARDS]: { map: out.awards as never, mode: 'first' },
    [COLLECTION_STEPS]: { map: out.steps as never, mode: 'first' },
    [COLLECTION_BEST]: { map: out.best as never, mode: 'last' },
    [COLLECTION_REVIEWS]: { map: out.reviews as never, mode: 'first' },
    [COLLECTION_STAGES]: { map: out.stages as never, mode: 'first' },
    [COLLECTION_TRIES]: { map: out.tries as never, mode: 'last' },
    [COLLECTION_MISSES]: { map: out.misses as never, mode: 'last' },
    [COLLECTION_RESUME]: { map: out.resume as never, mode: 'last' },
    [COLLECTION_RUNS]: { map: out.runs as never, mode: 'last' },
  };
  const bestScore = new Map<string, number>();
  for (const c of ROUND_COLLECTIONS) {
    for (const r of raw[c] ?? []) {
      const sk = splitKey(c, r.key);
      const row = sk && RAW_PARSERS[c](r.value);
      if (!sk || !row) continue;
      const counts = c === COLLECTION_AWARDS ? awardCounts(table, sk.badge, sk.round) : rowCounts(table, sk.badge, sk.round, Date.parse(row.at));
      if (!counts) continue;
      const { map, mode } = maps[c];
      if (c === COLLECTION_BEST) {
        const score = Number(sk.parts[3]);
        const plain = sk.parts.slice(0, 3).join('/');
        const cur = bestScore.get(plain);
        if (cur === undefined || score > cur || (score === cur && prefer(out.best.get(plain)!, row as BestRow, 'last'))) {
          bestScore.set(plain, score);
          out.best.set(plain, row as BestRow);
        }
        continue;
      }
      merge(map as Map<string, Dated>, sk.plain, row, mode);
      if (c === COLLECTION_AWARDS && sk.round === presentRound(table, sk.badge)) presentAwards.add(sk.plain);
    }
  }
  for (const r of raw.badges ?? []) {
    const f = pieces(r.key, 1) && parseBadgeFlag(r.value);
    if (f) out.badges.set(r.key, f);
  }
  const kept = new Set([...out.awards.keys()].filter((k) => !presentAwards.has(k)));
  if (kept.size) out.keptAwards = kept;
  return out;
}

/** Rows that the reading rule ignores for good: an earlier round's rows older than the restart, and awards of removed rounds. */
export function staleRows(raw: RawProgress): Array<{ collection: string; key: string }> {
  const { table } = roundsOf(raw);
  const out: Array<{ collection: string; key: string }> = [];
  for (const c of ROUND_COLLECTIONS) {
    for (const r of raw[c] ?? []) {
      const sk = splitKey(c, r.key);
      const row = sk && RAW_PARSERS[c](r.value);
      if (!sk || !row || !table.has(sk.badge)) continue;
      const counts = c === COLLECTION_AWARDS ? awardCounts(table, sk.badge, sk.round) : rowCounts(table, sk.badge, sk.round, Date.parse(row.at));
      if (!counts) out.push({ collection: c, key: r.key });
    }
  }
  return out;
}

// ---------- the store ----------

/** A missed question is settled when it was right on this many occasions after the miss (the run it was missed in counts as one). */
export const RIGHTS_TO_SETTLE = 2;

export interface WriteOpts {
  /** The time of the row (ISO). Default: now. */
  at?: string;
  /** Written while the testing switch is on: the row carries `test: true`. */
  test?: boolean;
}

const tf = (o: WriteOpts | undefined): { test?: true } => (o?.test ? { test: true } : {});

/** The step score a best row is filed under: whole percent, rounded down. */
export const scoreOf = (right: number, asked: number) => (asked > 0 ? Math.floor((100 * right) / asked) : 0);

/** Collection prefix of the rows written while the testing switch is on: they never overwrite real rows. */
export const TEST_PREFIX = 'test~';
const ROUTED = new Set<string>(ROUND_COLLECTIONS);

/**
 * Keeps testing rows apart from real ones. With the switch on, round collections are written to (and removed from)
 * `test~<collection>`, and read together with the real ones. With it off, the `test~` rows are never read, and rows
 * flagged `test` by earlier versions in the real collections are ignored too.
 */
function routedPort(base: ExploreRecordPort, testing: () => boolean): ExploreRecordPort {
  const isTestRow = (v: unknown) => isObj(v) && v.test === true;
  return {
    async list(collection) {
      const real = await base.list(collection);
      if (!ROUTED.has(collection)) return real;
      if (!testing()) return real.filter((r) => !isTestRow(r.value));
      const mine = await base.list(TEST_PREFIX + collection);
      const over = new Set(mine.map((r) => r.key));
      return [...real.filter((r) => !over.has(r.key)), ...mine];
    },
    put: (rows) => base.put(testing() ? rows.map((r) => (ROUTED.has(r.collection) ? { ...r, collection: TEST_PREFIX + r.collection } : r)) : rows),
    remove: (rows) => base.remove(testing() ? rows.filter((r) => ROUTED.has(r.collection)).map((r) => ({ ...r, collection: TEST_PREFIX + r.collection })).concat(rows.filter((r) => !ROUTED.has(r.collection))) : rows),
  };
}

export class ExploreProgressStore {
  private testing = false;
  private readonly port: ExploreRecordPort;
  constructor(private readonly base: ExploreRecordPort, private readonly now: () => string = () => new Date().toISOString()) {
    this.port = routedPort(base, () => this.testing);
  }
  /** The testing switch: while on, rows are written to `test~` collections and read with the real ones. */
  setTesting(on: boolean): void { this.testing = on; }

  private async readRaw(): Promise<RawProgress> {
    const lists = await Promise.all(ALL_COLLECTIONS.map((c) => this.port.list(c)));
    const raw: RawProgress = {};
    ALL_COLLECTIONS.forEach((c, i) => { raw[c] = lists[i]!; });
    return raw;
  }

  /** Everything, with the reading rule applied; also the raw rows and the rounds, for the writers. */
  private async read() {
    const raw = await this.readRaw();
    return { raw, progress: parseProgress(raw), table: roundsOf(raw).table };
  }

  /**
   * Read every row of every collection, apply the reading rule (rounds, see `rounds.ts`) and hand out
   * progress with plain badge keys. Rows the rule ignores for good are deleted (best effort).
   */
  async load(): Promise<RoundedProgress> {
    const { raw, progress } = await this.read();
    const stale = staleRows(raw);
    if (stale.length) { try { await this.port.remove(stale); } catch { /* removed at the next load */ } }
    return progress;
  }

  /** The round a badge is in now (0 = never cleared). Read from the restarts collection. */
  async presentRound(badge: string): Promise<number> {
    return presentRound(roundsOf({ restarts: await this.port.list(COLLECTION_RESTARTS) }).table, badge);
  }

  async loadSettings(): Promise<ExploreSettings> {
    const rows = await this.port.list(COLLECTION_SETTINGS);
    return parseSettings(rows.find((r) => r.key === SETTINGS_KEY)?.value);
  }

  async saveSettings(s: ExploreSettings): Promise<void> {
    await this.port.put([{ collection: COLLECTION_SETTINGS, key: SETTINGS_KEY, value: parseSettings(s) }]);
  }

  /** Work on this (`on`) or Stop. Last write wins. Deletes nothing. */
  async setBadgeOn(badge: string, on: boolean, at: string = this.now()): Promise<void> {
    await this.port.put([{ collection: COLLECTION_BADGES, key: badge, value: { on, at } satisfies BadgeFlagRow }]);
  }

  /** Key of a row in the badge's present round. */
  private key(table: RoundTable, badge: string, ...rest: Array<string | number>): string {
    return [roundBadge(badge, presentRound(table, badge)), ...rest].join('/');
  }

  /** Writes the section row (unless one exists): a section finished by the activities playable in the version in use. */
  async finishSection(badge: string, section: string, version: number, at: string = this.now(), test?: boolean): Promise<boolean> {
    const { progress, table } = await this.read();
    if (progress.sections.has(sectionKey(badge, section))) return false;
    await this.port.put([{ collection: COLLECTION_SECTIONS, key: this.key(table, badge, section), value: { at, version, ...tf({ test }) } satisfies FinishRow }]);
    return true;
  }
  /** Same as `finishSection`, with options. */
  finishSectionRow(badge: string, section: string, version: number, o: WriteOpts = {}): Promise<boolean> {
    return this.finishSection(badge, section, version, o.at ?? this.now(), o.test);
  }

  /**
   * An activity was finished. Writes the activity row unless one exists, and when this was the
   * last playable activity of the section, the section row unless one exists. Written at once.
   * Returns what was newly written.
   */
  async finishActivity(
    badge: string, section: SectionDef, activity: string, version: number, at: string = this.now(), test?: boolean,
  ): Promise<{ activity: boolean; section: boolean }> {
    const { progress, table } = await this.read();
    const rows: ExploreRow[] = [];
    const value: FinishRow = { at, version, ...tf({ test }) };
    const have = new Set(progress.activities.keys());
    const wrote = { activity: false, section: false };
    const aKey = activityKey(badge, section.key, activity);
    if (!have.has(aKey)) {
      rows.push({ collection: COLLECTION_ACTIVITIES, key: this.key(table, badge, section.key, activity), value });
      have.add(aKey);
      wrote.activity = true;
    }
    const playable = [...new Set(section.activities.filter((a) => isKnownKind(a.kind)).map((a) => a.key))];
    if (playable.length && playable.every((k) => have.has(activityKey(badge, section.key, k)))) {
      if (!progress.sections.has(sectionKey(badge, section.key))) {
        rows.push({ collection: COLLECTION_SECTIONS, key: this.key(table, badge, section.key), value });
        wrote.section = true;
      }
    }
    if (rows.length) await this.port.put(rows);
    return wrote;
  }

  /**
   * A step was finished (`how`: played, or passed by "I know this part"). First finish kept. When every
   * playable step of the section now has a row, the section row is written too (unless one exists).
   * `skipped`: step keys that cannot be played in this language or version (see `playableSteps`).
   */
  async finishStep(
    badge: string, section: SectionDef, step: string, version: number, how: 'played' | 'tested',
    o: WriteOpts & { skipped?: ReadonlySet<string>; /** Step keys that count as done for other reasons (see `carryOver`). */ done?: Iterable<string> } = {},
  ): Promise<{ step: boolean; section: boolean }> {
    const at = o.at ?? this.now();
    const { progress, table } = await this.read();
    const rows: ExploreRow[] = [];
    const wrote = { step: false, section: false };
    const have = new Set([...progress.steps.keys(), ...(o.done ?? [])]);
    const sk = stepKey(badge, section.key, step);
    if (!have.has(sk)) {
      rows.push({ collection: COLLECTION_STEPS, key: this.key(table, badge, section.key, step), value: { at, version, how, ...tf(o) } satisfies StepRow });
      have.add(sk);
      wrote.step = true;
    }
    const playable = (section.steps ?? []).filter((s) => !o.skipped?.has(s.key) && !o.skipped?.has(`${section.key}/${s.key}`));
    if (playable.length && playable.every((s) => have.has(stepKey(badge, section.key, s.key))) && !this.finishedRow(progress, badge, section.key)) {
      rows.push({ collection: COLLECTION_SECTIONS, key: this.key(table, badge, section.key), value: { at, version, ...tf(o) } satisfies FinishRow });
      wrote.section = true;
    }
    if (rows.length) await this.port.put(rows);
    return wrote;
  }

  /** The section's row, unless the older flow wrote it: then a step row is never as old as it. */
  private finishedRow(progress: RoundedProgress, badge: string, section: string): boolean {
    const row = progress.sections.get(sectionKey(badge, section));
    return !!row && [...progress.steps].some(([k, s]) => k.startsWith(`${sectionKey(badge, section)}/`) && ms(s.at) <= ms(row.at));
  }

  /**
   * Store a step's score: `best/B/section/step/<score>`. Written only when the score is higher than
   * the best known (merged over devices); a lower or equal score writes nothing. Returns whether written.
   * Pass the already-capped numbers for a "tested out" step (see `cappedTestedScore` in pacing.ts).
   */
  async saveBest(badge: string, section: string, step: string, right: number, asked: number, o: WriteOpts = {}): Promise<boolean> {
    if (!nonNegInt(right) || !nonNegInt(asked) || asked < 1 || right > asked) return false;
    const score = scoreOf(right, asked);
    const { progress, table } = await this.read();
    const cur = progress.best.get(stepKey(badge, section, step));
    if (cur && scoreOf(cur.right, cur.asked) >= score) return false;
    await this.port.put([{ collection: COLLECTION_BEST, key: this.key(table, badge, section, step, score), value: { at: o.at ?? this.now(), right, asked, ...tf(o) } satisfies BestRow }]);
    return true;
  }

  /** A section review (n = 1..3) was done. Union: the first row is kept. Returns whether written. */
  async addReview(badge: string, section: string, n: number, result: { right: number; asked: number }, version: number, o: WriteOpts = {}): Promise<boolean> {
    if (![1, 2, 3].includes(n)) return false;
    const { progress, table } = await this.read();
    if (progress.reviews.has(`${badge}/${section}/${n}`)) return false;
    const row: ReviewRow = { at: o.at ?? this.now(), version, right: result.right, asked: result.asked, ...tf(o) };
    if (!parseReviewRow(row)) throw new Error('Invalid review row');
    await this.port.put([{ collection: COLLECTION_REVIEWS, key: this.key(table, badge, section, n), value: row }]);
    return true;
  }

  /** A badge or star review stage was passed. Union: the first row is kept. Returns whether written. */
  async addStage(badge: string, level: number, stage: number, result: { right: number; asked: number; sections: string[] }, version: number, o: WriteOpts = {}): Promise<boolean> {
    const { progress, table } = await this.read();
    if (progress.stages.has(stageKey(badge, level, stage))) return false;
    const row: StageRow = { at: o.at ?? this.now(), version, right: result.right, asked: result.asked, sections: result.sections, ...tf(o) };
    if (!parseStageRow(row)) throw new Error('Invalid stage row');
    await this.port.put([{ collection: COLLECTION_STAGES, key: this.key(table, badge, level, stage), value: row }]);
    return true;
  }

  /**
   * The last stage of a level: its row and the level's award in one write, so a failed save never leaves the stage
   * passed without the award. `award` gets the new stage row. Returns the award written, or null when there was none to write.
   */
  async addStageAndAward(
    badge: string, level: number, stage: number, result: { right: number; asked: number; sections: string[] }, version: number,
    o: WriteOpts, award: (row: StageRow) => AwardRow,
  ): Promise<AwardRow | null> {
    const { progress, raw, table } = await this.read();
    const rows: ExploreRow[] = [];
    const row: StageRow = { at: o.at ?? this.now(), version, right: result.right, asked: result.asked, sections: result.sections, ...tf(o) };
    if (!parseStageRow(row)) throw new Error('Invalid stage row');
    if (!progress.stages.has(stageKey(badge, level, stage))) rows.push({ collection: COLLECTION_STAGES, key: this.key(table, badge, level, stage), value: row });
    const aKey = this.key(table, badge, level);
    const clean = parseAwardRow(award(progress.stages.get(stageKey(badge, level, stage)) ?? row));
    if (!clean) throw new Error('Invalid award row');
    let written: AwardRow | null = null;
    if (!(raw.awards ?? []).some((r) => r.key === aKey && parseAwardRow(r.value))) { rows.push({ collection: COLLECTION_AWARDS, key: aKey, value: clean }); written = clean; }
    if (rows.length) await this.port.put(rows);
    return written;
  }

  /** The last unpassed try of a stage: the weak sections and every section's [right, asked]. Last write wins. */
  async saveTry(badge: string, level: number, stage: number, row: { weak: string[]; scores: Record<string, [number, number]> }, o: WriteOpts = {}): Promise<void> {
    const { table } = await this.read();
    await this.port.put([{ collection: COLLECTION_TRIES, key: this.key(table, badge, level, stage), value: { at: o.at ?? this.now(), weak: row.weak, scores: row.scores, ...tf(o) } satisfies TryRow }]);
  }
  async deleteTry(badge: string, level: number, stage: number): Promise<void> {
    await this.deletePlain(COLLECTION_TRIES, badge, [level, stage]);
  }

  /**
   * A question's outcome, for questions that were once missed. `wrong`: the miss count goes up (the
   * row is created). `mended`: missed, then right later in the same run (the first of the two rights it takes). `right`: only when a
   * row exists; its `right` goes up, and at `RIGHTS_TO_SETTLE` the question is settled and the row is deleted. Questions never missed have no row.
   */
  async setMiss(badge: string, section: string, questionId: string, outcome: 'wrong' | 'mended' | 'right', o: WriteOpts = {}): Promise<void> {
    const { progress, table } = await this.read();
    const cur = progress.misses.get(`${badge}/${section}/${questionId}`);
    if (outcome === 'right') {
      if (!cur) return;
      if (cur.right + 1 >= RIGHTS_TO_SETTLE) { await this.clearMiss(badge, section, questionId); return; }
    }
    const row: MissRow = outcome !== 'right'
      ? { at: o.at ?? this.now(), wrong: (cur?.wrong ?? 0) + 1, right: outcome === 'mended' ? 1 : 0, ...tf(o) }
      : { at: o.at ?? this.now(), wrong: cur!.wrong, right: cur!.right + 1, ...tf(o) };
    await this.port.put([{ collection: COLLECTION_MISSES, key: this.key(table, badge, section, questionId), value: row }]);
  }
  /** Delete a question's miss row (every round's copy that still counts). */
  async clearMiss(badge: string, section: string, questionId: string): Promise<void> {
    await this.deletePlain(COLLECTION_MISSES, badge, [section, questionId]);
  }

  /** The place in a half-finished step (`where` = section key) or stage (`where` = `level/stage`). Last write wins. */
  async saveResume(badge: string, where: string, row: Omit<ResumeRow, 'at' | 'test'>, o: WriteOpts = {}): Promise<void> {
    const { table } = await this.read();
    await this.port.put([{ collection: COLLECTION_RESUME, key: `${roundBadge(badge, presentRound(table, badge))}/${where}`, value: { ...row, at: o.at ?? this.now(), ...tf(o) } satisfies ResumeRow }]);
  }
  async deleteResume(badge: string, where: string): Promise<void> {
    await this.deletePlain(COLLECTION_RESUME, badge, where.split('/'));
  }
  /** Forget the place in one step: its own row `B/section/step`, and an older `B/section` row when it holds that step. */
  async deleteStepResume(badge: string, section: string, step: string): Promise<void> {
    await this.deletePlain(COLLECTION_RESUME, badge, [section, step]);
    const old = (await this.port.list(COLLECTION_RESUME)).filter((r) => splitKey(COLLECTION_RESUME, r.key)?.plain === `${badge}/${section}` && parseResumeRow(r.value)?.step === step);
    if (old.length) await this.port.remove(old.map((r) => ({ collection: COLLECTION_RESUME, key: r.key })));
  }

  /** Steers variety of replays. Last write wins. */
  async saveRun(badge: string, section: string, step: string, row: { n: number; last: string[] }, o: WriteOpts = {}): Promise<void> {
    const { raw, table } = await this.read();
    const key = this.key(table, badge, section, step);
    const old = (raw.runs ?? []).find((r) => r.key === key);
    const keep = old ? parseRunRow(old.value)?.testOutAt : undefined;
    await this.port.put([{ collection: COLLECTION_RUNS, key, value: { at: o.at ?? this.now(), n: row.n, last: row.last, ...(keep ? { testOutAt: keep } : {}), ...tf(o) } satisfies RunRow }]);
  }

  /** Remember an "I know this part" attempt (one a day), keeping the rest of the step's run row. */
  async noteTestOut(badge: string, section: string, step: string, testOutAt: string, o: WriteOpts = {}): Promise<void> {
    const { raw, table } = await this.read();
    const key = this.key(table, badge, section, step);
    const old = (raw.runs ?? []).find((r) => r.key === key);
    const prev = old ? parseRunRow(old.value) : null;
    await this.port.put([{ collection: COLLECTION_RUNS, key, value: { at: o.at ?? testOutAt, n: prev?.n ?? 0, last: prev?.last ?? [], testOutAt, ...tf(o) } satisfies RunRow }]);
  }

  /** Store an award unless the present round already has one for that level. Returns whether it was written. */
  async addAward(badge: string, level: LevelNo, row: AwardRow): Promise<boolean> {
    const clean = parseAwardRow(row);
    if (!clean) throw new Error('Invalid award row');
    const { raw, table } = await this.read();
    const key = this.key(table, badge, level);
    if ((raw.awards ?? []).some((r) => r.key === key && parseAwardRow(r.value))) return false;
    await this.port.put([{ collection: COLLECTION_AWARDS, key, value: clean }]);
    return true;
  }

  /** Delete every copy (any round) of a plain key in a round collection. */
  private async deletePlain(collection: (typeof ROUND_COLLECTIONS)[number], badge: string, rest: Array<string | number>): Promise<void> {
    const plain = [badge, ...rest].join('/');
    const rows = (await this.port.list(collection)).map((r) => ({ collection, key: r.key, sk: splitKey(collection, r.key) }))
      .filter((r) => r.sk && r.sk.plain === plain);
    if (rows.length) await this.port.remove(rows.map(({ collection: c, key }) => ({ collection: c, key })));
  }

  /** Every stored row of a badge, in every round: what "clear" removes and what the dialog counts. */
  async keysFor(badge: string): Promise<Array<{ collection: string; key: string; round: number }>> {
    const raw = await this.readRaw();
    return badgeRows(raw, badge).map(({ collection, key, round }) => ({ collection, key, round }));
  }

  /**
   * Clear a badge and start again (design section 6). A new round starts: a `restarts` row
   * `badge/<n>` with `at` = the later of now and the newest known row of the badge. It is saved FIRST;
   * if that fails the error is thrown and nothing has changed. Then the old rows this device knows are
   * deleted (awards only when `awards` is true), and the badge is put on Working on. Returns the new round.
   */
  async clearBadge(badge: string, o: { awards: boolean; at?: string }): Promise<{ round: number; at: string }> {
    const now = o.at ?? this.now();
    const raw = await this.readRaw();
    const rows = badgeRows(raw, badge);
    const info = roundsOf(raw).table.get(badge);
    const round = Math.max(info?.round ?? 0, ...rows.map((r) => r.round)) + 1;
    let newest = Date.parse(now);
    let at = now;
    for (const r of rows) if (r.atMs > newest) { newest = r.atMs; at = r.atIso; }
    await this.port.put([{ collection: COLLECTION_RESTARTS, key: restartKey(badge, round), value: { at, awards: o.awards } }]);
    const doomed = rows.filter((r) => r.collection !== COLLECTION_RESTARTS && (o.awards || r.collection !== COLLECTION_AWARDS) && r.round < round);
    try {
      await this.port.put([{ collection: COLLECTION_BADGES, key: badge, value: { on: true, at: now } satisfies BadgeFlagRow }]);
      if (doomed.length) await this.port.remove(doomed.map(({ collection, key }) => ({ collection, key })));
    } catch { /* the marker is saved; leftovers are ignored by the reading rule and deleted at the next load */ }
    return { round, at };
  }

  /** "Delete test progress": removes every row (any collection) written with `test: true`. Returns the count. */
  async deleteTestRows(): Promise<number> {
    const doomed: Array<{ collection: string; key: string }> = [];
    for (const c of ROUND_COLLECTIONS) {
      for (const r of await this.base.list(TEST_PREFIX + c)) doomed.push({ collection: TEST_PREFIX + c, key: r.key });
      for (const r of await this.base.list(c)) if (isObj(r.value) && r.value.test === true) doomed.push({ collection: c, key: r.key });
    }
    if (doomed.length) await this.base.remove(doomed);
    return doomed.length;
  }

  /** Are there test rows (whatever the switch says)? */
  async hasTestRows(): Promise<boolean> {
    for (const c of ROUND_COLLECTIONS) {
      if ((await this.base.list(TEST_PREFIX + c)).length > 0) return true;
      if ((await this.base.list(c)).some((r) => isObj(r.value) && r.value.test === true)) return true;
    }
    return false;
  }
}

/** Every raw row that belongs to a badge, across rounds (round collections and restarts). */
function badgeRows(raw: RawProgress, badge: string): Array<{ collection: string; key: string; round: number; atMs: number; atIso: string }> {
  const out: Array<{ collection: string; key: string; round: number; atMs: number; atIso: string }> = [];
  const atOf = (v: unknown) => (isObj(v) && validAt(v.at) ? { atMs: Date.parse(v.at), atIso: v.at } : { atMs: -Infinity, atIso: '' });
  for (const c of ROUND_COLLECTIONS) {
    for (const r of raw[c] ?? []) {
      const sk = splitKey(c, r.key);
      if (sk && sk.badge === badge) out.push({ collection: c, key: r.key, round: sk.round, ...atOf(r.value) });
    }
  }
  for (const r of raw.restarts ?? []) {
    const k = parseRestartKey(r.key);
    if (k && k.badge === badge) out.push({ collection: COLLECTION_RESTARTS, key: r.key, round: k.round, ...atOf(r.value) });
  }
  return out;
}

/** A port over a synchronous `IUserDataRepository` (web `getUserData().items`, desktop main process). */
export function exploreRecordPort(repo: IUserDataRepository): ExploreRecordPort {
  return {
    async list(collection) {
      return repo.list(EXPLORE_OWNER, collection).map((i) => {
        let value: unknown = null;
        try { value = JSON.parse(i.value ?? 'null'); } catch { value = null; }
        return { key: i.itemKey, value };
      });
    },
    async put(rows) {
      repo.putAll(rows.map((r) => new UserDataItem({
        ownerUuid: EXPLORE_OWNER, collection: r.collection, itemKey: r.key,
        value: JSON.stringify(r.value), valueType: 'json', sortOrder: 0,
      })));
    },
    async remove(rows) {
      for (const r of rows) repo.remove(EXPLORE_OWNER, r.collection, r.key);
    },
  };
}
