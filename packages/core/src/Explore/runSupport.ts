/**
 * Shared pieces of step runs, section reviews and badge stages (design sections 3 and 5): what a run
 * needs from the controller (`RunHost`), written questions turned into playable ones with their shown
 * verses, the context for made questions, and drawing a mixed set of questions for one section.
 * Nothing here writes progress.
 */
import { mulberry32, seedFrom, shuffled } from '../Exercises/rng';
import type { Rng } from '../Exercises/rng';
import type { BadgeCatalog, ExploreBadge, SectionContent, WrittenQuestion } from './content';
import { WRITTEN_KINDS } from './content';
import type { ExploreTextPort } from './generators';
import { makeMany, makeQuestion } from './make';
import { chaptersFor, idsIn, one } from './make/shared';
import type { MakeContext, Prompts } from './make';
import { pickReviewQuestions } from './pacing';
import type { TzOffset } from './pacing';
import type { PlayQuestion, ShownVerse } from './play';
import { materialize, rightPosition } from './steps';
import type { ExploreProgressStore } from './store';
import type { BlankHelp, SectionDef, StepDef } from './types';
import type { RoundedProgress } from './rounds';
import { hashId } from './stages';

/** What the runs need from the controller. The controller implements it. */
export interface RunHost {
  readonly store: ExploreProgressStore;
  readonly text: ExploreTextPort;
  readonly testing: boolean;
  readonly tz: TzOffset;
  readonly language: string;
  progress: RoundedProgress;
  badge(key: string): ExploreBadge | undefined;
  translation(): string;
  bibleUuid(): string;
  /** Texts of the question prompts in the UI language (app string catalogs). */
  prompts(): Prompts;
  /** The badge's catalog in the language asked (names, numbers, spoken words); null when the server has none. Cached. */
  catalog(badge: string): Promise<BadgeCatalog | null>;
  /**
   * The official Bible version of the language by module uuid (blanks, slips and numbers are asked from it): its translation id
   * and label, or null when it is not installed. The open version itself when the uuid is its own.
   */
  officialBible(uuid: string): { translation: string; label: string } | null;
  /** Label of the open version ("KJV"), printed with its verses. */
  versionLabel(): string;
  /** The Bible version has the catalog's language: entries without rows may try every known form. */
  formsFallback(): boolean;
  /** Small words of the language, when not English. */
  smallWords(): ReadonlySet<string> | undefined;
  bookName(book: number): string;
  nowIso(): string;
  sectionContent(badge: string, section: string): Promise<SectionContent | null>;
  /** Re-read the progress from the store and tell the listeners. */
  refresh(): Promise<void>;
  notify(): void;
  /** Put the badge back on Working on when it is off. */
  workOnIfOff(badge: string): Promise<void>;
  /** `section/step` keys of steps this language and Bible version cannot play. Live set. */
  skippedKeys(badge: string): Set<string>;
  newSeed(): number;
  /** Time of the last test-out attempt of a step (this device). */
  testOutLast(badge: string, section: string, step: string): string | undefined;
  noteTestOut(badge: string, section: string, step: string, at: string): Promise<void>;
}

/** Options of a write: the time, and `test: true` while the testing switch is on. */
export function writeOpts(h: RunHost): { at: string; test?: boolean } {
  return { at: h.nowIso(), ...(h.testing ? { test: true } : {}) };
}

export const isPlayableWritten = (q: WrittenQuestion): boolean => !!q.body && (WRITTEN_KINDS as readonly string[]).includes(q.kind);

/** A written question has a harder form: typed answers, or 4 or more items or pairs. */
export function hasHarder(q: WrittenQuestion): boolean {
  const b = q.body;
  return !!b && ((b.typed?.length ?? 0) > 0 || (b.items?.length ?? 0) >= 4 || (b.pairs?.length ?? 0) >= 4);
}

/** Up to three verses printed above a question, in the open version. Null: the version lacks them (the question is left out). */
async function showVerses(h: RunHost, q: WrittenQuestion): Promise<ShownVerse[] | null> {
  const show = q.data.show;
  if (!show) return [];
  const chapters = chaptersFor({ text: h.text, translation: h.translation() });
  const out: ShownVerse[] = [];
  for (const id of idsIn([show]).slice(0, 3)) {
    const v = await chapters.verse(id);
    if (v) out.push({ id, text: v.text });
  }
  return out.length > 0 ? out : null;
}

export interface PlayWrittenOptions {
  /** Keys asked in their typed form (when they have one). */
  typed?: ReadonlySet<string>;
  /** Keys asked in the harder form (sequences and matches). */
  harder?: ReadonlySet<string>;
}

/** Written questions as playable ones, in the given order. A question without words, shown verses or a known kind is left out. */
export async function playWritten(h: RunHost, qs: readonly WrittenQuestion[], seed: number, o: PlayWrittenOptions = {}): Promise<PlayQuestion[]> {
  const rng = mulberry32(seed);
  const history: number[] = [];
  const out: PlayQuestion[] = [];
  for (const q of qs) {
    const shown = await showVerses(h, q);
    if (shown === null) continue;
    const p = materialize(q, { rng, history, typed: o.typed?.has(q.key), harder: o.harder?.has(q.key), shown });
    if (!p) continue;
    out.push(p);
    const pos = rightPosition(p);
    if (pos !== undefined) history.push(pos);
  }
  return out;
}

/** Titles of a badge's steps in one section, by step key. */
function stepTitles(b: ExploreBadge, section: string): Record<string, string> {
  const out: Record<string, string> = {};
  const prefix = `${section}/`;
  for (const [k, v] of Object.entries(b.strings.steps)) if (k.startsWith(prefix) && v.title) out[k.slice(prefix.length)] = v.title;
  return out;
}

export function sectionTitleMap(b: ExploreBadge): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.strings.sections)) if (v.title) out[k] = v.title;
  return out;
}

/** The step standing for a whole section: made questions in reviews and stages are drawn from its passages. */
export const wholeSectionStep = (s: SectionDef, key = 'review'): StepDef => ({ key, stage: 'check', sortOrder: 0, ranges: s.ranges, fill: [] });

export function makeContext(h: RunHost, b: ExploreBadge, s: SectionDef, step: StepDef, content: SectionContent | null, rng: Rng, used: Set<string> = new Set()): MakeContext {
  return {
    badge: b, section: s, step, text: h.text, translation: h.translation(), bookName: (n) => h.bookName(n), rng,
    bibleUuid: h.bibleUuid(), people: b.strings.people, quotes: content?.quotes ?? [],
    stepTitles: stepTitles(b, s.key), sectionTitles: sectionTitleMap(b), used,
  };
}

/** Rebuild a made question from its stored id (`blanks.<verse>`, `place.<verse>`); null for the other ids. */
export async function makeById(h: RunHost, b: ExploreBadge, s: SectionDef, content: SectionContent | null, id: string, seed: number): Promise<PlayQuestion | null> {
  const m = /^(blanks|place)\.(\d+)(?:\.(bank|letters|none|verse))?$/.exec(id);
  if (!m) return null;
  const verse = Number(m[2]);
  const step: StepDef = { key: 'carry', stage: 'check', sortOrder: 0, ranges: [one(verse)], fill: [] };
  const ctx = makeContext(h, b, s, step, content, mulberry32(seedFrom(seed, verse)));
  const q = m[1] === 'blanks'
    ? await makeQuestion(ctx, { kind: 'blanks', help: (m[3] as BlankHelp | undefined) ?? 'bank' })
    : await makeQuestion(ctx, { kind: 'place' });
  return q && q.id === `${m[1]}.${verse}` ? q : null;
}

/** Misses of a section: question id to its row. */
export function sectionMisses(h: RunHost, badge: string, section: string): Map<string, { at: string; wrong: number; right: number }> {
  const prefix = `${badge}/${section}/`;
  const out = new Map<string, { at: string; wrong: number; right: number }>();
  for (const [k, v] of h.progress.misses) if (k.startsWith(prefix)) out.set(k.slice(prefix.length), v);
  return out;
}

export const seedOfSection = (badge: string, section: string): number => hashId(`${badge}/${section}`);

/** Questions in 10 minutes: reviews and stages are sized by time at this pace. */
export const QUESTIONS_PER_10_MINUTES = 18;
export const questionsFor = (minutes: number): number => Math.max(1, Math.round((QUESTIONS_PER_10_MINUTES * minutes) / 10));

export interface DrawOptions {
  count: number;
  /** Share of the questions that are made (blanks at `help`). */
  madeShare: number;
  help: BlankHelp;
  seed: number;
  reviewNo: 1 | 2 | 3;
  /** `place` questions over the section titles (the whole-book stage). Counted within `count`. */
  placeCount?: number;
  /** Harder forms first. */
  harderFirst?: boolean;
}

/**
 * A mix of `count` questions of one section: written ones (missed first, then by `pickReviewQuestions`) and made
 * ones. Deterministic for the same section, seed and progress. Fewer come back when the pool is smaller.
 */
export async function drawSectionQuestions(h: RunHost, b: ExploreBadge, s: SectionDef, content: SectionContent, o: DrawOptions): Promise<PlayQuestion[]> {
  const misses = sectionMisses(h, b.def.key, s.key);
  const written = content.questions.filter((q) => !q.spare && isPlayableWritten(q));
  const madeCount = Math.min(o.count, Math.round(o.count * o.madeShare));
  const placeCount = Math.min(o.placeCount ?? 0, madeCount);
  const wantWritten = o.count - madeCount;
  const picked = pickReviewQuestions({
    pool: written.map((q) => ({ id: q.key, tier: q.tier, harder: hasHarder(q) })),
    misses: new Set([...misses.keys()]), reviewNo: o.reviewNo, count: wantWritten,
  });
  const byKey = new Map(written.map((q) => [q.key, q]));
  const chosen = picked.map((k) => byKey.get(k)!);
  const harder = new Set(chosen.filter(hasHarder).map((q) => q.key));
  const out = await playWritten(h, chosen, o.seed, o.harderFirst ? { typed: harder } : {});
  // Missed made questions come again first (at most two).
  const madeMisses = [...misses.keys()].filter((id) => id.includes('.')).slice(0, 2);
  for (const id of madeMisses) {
    const q = await makeById(h, b, s, content, id, o.seed);
    if (q && !out.some((x) => x.id === q.id)) out.push(q);
  }
  const need = Math.max(0, madeCount - placeCount - out.filter((q) => q.id.includes('.')).length);
  const rng = mulberry32(seedFrom(o.seed, 77));
  const used = new Set<string>(out.map((q) => q.id));
  const ctx = makeContext(h, b, s, wholeSectionStep(s), content, rng, used);
  if (need > 0) out.push(...await makeMany(ctx, [{ kind: 'blanks', count: need, help: o.help }]));
  if (placeCount > 0) {
    for (let i = 0; i < placeCount; i++) {
      const q = await makeQuestion(ctx, { kind: 'place' }, { choicesFrom: 'sections' });
      if (!q) break;
      out.push(q);
    }
  }
  return shuffled(out, mulberry32(seedFrom(o.seed, 5)));
}

/** Runs each named write once: a repeated `finish()` after a failed save skips what is already stored. */
export class Once {
  private readonly done = new Map<string, unknown>();
  async run<T>(key: string, f: () => Promise<T>): Promise<T> {
    if (this.done.has(key)) return this.done.get(key) as T;
    const v = await f();
    this.done.set(key, v);
    return v;
  }
}
