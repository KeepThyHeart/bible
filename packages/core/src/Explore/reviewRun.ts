/**
 * Section reviews and badge stages (design section 5).
 *
 *  - `ReviewRun`: one section review (1, 2 or 3). Questions drawn from the section's pool, missed ones first.
 *    A miss returns at the end; the review is done when each question has been right once. It cannot be failed.
 *    `ReviewSitting`: several due reviews taken one after the other.
 *  - `StageRun`: one try of a badge review stage or star review. Each question is asked once; blocks of about
 *    12 can be left between at any time (a `resume` row follows every answer). 80% right on the first try and
 *    no section under 60% passes. A try that does not pass stores the weak sections; the next one asks only those.
 *    Passing the last stage stores the award.
 */
import { mulberry32, seedFrom, shuffled } from '../Exercises/rng';
import type { ExploreBadge, SectionContent } from './content';
import { Lexicon, regenerateBlanks } from './make';
import { sectionReviewsDue, stageAfterTry, stageStatus, tryOpensDay } from './pacing';
import type { StagePart, StageState } from './pacing';
import type { PlayAnswer, PlayQuestion } from './play';
import { nextLevel, summarize } from './rules';
import { Once, drawSectionQuestions, questionsFor, seedOfSection, writeOpts } from './runSupport';
import { drawMadeReview, drawMadeStage, isMadeSection, questionsByIds } from './madeRun';
import type { RunHost } from './runSupport';
import type { Feedback } from './steps';
import { reshuffle } from './steps/session';
import { hashId } from './stages';
import { sectionKey, stageKey } from './types';
import type { AwardRow, DoneList, SectionDef } from './types';

export const STAGE_BLOCK_SIZE = 12;
export const WEAK_PART_MIN = 8;
const DEFAULT_REVIEW_MINUTES = 5;

/** A section review that cannot be taken now. */
export class ReviewNotDueError extends Error {
  constructor(readonly state: string, readonly dueDay?: number) { super(`Review not due: ${state}`); }
}
/** A stage that cannot be taken now. `reason` as in `stageStatus`; `opensDay` when it is only a matter of waiting. */
export class StageNotOpenError extends Error {
  constructor(readonly state: StageState | 'unknown', readonly reason?: string, readonly opensDay?: number) { super(`Stage not open: ${state}`); }
}

// ---------- section reviews ----------

interface QEntry { id: string; base: PlayQuestion; q: PlayQuestion; misses: number; /** The remade question for the return: shown when it comes up again, not while the miss is on screen. */ next?: PlayQuestion }

export interface ReviewOutcome { right: number; asked: number; score: number }

export class ReviewRun {
  private queue: QEntry[];
  private cur: QEntry | null = null;
  private answered = false;
  private readonly first = new Map<string, boolean>();
  private readonly rightOnce = new Set<string>();
  private finishing: Promise<ReviewOutcome> | null = null;
  readonly total: number;

  /** @internal Use `ExploreController.openSectionReview`. */
  constructor(
    private readonly host: RunHost, readonly badge: string, readonly section: string, readonly n: 1 | 2 | 3, readonly minutes: number,
    questions: PlayQuestion[], private readonly seed: number,
  ) {
    this.queue = questions.map((q) => ({ id: q.id, base: q, q, misses: 0 }));
    this.total = this.queue.length;
    this.cur = this.queue.shift() ?? null;
  }

  get phase(): 'main' | 'done' { return this.cur ? 'main' : 'done'; }
  get finished(): boolean { return !this.cur; }
  current(): PlayQuestion | null { return this.cur?.q ?? null; }
  /** Questions right at least once, and the total. */
  counter(): { position: number; total: number } { return { position: Math.min(this.total, this.rightOnce.size + (this.cur ? 1 : 0)), total: this.total }; }
  /** Still to answer, counting returns. */
  remaining(): number { return this.queue.length + (this.cur ? 1 : 0); }

  answer(a: PlayAnswer): Feedback {
    const e = this.cur;
    if (!e || this.answered) return { right: false, returnsLater: false };
    this.answered = true;
    if (!this.first.has(e.id)) this.first.set(e.id, a.firstTry);
    if (a.firstTry) { this.rightOnce.add(e.id); return { right: true, returnsLater: false }; }
    e.misses++;
    const rng = mulberry32(seedFrom(this.seed, hashId(e.id), e.misses));
    e.next = (e.base.form === 'blanks' ? regenerateBlanks(e.base, e.misses, rng, new Lexicon(this.host.smallWords())) : null) ?? reshuffle(e.base, rng);
    this.queue.push(e);
    return { right: false, returnsLater: true };
  }

  next(): PlayQuestion | null {
    if (this.answered) {
      this.cur = this.queue.shift() ?? null; this.answered = false;
      if (this.cur?.next) { this.cur.q = this.cur.next; delete this.cur.next; }
    }
    return this.current();
  }

  result(): ReviewOutcome {
    const right = [...this.first.values()].filter(Boolean).length;
    return { right, asked: this.total, score: this.total ? Math.floor((100 * right) / this.total) : 0 };
  }

  /** Store the review and the misses. Needs a finished review. */
  finish(): Promise<ReviewOutcome> {
    // A failed save is not remembered: "Try again" runs the rest, and what was written is not written twice.
    return (this.finishing ??= this.doFinish().catch((e) => { this.finishing = null; throw e; }));
  }
  private readonly once = new Once();

  private async doFinish(): Promise<ReviewOutcome> {
    if (!this.finished) throw new Error('The review is not finished');
    const h = this.host;
    const b = h.badge(this.badge)!;
    const wo = writeOpts(h);
    const r = this.result();
    await this.once.run('review', () => h.store.addReview(this.badge, this.section, this.n, { right: r.right, asked: r.asked }, b.def.version, wo));
    for (const [id, ok] of this.first) {
      // The review asked a miss again until it was right.
      if (!ok) await this.once.run(`miss:${id}`, () => h.store.setMiss(this.badge, this.section, id, 'mended', wo));
      else if (h.progress.misses.has(`${this.badge}/${this.section}/${id}`)) await this.once.run(`miss:${id}`, () => h.store.setMiss(this.badge, this.section, id, 'right', wo));
    }
    await h.refresh();
    await h.workOnIfOff(this.badge);
    return r;
  }
}

export interface DueReview { badge: string; section: string; n: 1 | 2 | 3; minutes: number; dueDay: number }

/** Every review that can be taken now, over all badges that still have a level to earn, the oldest due first. */
export function dueReviews(h: RunHost & { badges: ExploreBadge[] }): DueReview[] {
  const out: DueReview[] = [];
  const now = h.nowIso();
  for (const b of h.badges) {
    if (!nextLevel(b.def, h.progress)) continue;
    const ov = sectionReviewsDue(b.def, h.progress, now, h.testing, h.tz);
    for (const s of ov.sections) {
      const due = s.reviews.find((r) => r.state === 'due');
      const sec = b.def.sections.find((x) => x.key === s.section);
      if (due && sec) out.push({ badge: b.def.key, section: s.section, n: due.n, minutes: sec.reviewMinutes ?? DEFAULT_REVIEW_MINUTES, dueDay: due.dueDay });
    }
  }
  return out.sort((a, c) => a.dueDay - c.dueDay || (a.badge + a.section < c.badge + c.section ? -1 : 1));
}

export async function openReviewRun(h: RunHost, badgeKey: string, sectionKeyName: string, n?: 1 | 2 | 3): Promise<ReviewRun> {
  const b = h.badge(badgeKey);
  const sec = b?.def.sections.find((s) => s.key === sectionKeyName);
  if (!b || !sec) throw new Error(`Unknown section ${badgeKey}/${sectionKeyName}`);
  const entry = sectionReviewsDue(b.def, h.progress, h.nowIso(), h.testing, h.tz).sections.find((s) => s.section === sectionKeyName);
  const target = entry?.reviews.find((r) => (n ? r.n === n : r.state === 'due'));
  if (!target || target.state !== 'due') throw new ReviewNotDueError(target?.state ?? 'none', target?.dueDay);
  const content = await h.sectionContent(badgeKey, sectionKeyName);
  if (!content) throw new Error('This section is not available.');
  const minutes = sec.reviewMinutes ?? DEFAULT_REVIEW_MINUTES;
  const seed = seedFrom(seedOfSection(badgeKey, sectionKeyName), target.n);
  const help = target.n === 1 ? 'bank' : target.n === 2 ? 'letters' : 'none';
  const qs = isMadeSection(sec)
    ? await drawMadeReview(h, b, sec, content, { count: questionsFor(minutes), minutes, help: 'more', seed, reviewNo: target.n, harderFirst: true })
    : await drawSectionQuestions(h, b, sec, content, { count: questionsFor(minutes), madeShare: 0.25, help, seed, reviewNo: target.n, harderFirst: target.n > 1 });
  if (qs.length === 0) throw new Error('No questions can be made for this review.');
  return new ReviewRun(h, badgeKey, sectionKeyName, target.n, minutes, qs, seed);
}

/** Several due reviews, one after the other. `next()` opens the next one (the first on the first call). */
export class ReviewSitting {
  private i = -1;
  run: ReviewRun | null = null;
  constructor(private readonly host: RunHost, readonly items: DueReview[]) {}
  get total(): number { return this.items.length; }
  /** Index of the review in play, 0-based; -1 before the first. */
  get index(): number { return this.i; }
  get minutes(): number { return this.items.reduce((a, r) => a + r.minutes, 0); }
  get done(): boolean { return this.i >= this.items.length - 1 && (this.run?.finished ?? false); }
  async next(): Promise<ReviewRun | null> {
    while (this.i + 1 < this.items.length) {
      const it = this.items[++this.i]!;
      try {
        this.run = await openReviewRun(this.host, it.badge, it.section, it.n);
        return this.run;
      } catch (e) {
        if (!(e instanceof ReviewNotDueError)) throw e;
      }
    }
    this.run = null;
    return null;
  }
}

// ---------- badge stages ----------

export interface StageOutcome {
  /** The stage is passed (this try, with the parts that were right before). */
  passed: boolean;
  /** This try. */
  right: number;
  asked: number;
  percent: number;
  /** Sections still under 80%. */
  weak: string[];
  parts: StagePart[];
  /** The day (see `dayStartMs`) the weak sections come back, when not passed. */
  weakOpensDay?: number;
  /** The last stage was passed: the award stored. */
  award: AwardRow | null;
  /** A practise run: nothing was stored. */
  practise: boolean;
}

interface StageQ { q: PlayQuestion; section: string; id: string }

export class StageRun {
  private i = 0;
  private answeredNow = false;
  private readonly answers: Array<{ id: string; section: string; right: boolean }> = [];
  private chain: Promise<void> = Promise.resolve();
  private finishing: Promise<StageOutcome> | null = null;
  readonly total: number;

  /** @internal Use `ExploreController.openStage`. */
  constructor(
    private readonly host: RunHost, readonly badge: string, readonly level: number, readonly stage: number,
    readonly mix: 'sections' | 'mixed' | 'book' | 'star', readonly minutes: number, readonly sections: string[],
    private readonly qs: StageQ[], readonly seed: number, readonly practise: boolean, readonly resumed: boolean,
    restore: DoneList = [],
  ) {
    this.total = qs.length;
    for (const [id, v] of restore) {
      const cur = this.qs[this.i];
      if (!cur || cur.id !== id) break;
      this.answers.push({ id, section: cur.section, right: v === 1 });
      this.i++;
    }
  }

  get phase(): 'main' | 'done' { return this.i >= this.total ? 'done' : 'main'; }
  get finished(): boolean { return this.i >= this.total; }
  current(): PlayQuestion | null { return this.qs[this.i]?.q ?? null; }
  /** The section the current question is about. */
  currentSection(): string | null { return this.qs[this.i]?.section ?? null; }
  counter(): { position: number; total: number } { return { position: Math.min(this.total, this.i + 1), total: this.total }; }
  /** The block in play: `n` of `of`, the position in it and its size. `canLeave`: a block was just completed. */
  block(): { n: number; of: number; position: number; size: number; canLeave: boolean } {
    const of = Math.max(1, Math.ceil(this.total / STAGE_BLOCK_SIZE));
    const n = Math.min(of, Math.floor(this.i / STAGE_BLOCK_SIZE) + 1);
    const size = Math.min(STAGE_BLOCK_SIZE, this.total - (n - 1) * STAGE_BLOCK_SIZE);
    return { n, of, position: this.i - (n - 1) * STAGE_BLOCK_SIZE + (this.finished ? 0 : 1), size, canLeave: this.i > 0 && this.i % STAGE_BLOCK_SIZE === 0 && !this.finished };
  }

  answer(a: PlayAnswer): Feedback {
    const cur = this.qs[this.i];
    if (!cur || this.answeredNow) return { right: false, returnsLater: false };
    this.answeredNow = true;
    this.answers.push({ id: cur.id, section: cur.section, right: a.firstTry });
    if (!this.practise) this.queueResume();
    return { right: a.firstTry, returnsLater: false };
  }
  next(): PlayQuestion | null {
    if (this.answeredNow) { this.i++; this.answeredNow = false; }
    return this.current();
  }
  settled(): Promise<void> { return this.chain; }

  private get where(): string { return `${this.level}/${this.stage}`; }

  private queueResume(): void {
    const h = this.host;
    const b = h.badge(this.badge)!;
    const row = { step: `stage:${this.where}`, seed: this.seed, revision: b.def.version, bible: h.translation(), done: this.answers.map((x) => [x.id, x.right ? 1 : 0] as [string, 0 | 1]), ids: this.qs.map((x) => x.id) };
    h.progress.resume.set(`${this.badge}/${this.where}`, { ...row, at: h.nowIso(), ...(h.testing ? { test: true as const } : {}) });
    this.chain = this.chain.then(() => h.store.saveResume(this.badge, this.where, row, writeOpts(h))).catch(() => { /* best effort */ });
  }

  parts(): StagePart[] {
    const by = new Map<string, StagePart>();
    for (const x of this.answers) {
      const p = by.get(x.section) ?? { section: x.section, right: 0, asked: 0 };
      p.asked++; if (x.right) p.right++;
      by.set(x.section, p);
    }
    return [...by.values()];
  }

  finish(): Promise<StageOutcome> {
    return (this.finishing ??= this.doFinish().catch((e) => { this.finishing = null; throw e; }));
  }
  private readonly once = new Once();

  private async doFinish(): Promise<StageOutcome> {
    await this.settled();
    if (!this.finished) throw new Error('The stage is not finished');
    const h = this.host;
    const b = h.badge(this.badge)!;
    const def = b.def;
    const lvl = def.levels.find((l) => l.level === this.level)!;
    const parts = this.parts();
    const right = parts.reduce((a, p) => a + p.right, 0);
    const asked = parts.reduce((a, p) => a + p.asked, 0);
    const percent = asked ? Math.floor((100 * right) / asked) : 0;
    const prev = h.progress.tries.get(stageKey(this.badge, this.level, this.stage));
    const res = stageAfterTry(prev && prev.weak.length ? { weak: prev.weak, scores: prev.scores } : undefined, parts);
    const out: StageOutcome = { passed: res.passed, right, asked, percent, weak: res.weak, parts, award: null, practise: this.practise };
    if (this.practise) return out;
    const wo = writeOpts(h);
    // Misses first: a failed save later leaves the questions marked, not unmarked.
    for (const x of this.answers) {
      const q = this.qs.find((s) => s.id === x.id)!;
      if (q.q.id.includes(':')) continue; // lines of several sections: no section can ask them again
      if (!x.right) await this.once.run(`miss:${x.section}/${q.q.id}`, () => h.store.setMiss(this.badge, x.section, q.q.id, 'wrong', wo));
      else if (h.progress.misses.has(`${this.badge}/${x.section}/${q.q.id}`)) await this.once.run(`miss:${x.section}/${q.q.id}`, () => h.store.setMiss(this.badge, x.section, q.q.id, 'right', wo));
    }
    if (res.passed) {
      const scores = Object.entries(res.scores);
      const result = {
        right: scores.reduce((a, [, s]) => a + s[0], 0), asked: scores.reduce((a, [, s]) => a + s[1], 0), sections: scores.map(([k]) => k),
      };
      const stages = [...(lvl.stages ?? [])].sort((a, c) => a.stage - c.stage);
      const last = stages.length > 0 && stages[stages.length - 1]!.stage === this.stage;
      if (last) {
        // The last stage and the award go in one write: nothing can leave the stage passed without its award.
        const award = await this.once.run('stage+award', () => h.store.addStageAndAward(this.badge, this.level, this.stage, result, def.version, wo, (row) => {
          const rows = stages.map((s) => (s.stage === this.stage ? row : h.progress.stages.get(stageKey(this.badge, this.level, s.stage)))).filter((r): r is NonNullable<typeof r> => !!r);
          return awardFromStages(rows, def.version, wo.at, !!row.test || rows.some((r) => r.test));
        }));
        await h.store.deleteTry(this.badge, this.level, this.stage);
        await h.store.deleteResume(this.badge, this.where);
        h.progress.resume.delete(`${this.badge}/${this.where}`);
        await h.refresh();
        out.award = award ?? h.progress.awards.get(`${this.badge}/${this.level}`) ?? null;
      } else {
        await this.once.run('stage', () => h.store.addStage(this.badge, this.level, this.stage, result, def.version, wo));
        await h.store.deleteTry(this.badge, this.level, this.stage);
        await h.store.deleteResume(this.badge, this.where);
        h.progress.resume.delete(`${this.badge}/${this.where}`);
        await h.refresh();
        await h.workOnIfOff(this.badge);
      }
    } else {
      await h.store.saveTry(this.badge, this.level, this.stage, { weak: res.weak, scores: res.scores }, wo);
      await h.store.deleteResume(this.badge, this.where);
      h.progress.resume.delete(`${this.badge}/${this.where}`);
      out.weakOpensDay = tryOpensDay(wo.at, h.tz);
      await h.refresh();
      await h.workOnIfOff(this.badge);
    }
    return out;
  }
}

/** Sections a stage covers: finished sections with steps (the level's sections), in order. */
function stageSections(h: RunHost, b: ExploreBadge, needsReviews: number): SectionDef[] {
  const sum = summarize(b.def, h.progress, { needsReviews, skipped: h.skippedKeys(b.def.key) });
  return [...b.def.sections].filter((s) => s.steps?.length && sum.sections.get(s.key)?.state === 'done').sort((a, c) => a.sortOrder - c.sortOrder);
}

export async function openStageRun(h: RunHost, badgeKey: string, level: number, stage: number, o: { practise?: boolean } = {}): Promise<StageRun> {
  const b = h.badge(badgeKey);
  const lvl = b?.def.levels.find((l) => l.level === level);
  if (!b || !lvl) throw new Error(`Unknown level ${badgeKey}/${level}`);
  const st = stageStatus(b.def, lvl, h.progress, h.nowIso(), h.testing, h.tz, h.skippedKeys(badgeKey)).find((s) => s.stage === stage);
  if (!st) throw new StageNotOpenError('unknown');
  if (st.state !== 'open') throw new StageNotOpenError(st.state, st.reason, st.opensDay);
  const practise = !!o.practise;
  const tr = h.progress.tries.get(stageKey(badgeKey, level, stage));
  const weakOnly = tr && tr.weak.length > 0 ? new Set(tr.weak) : null;
  if (weakOnly && st.weakOpensDay !== undefined && !practise) throw new StageNotOpenError('waiting', 'weak', st.weakOpensDay);

  const all = stageSections(h, b, st.def.needsReviews);
  const chosen = weakOnly ? all.filter((s) => weakOnly.has(s.key)) : all;
  const N = questionsFor(st.def.minutes);
  const lastAward = Math.max(-Infinity, ...[...h.progress.awards].filter(([k]) => k.startsWith(`${badgeKey}/`)).map(([, r]) => Date.parse(r.at)));
  const doneAt = (s: SectionDef) => Date.parse(h.progress.sections.get(sectionKey(badgeKey, s.key))?.at ?? '');
  const isNew = (s: SectionDef) => doneAt(s) > lastAward;
  const newOnes = st.def.mix === 'star' && !weakOnly ? chosen.filter(isNew) : [];
  const split = st.def.mix === 'star' && !weakOnly && newOnes.length > 0 && newOnes.length < chosen.length;
  const countFor = (s: SectionDef): number => {
    if (weakOnly) return Math.max(WEAK_PART_MIN, Math.ceil(N / Math.max(1, all.length)));
    if (!split) return Math.max(1, Math.ceil(N / Math.max(1, chosen.length)));
    const group = isNew(s) ? newOnes.length : chosen.length - newOnes.length;
    return Math.max(1, Math.ceil(N / 2 / group));
  };

  // The seed: a half-finished try keeps its own.
  const where = `${level}/${stage}`;
  const row = h.progress.resume.get(`${badgeKey}/${where}`);
  const resumeOk = !!row && row.step === `stage:${where}` && row.revision === b.def.version && !practise;
  const seed = (resumeOk ? row!.seed : seedFrom(h.newSeed(), hashId(`${badgeKey}/${where}`), tr ? 1 : 0)) >>> 0;
  const reviewNo = (((stage - 1) % 3) + 1) as 1 | 2 | 3;
  const per = new Map<string, StageQ[]>();
  if (chosen.length > 0 && chosen.every(isMadeSection)) {
    // A try left part-way asks the very questions it began with: what was missed since then would draw others.
    if (resumeOk && row!.ids?.length) {
      const same = await stageByIds(h, b, chosen, row!.ids, seed);
      if (same) return new StageRun(h, badgeKey, level, stage, st.def.mix, st.def.minutes, [...new Set(same.map((x) => x.section))], same, seed, practise, row!.done.length > 0, row!.done);
    }
    // The app-made content model: one call draws the whole stage over the chosen sections.
    // Several stages share a level's content out between them; a single one draws from all of it.
    const part = (lvl.stages?.length ?? 0) > 1 ? ((reviewNo - 1) as 0 | 1 | 2) : undefined;
    const draw = (secs: SectionDef[], count: number, k: number) => drawMadeStage(h, b, secs, { mix: st.def.mix, minutes: st.def.minutes, help: st.def.help, count, seed: seedFrom(seed, 0x57a9, k), ...(part !== undefined ? { part } : {}) });
    let drawn: Array<{ q: PlayQuestion; section: string }>;
    if (weakOnly) drawn = await draw(chosen, Math.max(WEAK_PART_MIN * chosen.length, Math.ceil((N * chosen.length) / Math.max(1, all.length))), 0);
    else if (split) drawn = [...await draw(newOnes, Math.ceil(N / 2), 1), ...await draw(chosen.filter((s) => !newOnes.includes(s)), Math.floor(N / 2), 2)];
    else drawn = await draw(chosen, N, 0);
    const seen = new Set<string>();
    const rows = drawn.filter((d) => { const id = `${d.section}/${d.q.id}`; if (seen.has(id)) return false; seen.add(id); return true; }).map((d) => ({ q: d.q, section: d.section, id: `${d.section}/${d.q.id}` }));
    const ordered = split || st.def.mix === 'mixed' || st.def.mix === 'star' ? shuffled(rows, mulberry32(seedFrom(seed, 3))) : rows;
    if (ordered.length === 0) throw new Error('No questions can be made for this stage.');
    return new StageRun(h, badgeKey, level, stage, st.def.mix, st.def.minutes, [...new Set(ordered.map((x) => x.section))], ordered, seed, practise, false);
  }
  for (const s of chosen) {
    const content: SectionContent | null = await h.sectionContent(badgeKey, s.key);
    if (!content) continue;
    const count = countFor(s);
    const qs = await drawSectionQuestions(h, b, s, content, {
      count, madeShare: 0.3, help: st.def.help, seed: seedFrom(seed, hashId(s.key)), reviewNo,
      ...(st.def.mix === 'book' ? { placeCount: Math.floor(count * 0.2) } : {}), harderFirst: st.def.mix === 'star' || st.def.mix === 'book',
    });
    per.set(s.key, qs.map((q) => ({ q, section: s.key, id: `${s.key}/${q.id}` })));
  }
  const rng = mulberry32(seedFrom(seed, 3));
  let ordered: StageQ[];
  if (st.def.mix === 'sections') ordered = [...per.values()].flat();
  else if (st.def.mix === 'book') {
    // Across the book: one question from each section in turn.
    const lists = [...per.values()].map((l) => l.slice());
    ordered = [];
    while (lists.some((l) => l.length > 0)) for (const l of lists) { const x = l.shift(); if (x) ordered.push(x); }
  } else ordered = shuffled([...per.values()].flat(), rng);
  if (ordered.length === 0) throw new Error('No questions can be made for this stage.');
  return new StageRun(h, badgeKey, level, stage, st.def.mix, st.def.minutes, [...per.keys()], ordered, seed, practise, resumeOk && row!.done.length > 0, resumeOk ? row!.done : []);
}

/** The questions of a stored try by their ids (`section/question`), in order; null when one of them cannot be made now. */
async function stageByIds(h: RunHost, b: ExploreBadge, sections: readonly SectionDef[], ids: readonly string[], seed: number): Promise<StageQ[] | null> {
  const made = new Map<string, StageQ>();
  for (const s of sections) {
    const own = ids.filter((id) => id.startsWith(`${s.key}/`)).map((id) => id.slice(s.key.length + 1));
    const content = own.length ? await h.sectionContent(b.def.key, s.key) : null;
    if (!content) continue;
    for (const q of await questionsByIds(h, b, s, content, own, seedFrom(seed, 6))) made.set(`${s.key}/${q.id}`, { q, section: s.key, id: `${s.key}/${q.id}` });
  }
  const out = ids.map((id) => made.get(id));
  return out.every((x): x is StageQ => !!x) ? out : null;
}

/** The award of a level, from its passed stage rows (every stage of the level, in order). */
export function awardFromStages(rows: Array<{ right: number; asked: number; sections: string[] }>, version: number, at: string, test: boolean): AwardRow {
  const totalRight = rows.reduce((a, r) => a + r.right, 0);
  const totalAsked = rows.reduce((a, r) => a + r.asked, 0);
  return {
    at, version, sections: [...new Set(rows.flatMap((r) => r.sections))], score: totalRight, questions: totalAsked,
    pass: Math.ceil(0.8 * totalAsked), stages: rows.map((r) => ({ right: r.right, asked: r.asked })), ...(test ? { test: true as const } : {}),
  };
}
