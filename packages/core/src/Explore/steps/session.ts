/**
 * One step run as a state machine. Pure and seeded: the same inputs and the same answers always give the same
 * questions in the same order, so a reload can replay the stored answers (`restore`) and continue exactly where the
 * run stopped.
 *
 * Answers: `answer({ firstTry, studied? })` reports one presentation of a question. `firstTry: true` means right with no
 * wrong pick or word on the way; `false` means it was missed (a verse finished after a wrong letter counts as missed). A missed
 * question comes back later, reshuffled, until it is right. One answered with the Study sheet open (`studied`) counts as right
 * and comes back once. The run ends when every question was right.
 *
 * Counter: `counter()` = { position, total, done }. `total` is fixed when the run opens. `position` is how many distinct
 * questions have been shown so far, including the current one when it is shown the first time; `done` how many are
 * settled, which is when they do not come back: the bar fills at the real end and neither ever goes backwards.
 */
import type { PlayAnswer, PlayQuestion } from '../play';
import type { DoneList, ResumeRow } from '../types';
import { mulberry32, seedFrom, shuffled, type Rng } from '../../Exercises/rng';
import { composeRun } from './composer';
import { MIN_STEP_QUESTIONS } from './plan';

export type StepPhase = 'main' | 'done';

export const RETURN_GAP = 4; // other questions between a miss and its return

export interface SessionOptions {
  stepKey: string;
  seed: number;
  own: PlayQuestion[];
  /** Ask them in the order given. */
  keep?: boolean;
  /** A fresh version of a returning question (blanks: other words hidden). `attempt` counts from 1. */
  regenerate?: (q: PlayQuestion, attempt: number, rng: Rng) => PlayQuestion | null;
  /** Answers of an earlier run of the same session: the `done` list of a resume row. */
  restore?: DoneList;
  /** Free practice: no misses are reported. */
  replay?: boolean;
}

export interface Feedback { right: boolean; returnsLater: boolean }

export interface StepResult {
  /** Questions right on the first try (first presentation only). */
  ownRight: number;
  /** Questions shown at least once. */
  ownAsked: number;
  /** Whole percent, rounded down: ownRight / ownAsked. A question that comes back never raises it. */
  score: number;
  perfect: boolean;
  /** Missed on the first try (empty in a replay). */
  missedIds: string[];
  /** Right on the first try, without a look at the Study sheet: these count toward settling an older miss. */
  rightIds: string[];
}

export interface Snapshot { done: DoneList; position: number }

interface Entry { id: string; base: PlayQuestion; q: PlayQuestion; misses: number; seen: boolean; studied: boolean; /** Right, and not coming back. */ settled: boolean; /** The remade question for the return, shown only once it comes up again (not while the miss is on screen). */ next?: PlayQuestion }

function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return h;
}

/** Reshuffle choices of a returning choice question, with everything that belongs to each; other forms come back as they are. */
export function reshuffle(q: PlayQuestion, rng: Rng): PlayQuestion {
  if (q.form !== 'choice' || q.mode === 'typed' || q.choices.length < 2) return q;
  const order = shuffled(q.choices.map((_, i) => i), rng);
  return { ...q, choices: order.map((i) => q.choices[i]!), correct: order.indexOf(q.correct), ...(q.choicesRich ? { choicesRich: order.map((i) => q.choicesRich![i]!) } : {}), ...(q.choiceRefs ? { choiceRefs: order.map((i) => q.choiceRefs![i]!) } : {}) };
}

export class StepSession {
  readonly stepKey: string;
  readonly replay: boolean;
  private seed: number;
  private regenerate?: SessionOptions['regenerate'];
  private entries: Entry[];
  private queue: Entry[];
  private cur: Entry | null = null;
  private answered = false;
  private first = new Map<string, boolean>();
  /** Right at first after a look at the Study sheet, and wrong when it came back. */
  private late = new Set<string>();
  private done: DoneList = [];
  private ownInput: string[];

  constructor(o: SessionOptions) {
    this.stepKey = o.stepKey;
    this.seed = o.seed;
    this.replay = !!o.replay;
    this.regenerate = o.regenerate;
    this.ownInput = o.own.map((q) => q.id);
    this.entries = composeRun({ own: o.own, seed: o.seed, keep: o.keep }).map((q) => ({ id: q.id, base: q, q, misses: 0, seen: false, studied: false, settled: false }));
    this.queue = this.entries.slice();
    this.advance();
    for (const [id, v] of o.restore ?? []) this.replayAnswer(id, v);
  }

  get phase(): StepPhase { return this.cur ? 'main' : 'done'; }

  /** The question to show, or null when the step is done. */
  current(): PlayQuestion | null { return this.cur ? this.cur.q : null; }

  /** `returning`: the current question was shown before in this run. */
  info(): { returning: boolean } | null { return this.cur ? { returning: this.cur.misses > 0 || this.cur.studied } : null; }

  counter(): { position: number; total: number; done: number } {
    const seen = this.entries.filter((e) => e.seen).length;
    return { position: seen + (this.cur && !this.cur.seen ? 1 : 0), total: this.entries.length, done: this.entries.filter((e) => e.settled).length };
  }

  /** Question ids in the order given: stored so a resume rebuilds the same run. */
  runIds(): string[] { return this.ownInput.slice(); }

  answer(a: PlayAnswer): Feedback {
    const e = this.cur;
    if (!e || this.answered) return { right: false, returnsLater: false };
    this.answered = true;
    const right = a.firstTry;
    const again = right && !!a.studied && !e.studied;
    if (!e.seen) this.first.set(e.id, right);
    e.seen = true;
    this.done.push([e.id, right ? (again ? 2 : 1) : 0]);
    if (right && !again) { e.settled = true; return { right: true, returnsLater: false }; }
    if (again) e.studied = true;
    else { e.misses++; if (this.first.get(e.id)) this.late.add(e.id); }
    e.next = this.refresh(e);
    this.queue.splice(Math.min(RETURN_GAP, this.queue.length), 0, e);
    return { right, returnsLater: true };
  }

  /** Moves on after an answer. Without an answer it does nothing. */
  next(): PlayQuestion | null {
    if (this.answered) this.advance();
    return this.current();
  }

  missedFirstTry(): string[] {
    if (this.replay) return [];
    return [...this.first].filter(([id, ok]) => !ok || this.late.has(id)).map(([id]) => id);
  }

  result(): StepResult {
    const ownAsked = this.first.size;
    const ownRight = [...this.first.values()].filter(Boolean).length;
    const studied = new Set(this.entries.filter((e) => e.studied).map((e) => e.id));
    const rightIds = [...this.first].filter(([id, ok]) => ok && !studied.has(id)).map(([id]) => id);
    return {
      ownRight, ownAsked, score: ownAsked === 0 ? 0 : Math.floor((100 * ownRight) / ownAsked),
      perfect: ownAsked > 0 && ownAsked === this.entries.length && ownRight === ownAsked,
      missedIds: this.missedFirstTry(), rightIds,
    };
  }

  snapshot(): Snapshot { return { done: this.done.map(([id, v]) => [id, v] as DoneList[number]), position: this.counter().position }; }

  /** The row to store after each answer. */
  toResumeRow(meta: { at: string; revision: number; bible: string; test?: true }): ResumeRow {
    return {
      at: meta.at, step: this.stepKey, seed: this.seed, revision: meta.revision, bible: meta.bible, done: this.snapshot().done, ...(meta.test ? { test: true as const } : {}),
      ids: this.runIds(), total: this.counter().total,
    };
  }

  // ---------- internals ----------

  private refresh(e: Entry): PlayQuestion {
    const rng = mulberry32(seedFrom(this.seed, hashId(e.id), e.misses + (e.studied ? 97 : 0)));
    const made = this.regenerate?.(e.base, Math.max(1, e.misses), rng) ?? null;
    return made ?? reshuffle(e.base, rng);
  }

  private advance(): void {
    this.answered = false;
    this.cur = this.queue.shift() ?? null;
    if (this.cur?.next) { this.cur.q = this.cur.next; delete this.cur.next; }
  }

  private replayAnswer(id: string, v: 0 | 1 | 2): void {
    if (!this.cur) return;
    if (this.cur.id !== id) {
      const at = this.queue.findIndex((e) => e.id === id);
      if (at < 0) return; // gone from the content: its answer is dropped
      const e = this.queue.splice(at, 1)[0]!;
      this.queue.unshift(this.cur);
      this.cur = e;
      if (e.next) { e.q = e.next; delete e.next; }
    }
    this.answer({ firstTry: v !== 0, ...(v === 2 ? { studied: true } : {}) });
    this.next();
  }
}

/**
 * A half-finished step after the content changed: the questions that can still be asked, with their answers, as if the run had been
 * made of them. The same row when nothing changed, when it has no list of its questions, or when too little is left.
 */
export function rowForContent<R extends Pick<ResumeRow, 'revision' | 'done'> & { ids?: string[]; total?: number }>(row: R, now: { revision: number; writtenIds: Iterable<string>; madeOk?: (id: string) => boolean }): R {
  if (row.revision === now.revision || !row.ids?.length) return row;
  const have = new Set(now.writtenIds), ok = (id: string) => (id.includes('.') ? !now.madeOk || now.madeOk(id) : have.has(id));
  const ids = row.ids.filter(ok), done = row.done.filter(([id]) => ok(id));
  return ids.length < MIN_STEP_QUESTIONS || done.length === 0 ? row : { ...row, ids, done, total: ids.length, revision: now.revision };
}

export type ResumeVerdict = 'resume' | 'remake-made' | 'restart';

/**
 * Can a stored half-finished step be continued? Written ids look like 'q058'; made ids contain a dot. The content revision
 * changed, a written question is gone, or a stored made id can no longer be made (`madeOk`: its maker is gone): restart,
 * a fresh run with nothing taken from the old one. Only the Bible version changed: keep the written results and make the
 * made questions anew. Otherwise resume as it was.
 */
export function resumeCompat(row: Pick<ResumeRow, 'revision' | 'bible' | 'done'> & { ids?: readonly string[] }, now: { revision: number; bible: string; writtenIds: Iterable<string>; madeOk?: (id: string) => boolean }): ResumeVerdict {
  const have = new Set(now.writtenIds);
  const ids = [...new Set([...(row.ids ?? []), ...row.done.map(([id]) => id)])];
  if (row.revision !== now.revision) return 'restart';
  if (ids.some((id) => (id.includes('.') ? now.madeOk && !now.madeOk(id) : !have.has(id)))) return 'restart';
  if (row.bible !== now.bible) return 'remake-made';
  return 'resume';
}
