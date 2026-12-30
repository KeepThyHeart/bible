/**
 * One step run as a state machine (design sections 3 and 4). Pure and seeded: the same inputs and
 * the same answers always give the same questions in the same order, so a reload can replay the
 * stored answers (`restore`) and continue exactly where the run stopped.
 *
 * Answers: `answer({ firstTry })` reports one presentation of a question. `firstTry: true` means
 * right with no wrong pick or word on the way; `false` means it was missed (a blanks verse with a
 * wrong word counts as missed). A miss returns the question later, reshuffled.
 *
 * Counter: `counter()` = { position, total, done }. `total` is fixed when the run opens: the step's own
 * questions plus its carry-ins (the mixed-in review questions). `position` is how many distinct questions
 * have been shown so far, including the current one when it is shown the first time; `done` how many
 * distinct questions were answered. Returns and "a few more" repeats move neither, so "7 of 13" and
 * the bar never go backwards and the total never grows.
 */
import type { PlayAnswer, PlayQuestion } from '../play';
import type { ResumeRow } from '../types';
import { mulberry32, seedFrom, shuffled, type Rng } from '../../Exercises/rng';
import { composeRun } from './composer';

export type StepPhase = 'main' | 'more' | 'done';

export const RETURN_GAP = 4; // other questions between a miss and its return
export const MAX_RETURNS = 2;
export const PASS_SHARE = 0.8;

export interface SessionOptions {
  stepKey: string;
  seed: number;
  own: PlayQuestion[];
  /** Questions missed in earlier steps of the section (up to three are used). */
  carry?: PlayQuestion[];
  /** A fresh version of a returning question (blanks: other words hidden). `attempt` is 1 or 2. */
  regenerate?: (q: PlayQuestion, attempt: number, rng: Rng) => PlayQuestion | null;
  /** Answers of an earlier run of the same session: the `done` list of a resume row. */
  restore?: Array<[string, 0 | 1]>;
  /** Free practice: nothing goes on the carry list. */
  replay?: boolean;
}

export interface Feedback { right: boolean; returnsLater: boolean }

export interface StepResult {
  /** Own questions right on the first try (first presentation only). */
  ownRight: number;
  /** Own questions shown at least once. */
  ownAsked: number;
  /** Whole percent, rounded down: ownRight / ownAsked. Returns, carry-ins and "a few more" never raise it. */
  score: number;
  perfect: boolean;
  /** Carry-in questions shown. */
  carryAnswered: string[];
  /** Missed on the first try, own and carry-in (empty in a replay): the new carry list. */
  missedIds: string[];
  /** Right on the first try, own and carry-in. */
  rightIds: string[];
}

export interface Snapshot { done: Array<[string, 0 | 1]>; position: number }

interface Entry { id: string; own: boolean; base: PlayQuestion; q: PlayQuestion; misses: number; seen: boolean; /** The remade question for the return, shown only once it comes up again (not while the miss is on screen). */ next?: PlayQuestion }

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
  private entries = new Map<string, Entry>();
  private order: Entry[] = []; // own entries in composed order
  private carried: Entry[] = []; // carry-in entries
  private queue: Entry[] = [];
  private cur: Entry | null = null;
  private answered = false;
  private _phase: StepPhase = 'main';
  private need: number;
  private rightOnce = new Set<string>();
  private first = new Map<string, boolean>();
  private done: Array<[string, 0 | 1]> = [];
  private ownInput: string[];

  constructor(o: SessionOptions) {
    this.stepKey = o.stepKey;
    this.seed = o.seed;
    this.replay = !!o.replay;
    this.regenerate = o.regenerate;
    this.ownInput = o.own.map((q) => q.id);
    const run = composeRun({ own: o.own, carry: o.carry, seed: o.seed });
    for (const it of run) {
      const e: Entry = { id: it.q.id, own: !it.carry, base: it.q, q: it.q, misses: 0, seen: false };
      this.entries.set(e.id, e);
      this.queue.push(e);
      if (e.own) this.order.push(e); else this.carried.push(e);
    }
    this.need = Math.ceil(PASS_SHARE * this.order.length);
    this.advance();
    for (const [id, v] of o.restore ?? []) this.replayAnswer(id, v === 1);
  }

  get phase(): StepPhase { return this._phase; }

  /** The question to show, or null when the step is done. */
  current(): PlayQuestion | null { return this.cur ? this.cur.q : null; }

  /** What the current question is: an own question, a carry-in, or one coming back. */
  info(): { own: boolean; returning: boolean; carry: boolean } | null {
    return this.cur ? { own: this.cur.own, returning: this.cur.misses > 0, carry: !this.cur.own } : null;
  }

  counter(): { position: number; total: number; done: number } {
    const seen = this.order.filter((e) => e.seen).length + this.carried.filter((e) => e.seen).length;
    return { position: seen + (this.cur && !this.cur.seen ? 1 : 0), total: this.order.length + this.carried.length, done: seen };
  }

  /** Own question ids in the order given, and the carry-in ids: stored so a resume rebuilds the same run. */
  runIds(): { ids: string[]; carry: string[] } { return { ids: this.ownInput.slice(), carry: this.carried.map((e) => e.id) }; }

  answer(a: PlayAnswer): Feedback {
    const e = this.cur;
    if (!e || this.answered) return { right: false, returnsLater: false };
    this.answered = true;
    const right = a.firstTry;
    if (!e.seen) this.first.set(e.id, right);
    e.seen = true;
    this.done.push([e.id, right ? 1 : 0]);
    if (right) {
      if (e.own) this.rightOnce.add(e.id);
      if (this._phase === 'more' && this.rightOnce.size >= this.need) this.queue = this.queue.filter((x) => x.misses > 0);
      return { right: true, returnsLater: false };
    }
    e.misses++;
    if (e.misses > MAX_RETURNS) return { right: false, returnsLater: false };
    e.next = this.refresh(e);
    this.queue.splice(Math.min(RETURN_GAP, this.queue.length), 0, e);
    return { right: false, returnsLater: true };
  }

  /** Moves on after an answer. Without an answer it does nothing. */
  next(): PlayQuestion | null {
    if (this.answered) this.advance();
    return this.current();
  }

  missedFirstTry(): string[] {
    if (this.replay) return [];
    return [...this.first].filter(([, ok]) => !ok).map(([id]) => id);
  }

  result(): StepResult {
    let ownRight = 0, ownAsked = 0;
    const carryAnswered: string[] = [], rightIds: string[] = [];
    for (const [id, ok] of this.first) {
      const e = this.entries.get(id)!;
      if (e.own) { ownAsked++; if (ok) ownRight++; } else carryAnswered.push(id);
      if (ok) rightIds.push(id);
    }
    const score = ownAsked === 0 ? 0 : Math.floor((100 * ownRight) / ownAsked);
    return {
      ownRight, ownAsked, score,
      perfect: ownAsked > 0 && ownAsked === this.order.length && ownRight === ownAsked,
      carryAnswered, missedIds: this.missedFirstTry(), rightIds,
    };
  }

  snapshot(): Snapshot { return { done: this.done.map(([id, v]) => [id, v] as [string, 0 | 1]), position: this.counter().position }; }

  /** The row to store after each answer. */
  toResumeRow(meta: { at: string; revision: number; bible: string; test?: true }): ResumeRow {
    const { ids, carry } = this.runIds();
    return {
      at: meta.at, step: this.stepKey, seed: this.seed, revision: meta.revision, bible: meta.bible, done: this.snapshot().done, ...(meta.test ? { test: true as const } : {}),
      ids, carry, total: this.counter().total,
    };
  }

  // ---------- internals ----------

  private refresh(e: Entry): PlayQuestion {
    const rng = mulberry32(seedFrom(this.seed, hashId(e.id), e.misses));
    const made = this.regenerate?.(e.base, e.misses, rng) ?? null;
    return made ?? reshuffle(e.base, rng);
  }

  private advance(): void {
    this.answered = false;
    if (this.queue.length === 0) {
      if (this.rightOnce.size >= this.need) { this.cur = null; this._phase = 'done'; return; }
      this._phase = 'more';
      const open = this.order.filter((e) => !this.rightOnce.has(e.id));
      for (const e of open) e.misses = 0;
      this.queue = open;
    }
    this.cur = this.queue.shift() ?? null;
    if (!this.cur) { this._phase = 'done'; return; }
    if (this.cur.next) { this.cur.q = this.cur.next; delete this.cur.next; }
  }

  private replayAnswer(id: string, right: boolean): void {
    if (this._phase === 'done') return;
    if (this.cur?.id !== id) {
      const at = this.queue.findIndex((e) => e.id === id);
      if (at < 0) return; // gone from the content: its answer is dropped
      const e = this.queue.splice(at, 1)[0]!;
      if (this.cur) this.queue.unshift(this.cur);
      this.cur = e;
      if (e.next) { e.q = e.next; delete e.next; }
    }
    this.answer({ firstTry: right });
    this.next();
  }
}

/** The carry list after a step: earlier carry-ins that were right on the first try leave it, new misses join. */
export function updateCarryList(prev: string[], r: StepResult): string[] {
  const gone = new Set(r.rightIds);
  const out = prev.filter((id) => !gone.has(id));
  for (const id of r.missedIds) if (!out.includes(id)) out.push(id);
  return out;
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
