/**
 * Step play (design sections 3 and 4): `openStepRun` builds one run of a step (normal, replay or "I know
 * this part"), `StepRun` is what a page drives. Written questions come from the section's content, made
 * ones from the open Bible version. After every answer of a normal run one `resume` row is written (in the
 * background, in order); `finish()` writes the step, its best score, the run's variety, the misses and, when
 * it was the last step, the section.
 */
import { mulberry32, seedFrom, shuffled } from '../Exercises/rng';
import type { Rng } from '../Exercises/rng';
import type { ExploreBadge, SectionContent, WrittenQuestion } from './content';
import { makeMany } from './make';
import { CHECK_REVIEW, Lexicon, regenerateBlanks } from './make';
import { askable, checkReview, estimateStepQuestions, isMadeSection, madeForStep, madeIdOk, questionsByIds } from './madeRun';
import { bestStepScore, checkStepOpen, testedScore } from './pacing';
import type { PlayAnswer, PlayQuestion } from './play';
import { nextStepOf } from './path';
import { playableSteps } from './rules';
import {
  hasHarder, isPlayableWritten, makeById, makeContext, playWritten, sectionMisses, writeOpts,
} from './runSupport';
import { Once } from './runSupport';
import type { RunHost } from './runSupport';
import { MAX_STEP_QUESTIONS, MIN_STEP_QUESTIONS, StepSession, chooseReplayPool, evaluateTestOut, planStep, resumeCompat, testOutAllowed, testOutSet } from './steps';
import type { Feedback, ResumeVerdict, StepPhase, StepResult } from './steps';
import { dayIndex } from './pacing';
import { sectionKey, stepKey } from './types';
import type { ResumeRow, SectionDef, StepDef } from './types';
import { hashId } from './stages';
import { dropStepPlace, sectionPlaces, stepPlace, stepPlaceKey } from './places';

export type StepMode = 'normal' | 'replay' | 'testout';
export interface StepRunOptions {
  /** Play a finished step again: free practice. Ignored for a step that is not finished. */
  replay?: boolean;
  /** "I know this part": 8 questions, 7 right on the first try. */
  testOut?: boolean;
}

/** A step that cannot be opened now. `held`: the section check of a third section of the day. `afterOthers`: the check needs the other steps first. */
export class StepNotOpenError extends Error {
  constructor(readonly reason: 'held' | 'afterOthers', readonly opensDay?: number) { super(`Step not open: ${reason}`); }
}
/** "I know this part" is not offered: the check step, a finished step, today's attempt used, or too few questions. */
export class TestOutNotAllowedError extends Error {
  constructor(readonly reason: 'check' | 'done' | 'today' | 'few') { super(`Test-out not allowed: ${reason}`); }
}

export interface StepOutcome {
  mode: StepMode;
  /** The step cannot be played in this language or Bible version and was left out. */
  skipped: boolean;
  /** Test-out: 7 of 8 first try. Always true for the other modes. */
  passed: boolean;
  right: number;
  asked: number;
  /** Whole percent of this run (test-out: capped at 90). */
  score: number;
  perfect: boolean;
  /** The best score of the step after this run. */
  best: number | undefined;
  /** This run raised the best score. */
  raised: boolean;
  /** The step is finished for the first time by this run. */
  newStep: boolean;
  /** The last step of the section was finished: the section is done. */
  sectionDone: boolean;
}

/** Same questions in a fixed order, no returns: the "I know this part" set, and an empty (skipped) run. */
class SetSession {
  private i = 0;
  private answered = false;
  private first: Array<{ id: string; firstTry: boolean }> = [];
  constructor(private readonly qs: PlayQuestion[]) {}
  get phase(): StepPhase { return this.i >= this.qs.length ? 'done' : 'main'; }
  current(): PlayQuestion | null { return this.qs[this.i] ?? null; }
  info(): { own: boolean; returning: boolean; carry: boolean } | null { return this.current() ? { own: true, returning: false, carry: false } : null; }
  counter(): { position: number; total: number; done: number } { return { position: Math.min(this.qs.length, this.i + 1), total: this.qs.length, done: Math.min(this.qs.length, this.i + (this.answered ? 1 : 0)) }; }
  answer(a: PlayAnswer): Feedback {
    if (this.answered || !this.current()) return { right: false, returnsLater: false };
    this.answered = true;
    this.first.push({ id: this.current()!.id, firstTry: a.firstTry });
    return { right: a.firstTry, returnsLater: false };
  }
  next(): PlayQuestion | null {
    if (this.answered) { this.i++; this.answered = false; }
    return this.current();
  }
  results(): Array<{ id: string; firstTry: boolean }> { return this.first.slice(); }
  result(): StepResult {
    const right = this.first.filter((x) => x.firstTry).length;
    const asked = this.first.length;
    return {
      ownRight: right, ownAsked: asked, score: asked ? Math.floor((100 * right) / asked) : 0, perfect: asked > 0 && right === asked && asked === this.qs.length,
      carryAnswered: [], missedIds: this.first.filter((x) => !x.firstTry).map((x) => x.id), rightIds: this.first.filter((x) => x.firstTry).map((x) => x.id),
    };
  }
  snapshot(): { done: Array<[string, 0 | 1]>; position: number } { return { done: this.first.map((x) => [x.id, x.firstTry ? 1 : 0] as [string, 0 | 1]), position: this.i + 1 }; }
}

type Session = StepSession | SetSession;

export class StepRun {
  readonly section: string;
  readonly step: string;
  /** The seed of this run (stored in the resume row). */
  readonly seed: number;
  /** An earlier half-finished run of this step was picked up. */
  readonly resumed: boolean;
  /** Fewer than 6 questions can be made here: the step is left out. Call `finish()` to record that. */
  readonly skipped: boolean;
  private chain: Promise<void> = Promise.resolve();
  private finishing: Promise<StepOutcome> | null = null;
  private testOutResult: ReturnType<typeof evaluateTestOut> | null = null;

  /** @internal Use `ExploreController.openStep`. */
  constructor(
    private readonly host: RunHost, readonly badge: string, readonly mode: StepMode, private readonly def: SectionDef, stepDef: StepDef,
    private readonly session: Session, seed: number, private readonly meta: { revision: number; bible: string; version: number; ids: string[] },
    flags: { resumed: boolean; skipped: boolean },
  ) {
    this.section = def.key;
    this.step = stepDef.key;
    this.seed = seed;
    this.resumed = flags.resumed;
    this.skipped = flags.skipped;
  }

  get phase(): StepPhase { return this.session.phase; }
  get finished(): boolean { return this.session.phase === 'done'; }
  /** The question to show, or null when the run is done. */
  current(): PlayQuestion | null { return this.session.current(); }
  /** Own question, carry-in or one coming back. */
  info(): { own: boolean; returning: boolean; carry: boolean } | null { return this.session.info(); }
  /** "question 7 of 13": the total is fixed at open (carry-ins included); returns do not move it. `done`: distinct questions answered. */
  counter(): { position: number; total: number; done: number } { return this.session.counter(); }
  result(): StepResult { return this.session.result(); }

  /** Report the current question. The resume row of a normal run is written in the background. */
  answer(a: PlayAnswer): Feedback {
    const fb = this.session.answer(a);
    if (this.mode === 'normal' && this.session instanceof StepSession) this.queueResume(this.session);
    return fb;
  }
  next(): PlayQuestion | null { return this.session.next(); }

  /** Resolves when the resume rows queued so far are written. */
  settled(): Promise<void> { return this.chain; }

  private queueResume(s: StepSession): void {
    const row = s.toResumeRow({ at: this.host.nowIso(), revision: this.meta.revision, bible: this.meta.bible, ...(this.host.testing ? { test: true as const } : {}) });
    // One place per step, so leaving this step for another keeps both.
    this.host.progress.resume.set(stepPlaceKey(this.badge, this.section, this.step), row);
    const { at: _at, test: _test, ...rest } = row;
    void _at; void _test;
    this.chain = this.chain.then(() => this.host.store.saveResume(this.badge, `${this.section}/${this.step}`, rest, writeOpts(this.host))).catch(() => { /* best effort: the run goes on */ });
  }

  /** Write what this run earned. Needs a finished run (a skipped run is always finished). Safe to call twice. */
  finish(): Promise<StepOutcome> {
    // A failed save is not remembered: "Try again" runs the rest, and what was written is not written twice.
    return (this.finishing ??= this.doFinish().catch((e) => { this.finishing = null; throw e; }));
  }
  private readonly once = new Once();

  private async doFinish(): Promise<StepOutcome> {
    await this.settled();
    const h = this.host;
    const b = h.badge(this.badge)!;
    const wo = writeOpts(h);
    const sKey = stepKey(this.badge, this.section, this.step);
    const before = bestStepScore(this.badge, this.section, this.step, h.progress);
    const out: StepOutcome = {
      mode: this.mode, skipped: this.skipped, passed: true, right: 0, asked: 0, score: 0, perfect: false, best: before, raised: false, newStep: false, sectionDone: false,
    };
    if (this.skipped) {
      h.skippedKeys(this.badge).add(`${this.section}/${this.step}`);
      // The section is finished by the other steps when they are all done already.
      const rows = h.progress.sections.has(sectionKey(this.badge, this.section));
      const steps = playableSteps(this.def, h.skippedKeys(this.badge));
      if (!rows && steps.length > 0 && steps.every((s) => h.progress.steps.has(stepKey(this.badge, this.section, s.key)))) {
        out.sectionDone = await h.store.finishSectionRow(this.badge, this.section, b.def.version, wo);
        await h.refresh();
      }
      h.notify();
      return out;
    }
    if (this.phase !== 'done') throw new Error('The run is not finished');
    const r = this.session.result();
    out.right = r.ownRight; out.asked = r.ownAsked; out.score = r.score; out.perfect = r.perfect;
    const skipped = h.skippedKeys(this.badge);

    if (this.mode === 'testout') {
      const res = evaluateTestOut((this.session as SetSession).results());
      this.testOutResult = res;
      out.passed = res.passed; out.score = res.score; out.right = res.right; out.asked = res.total; out.perfect = false;
      if (res.passed) {
        const wrote = await this.once.run('step', () => h.store.finishStep(this.badge, this.def, this.step, b.def.version, 'tested', { ...wo, skipped }));
        out.newStep = wrote.step; out.sectionDone = wrote.section;
        const t = testedScore(res.right, res.total);
        out.raised = await this.once.run('best', () => h.store.saveBest(this.badge, this.section, this.step, t.right, t.asked, wo));
      }
      await this.recordMisses(r);
    } else {
      if (this.mode === 'normal') {
        const wrote = await this.once.run('step', () => h.store.finishStep(this.badge, this.def, this.step, b.def.version, 'played', { ...wo, skipped }));
        out.newStep = wrote.step; out.sectionDone = wrote.section;
      }
      out.raised = await this.once.run('best', () => h.store.saveBest(this.badge, this.section, this.step, r.ownRight, r.ownAsked, wo));
      const prev = h.progress.runs.get(sKey);
      await this.once.run('run', () => h.store.saveRun(this.badge, this.section, this.step, { n: (prev?.n ?? 0) + 1, last: this.meta.ids }, wo));
      if (this.mode === 'normal') {
        await this.recordMisses(r);
        await h.store.deleteStepResume(this.badge, this.section, this.step);
        dropStepPlace(h.progress, this.badge, this.section, this.step);
      }
    }
    await h.refresh();
    out.best = bestStepScore(this.badge, this.section, this.step, h.progress);
    await h.workOnIfOff(this.badge);
    return out;
  }

  /** Wrong on the first try: on the miss list. Right on the first try: a missed question counts down. */
  private async recordMisses(r: StepResult): Promise<void> {
    const h = this.host;
    const wo = writeOpts(h);
    for (const id of r.missedIds) await this.once.run(`miss:${id}`, () => h.store.setMiss(this.badge, this.section, id, 'wrong', wo));
    for (const id of r.rightIds) if (h.progress.misses.has(`${this.badge}/${this.section}/${id}`)) await this.once.run(`miss:${id}`, () => h.store.setMiss(this.badge, this.section, id, 'right', wo));
  }

  /** Test-out only, after `finish()`: the step was not passed. Open a normal run next. */
  get testOutFailed(): boolean { return this.mode === 'testout' && !!this.testOutResult && !this.testOutResult.passed; }
}

// ---------- building a run ----------

const keyOf = (badge: string, section: string, step: string) => `${badge}/${section}/${step}`;

/** One "I know this part" attempt a day; not for the check, a finished step, or when today's try is used. */
export function canTestOutStep(h: RunHost, badge: string, sec: SectionDef, step: StepDef): boolean {
  if (step.stage === 'check') return false;
  if (h.progress.steps.has(stepKey(badge, sec.key, step.key))) return false;
  return testOutAllowed(h.testOutLast(badge, sec.key, step.key), h.nowIso(), (iso) => dayIndex(iso, h.tz)) || h.testing;
}

export interface StepPlaceInfo { step: string; position: number; total: number; verdict: ResumeVerdict }

/** The steps of a section left part-way, newest first: "8 of 20" each. Finished steps are left out. */
export function stepPlacesInfo(h: RunHost, badge: string, sec: SectionDef, content: SectionContent | null): StepPlaceInfo[] {
  const open = (sec.steps ?? []).map((s) => s.key).filter((k) => !h.progress.steps.has(stepKey(badge, sec.key, k)));
  // A place that cannot be continued (the content moved on) is not shown: the step starts afresh when it is opened.
  return sectionPlaces(h.progress, badge, sec.key, open).map(({ row }) => placeInfo(h, sec, content, row)).filter((p) => p.verdict !== 'restart');
}

/** The latest half-finished step of a section, for "Continue step 4, question 7 of 13". Null when there is none. */
export function stepResumeInfo(h: RunHost, badge: string, sec: SectionDef, content: SectionContent | null): StepPlaceInfo | null {
  return stepPlacesInfo(h, badge, sec, content)[0] ?? null;
}

function placeInfo(h: RunHost, sec: SectionDef, content: SectionContent | null, row: ResumeRow): StepPlaceInfo {
  const verdict = content ? resumeCompat(row, { revision: content.revision, bible: h.translation(), writtenIds: content.questions.map((q) => q.key), ...(isMadeSection(sec) ? { madeOk: madeIdOk(content) } : {}) }) : 'resume';
  if (row.total !== undefined && row.ids && verdict === 'resume') {
    // Rows written since round 3 know the run's own and carry-in ids and its fixed total.
    const inRun = new Set([...row.ids, ...(row.carry ?? [])]);
    const answered = new Set(row.done.map(([id]) => id).filter((id) => inRun.has(id))).size;
    return { step: row.step, position: Math.min(row.total, answered), total: row.total, verdict };
  }
  const mine = new Set(content?.questions.filter((q) => q.step === row.step).map((q) => q.key) ?? []);
  const seen = new Set(row.done.map(([id]) => id).filter((id) => mine.has(id) || id.includes('.')));
  const stepDef = sec.steps!.find((s) => s.key === row.step)!;
  const planned = !content ? seen.size
    : isMadeSection(sec) ? estimateStepQuestions(stepDef.stage, content.questions.filter((q) => q.step === row.step && isPlayableWritten(q) && !q.spare).length)
      : planStep({ written: content.questions.filter((q) => q.step === row.step), fill: stepDef.fill.filter((f) => f.kind !== 'review') }).planned;
  const total = Math.max(planned, seen.size);
  return { step: row.step, position: Math.min(total, Math.max(1, seen.size)), total, verdict };
}

/** "Start over": forget the place kept in a half-finished step. The next open is a fresh run. */
export async function forgetStepPlace(h: RunHost, badge: string, section: string, step: string): Promise<void> {
  await h.store.deleteStepResume(badge, section, step);
  dropStepPlace(h.progress, badge, section, step);
  h.notify();
}

/** Questions by id: written ones from the content, made ones rebuilt (as for the carry-ins). Ids that cannot be made are left out. */
async function questionsOf(h: RunHost, b: ExploreBadge, sec: SectionDef, content: SectionContent, ids: readonly string[], seed: number): Promise<PlayQuestion[]> {
  const written = new Map(content.questions.map((q) => [q.key, q]));
  const out: PlayQuestion[] = [];
  for (const id of ids) {
    const wq = written.get(id);
    const q = wq ? (await playWritten(h, [wq], seedFrom(seed, hashId(id))))[0]
      : isMadeSection(sec) ? (await questionsByIds(h, b, sec, content, [id], seed))[0] : await makeById(h, b, sec, content, id, seed);
    if (q) out.push(q);
  }
  return out;
}

/**
 * A resumed run asks exactly the questions of the run it continues, in the same order: questions built now
 * are kept when their id is in the stored list, the others are rebuilt by id. Finishing another step in between
 * changes the misses and the other steps' last runs, which would otherwise change this run.
 */
async function sameRun(h: RunHost, b: ExploreBadge, sec: SectionDef, content: SectionContent, built: PlayQuestion[], ids: readonly string[], seed: number): Promise<PlayQuestion[]> {
  const by = new Map(built.map((q) => [q.id, q]));
  for (const q of await questionsOf(h, b, sec, content, ids.filter((id) => !by.has(id)), seed)) by.set(q.id, q);
  return ids.map((id) => by.get(id)).filter((q): q is PlayQuestion => !!q);
}

async function pickCarry(h: RunHost, b: ExploreBadge, sec: SectionDef, step: StepDef, content: SectionContent, own: PlayQuestion[], seed: number, doneIds: string[], fixed?: readonly string[]): Promise<PlayQuestion[]> {
  const misses = sectionMisses(h, b.def.key, sec.key);
  const ownIds = new Set(own.map((q) => q.id));
  const written = new Map(content.questions.map((q) => [q.key, q]));
  const stepOrder = new Map((sec.steps ?? []).map((s) => [s.key, s.sortOrder]));
  const earlier = (qid: string): boolean => {
    const wq = written.get(qid);
    if (!wq) return qid.includes('.');
    if (wq.step === step.key) return false;
    return h.progress.steps.has(stepKey(b.def.key, sec.key, wq.step)) || (stepOrder.get(wq.step) ?? 0) < step.sortOrder;
  };
  const can = isMadeSection(sec) ? askable(content) : () => true;
  const ranked = [...misses.entries()].filter(([id]) => !ownIds.has(id) && earlier(id) && can(id))
    .sort((a, c) => (c[1].wrong - c[1].right) - (a[1].wrong - a[1].right) || Date.parse(c[1].at) - Date.parse(a[1].at) || (a[0] < c[0] ? -1 : 1)).map(([id]) => id);
  // A resumed run keeps the carry-ins it already showed, first, so the run is the same one.
  const shown = doneIds.filter((id, i, a) => !ownIds.has(id) && a.indexOf(id) === i && (written.has(id) || id.includes('.')));
  // A run resumed from a row that lists its carry-ins takes exactly those.
  const order = fixed ? fixed.filter((id) => !ownIds.has(id)) : [...shown, ...ranked.filter((id) => !shown.includes(id))];
  const out: PlayQuestion[] = [];
  for (const id of order) {
    if (out.length >= 3) break;
    const q = (await questionsOf(h, b, sec, content, [id], seed))[0];
    if (q) out.push(q);
  }
  return out;
}

/** Other steps' questions for the check: missed ones first, then a seeded draw. */
async function reviewFill(h: RunHost, badge: string, sec: SectionDef, step: StepDef, content: SectionContent, count: number, seed: number): Promise<PlayQuestion[]> {
  const misses = sectionMisses(h, badge, sec.key);
  const pool = content.questions.filter((q) => q.step !== step.key && !q.spare && isPlayableWritten(q));
  const missed = pool.filter((q) => misses.has(q.key));
  const rest = shuffled(pool.filter((q) => !misses.has(q.key)), mulberry32(seedFrom(seed, 31)));
  const chosen = [...missed, ...rest].slice(0, count);
  return playWritten(h, chosen, seedFrom(seed, 32));
}

export async function openStepRun(h: RunHost, badgeKey: string, sectionKeyName: string, stepKeyName: string, o: StepRunOptions = {}): Promise<StepRun> {
  const b = h.badge(badgeKey);
  const sec = b?.def.sections.find((s) => s.key === sectionKeyName);
  const step = sec?.steps?.find((s) => s.key === stepKeyName);
  if (!b || !sec || !step) throw new Error(`Unknown step ${badgeKey}/${sectionKeyName}/${stepKeyName}`);
  const content = await h.sectionContent(badgeKey, sectionKeyName);
  if (!content) throw new Error('This section is not available.');
  const done = h.progress.steps.has(stepKey(badgeKey, sectionKeyName, stepKeyName));
  const mode: StepMode = o.testOut ? 'testout' : o.replay && done ? 'replay' : 'normal';
  if (mode === 'testout') {
    if (step.stage === 'check') throw new TestOutNotAllowedError('check');
    if (done) throw new TestOutNotAllowedError('done');
    if (!canTestOutStep(h, badgeKey, sec, step)) throw new TestOutNotAllowedError('today');
  }
  if (mode === 'normal' && step.stage === 'check' && !done) {
    const others = playableSteps(sec, h.skippedKeys(badgeKey)).filter((s) => s.stage !== 'check');
    if (!others.every((s) => h.progress.steps.has(stepKey(badgeKey, sectionKeyName, s.key)))) throw new StepNotOpenError('afterOthers');
    const open = checkStepOpen(h.progress, h.nowIso(), h.testing, h.tz, { badge: badgeKey, section: sectionKeyName });
    if (!open.open) throw new StepNotOpenError('held', open.opensDay);
  }

  // The seed: a half-finished run keeps its own. A place that cannot be continued (the content moved on) is forgotten: a fresh run.
  const runRow = h.progress.runs.get(keyOf(badgeKey, sectionKeyName, stepKeyName));
  let resumeRow: ResumeRow | undefined = mode === 'normal' ? stepPlace(h.progress, badgeKey, sectionKeyName, stepKeyName) : undefined;
  let resumed = false;
  let seed: number;
  let restore: Array<[string, 0 | 1]> | undefined;
  /** The row lists the run's question ids and nothing changed: rebuild that very run. */
  let exact: ResumeRow | undefined;
  const freshSeed = () => seedFrom(h.newSeed(), runRow?.n ?? 0, hashId(stepKeyName)) >>> 0;
  const forgetPlace = async () => {
    resumeRow = undefined; resumed = false; restore = undefined; exact = undefined;
    await h.store.deleteStepResume(badgeKey, sectionKeyName, stepKeyName).catch(() => undefined);
    dropStepPlace(h.progress, badgeKey, sectionKeyName, stepKeyName);
  };
  if (resumeRow) {
    const verdict = resumeCompat(resumeRow, { revision: content.revision, bible: h.translation(), writtenIds: content.questions.map((q) => q.key), ...(isMadeSection(sec) ? { madeOk: madeIdOk(content) } : {}) });
    if (verdict !== 'restart') { resumed = true; seed = resumeRow.seed; restore = resumeRow.done; if (verdict === 'resume' && resumeRow.ids?.length) exact = resumeRow; } else { await forgetPlace(); seed = seedFrom(h.newSeed(), runRow?.n ?? 0); }
  } else seed = seedFrom(h.newSeed(), runRow?.n ?? 0, hashId(stepKeyName));
  seed = seed >>> 0;

  const stepQs = content.questions.filter((q) => q.step === stepKeyName);
  const byKey = new Map(stepQs.map((q) => [q.key, q]));
  const madeModel = isMadeSection(sec);
  const reviewSpec = step.fill.find((f) => f.kind === 'review');
  const madeFill = step.fill.filter((f) => f.kind !== 'review');
  const reviewCount = mode === 'testout' ? 0 : madeModel ? (step.stage === 'check' ? CHECK_REVIEW : 0) : reviewSpec?.count ?? 0;
  const plan = planStep({ written: stepQs, fill: madeFill, cap: MAX_STEP_QUESTIONS - reviewCount });

  let keys = plan.writtenKeys;
  let harder: Set<string> | undefined;
  let typed: Set<string> | undefined;
  let variant = 0;
  if (mode === 'replay') {
    const playable = stepQs.filter(isPlayableWritten);
    const item = (q: WrittenQuestion) => ({ id: q.key, tier: q.tier, hasHarder: hasHarder(q) });
    const pool = chooseReplayPool({
      written: playable.filter((q) => !q.spare).map(item), spare: playable.filter((q) => q.spare).map(item),
      madeSeedsUsed: runRow?.n ?? 0, lastRunIds: runRow?.last ?? [], seed, limit: Math.max(plan.writtenKeys.length, 1),
    });
    keys = pool.ids; variant = pool.madeVariant;
    harder = new Set(pool.harder);
    typed = harder;
  } else if (mode === 'testout') typed = new Set(keys);
  /** The run's own questions for a seed; with `ex` the very run it lists, and `missing` when one of its ids can no longer be made. */
  const buildOwn = async (sd: number, ex: ResumeRow | undefined): Promise<{ own: PlayQuestion[]; missing: boolean }> => {
    const written = await playWritten(h, keys.map((k) => byKey.get(k)!).filter(Boolean), sd, { ...(typed ? { typed } : {}), ...(harder ? { harder } : {}) });
    let made: PlayQuestion[];
    let review: PlayQuestion[] = [];
    if (madeModel) {
      made = await madeForStep(h, b, sec, step, content, { seed: sd, mode, written: written.length, room: MAX_STEP_QUESTIONS - reviewCount - written.length, runs: runRow?.n ?? 0 });
      if (reviewCount > 0) review = await checkReview(h, b, sec, step, content, new Set([...written, ...made].map((q) => q.id)), reviewCount, sd);
    } else {
      made = await makeMany(makeContext(h, b, sec, step, content, mulberry32(seedFrom(sd, 1 + variant))), plan.fill);
      review = reviewCount > 0 && reviewSpec ? await reviewFill(h, badgeKey, sec, step, content, reviewCount, sd) : [];
    }
    const own = [...written, ...made, ...review];
    if (!ex?.ids) return { own, missing: false };
    const same = await sameRun(h, b, sec, content, own, ex.ids, sd);
    return { own: same, missing: same.length < ex.ids.length };
  };
  let built = await buildOwn(seed, exact);
  if (built.missing) {
    // A question of the stored run cannot be made now: nothing of the old run is kept.
    await forgetPlace();
    seed = freshSeed();
    built = await buildOwn(seed, undefined);
  }
  const own = built.own;

  const meta = { revision: content.revision, bible: h.translation(), version: b.def.version, ids: own.map((q) => q.id) };
  const finishBuild = (session: Session, skipped: boolean): StepRun => {
    return new StepRun(h, badgeKey, mode, sec, step, session, seed, meta, { resumed, skipped });
  };
  if (mode !== 'testout' && own.length < MIN_STEP_QUESTIONS) return finishBuild(new SetSession([]), true);
  if (mode === 'testout') {
    const set = testOutSet(own, seed);
    if (!set) throw new TestOutNotAllowedError('few');
    meta.ids = set.map((q) => q.id);
    // The day's try is used when it opens, not when it ends: leaving halfway does not give a free retry.
    await h.noteTestOut(badgeKey, sectionKeyName, stepKeyName, h.nowIso());
    return finishBuild(new SetSession(set), false);
  }
  const carry = mode === 'normal' ? await pickCarry(h, b, sec, step, content, own, seed, (restore ?? []).map(([id]) => id), exact?.carry) : [];
  const session = new StepSession({
    stepKey: stepKeyName, seed, own, carry, replay: mode === 'replay', ...(restore ? { restore } : {}),
    regenerate: (q, attempt, rng: Rng) => (q.form === 'blanks' ? regenerateBlanks(q, attempt, rng, new Lexicon(h.smallWords())) : null),
  });
  return finishBuild(session, false);
}

/**
 * Work out which steps of a section this language and Bible version cannot play: a step with fewer than 6
 * written questions is tried with its made ones. The result is remembered in `skippedKeys` by the caller.
 */
export async function probeSkippedSteps(h: RunHost, badgeKey: string, sec: SectionDef, content: SectionContent): Promise<void> {
  const b = h.badge(badgeKey);
  if (!b) return;
  // Collected here and applied only when the whole probe succeeded: a failed fetch must not skip steps.
  const add: string[] = [];
  const del: string[] = [];
  for (const step of sec.steps ?? []) {
    if (h.progress.steps.has(stepKey(badgeKey, sec.key, step.key))) continue;
    const written = content.questions.filter((q) => q.step === step.key && !q.spare && isPlayableWritten(q) && !!q.body);
    // Written questions need their shown verses too: count only those that can be made.
    const playable = written.length >= MIN_STEP_QUESTIONS ? written.length : (await playWritten(h, written, 1)).length;
    if (playable >= MIN_STEP_QUESTIONS) continue;
    if (isMadeSection(sec)) {
      const made = await madeForStep(h, b, sec, step, content, { seed: seedFrom(hashId(step.key), 9), mode: 'normal', written: playable, room: MAX_STEP_QUESTIONS - playable, runs: 0 });
      if (playable + made.length + (step.stage === 'check' ? CHECK_REVIEW : 0) < MIN_STEP_QUESTIONS) add.push(`${sec.key}/${step.key}`);
      else del.push(`${sec.key}/${step.key}`);
      continue;
    }
    const plan = planStep({ written: written.filter((q) => !!q.body), fill: step.fill.filter((f) => f.kind !== 'review') });
    const made = await makeMany(makeContext(h, b, sec, step, content, mulberry32(seedFrom(hashId(step.key), 9))), plan.fill);
    const review = step.stage === 'check' ? step.fill.filter((f) => f.kind === 'review').reduce((n, f) => n + f.count, 0) : 0;
    if (playable + made.length + review < MIN_STEP_QUESTIONS) add.push(`${sec.key}/${step.key}`);
    else del.push(`${sec.key}/${step.key}`);
  }
  const set = h.skippedKeys(badgeKey);
  for (const k of del) set.delete(k);
  for (const k of add) set.add(k);
}

/** The step a Continue button opens in a section: a half-finished one that can be continued, else the next one. */
export function continueStepOf(h: RunHost, badge: string, sec: SectionDef, content: SectionContent | null = null): { step: string; resume: boolean } | null {
  const open = (sec.steps ?? []).map((s) => s.key).filter((k) => !h.progress.steps.has(stepKey(badge, sec.key, k)));
  const r = sectionPlaces(h.progress, badge, sec.key, open).find(({ row }) => !content || placeInfo(h, sec, content, row).verdict !== 'restart');
  if (r) return { step: r.step, resume: true };
  const next = nextStepOf(badge, sec, h.progress, h.skippedKeys(badge));
  return next ? { step: next.key, resume: false } : null;
}
