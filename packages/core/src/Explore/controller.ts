/**
 * The Explore controller: everything the UI needs behind one object (spec sections 5, 7 and 8). It
 * holds the loaded badges, the validated progress and the settings, writes at once through the
 * store, and hands out section flows, warm-ups and final reviews. No DOM, no storage details.
 */
import type { Rng } from '../Exercises/rng';
import { mulberry32 } from '../Exercises/rng';
import type { ExploreBadge } from './content';
import { makeExploreItem } from './generators';
import type { ExploreItem, ExploreTextPort, GenResult } from './generators';
import { awardFor, planReview, scoreReview } from './review';
import type { ReviewPlan, ReviewResult } from './review';
import { badgeAction, nextLevel, playableActivities, readyLevel, sectionStatus } from './rules';
import type { BadgeAction } from './rules';
import type { ExploreProgressStore } from './store';
import { activityKey, awardKey, emptyProgress, isKnownKind, sectionKey } from './types';
import type { ActivityDef, AwardRow, ExploreProgress, ExploreSettings, LevelNo, SectionDef } from './types';
import { homeLists } from './workingOn';
import type { HomeLists } from './workingOn';

export interface ExploreDeps {
  /** Badges of every installed module with tour strings in `lang`. */
  loadBadges(lang: string): Promise<ExploreBadge[]>;
  store: ExploreProgressStore;
  text: ExploreTextPort;
  bookName(book: number): string;
  /** The Bible version the reader is on ("Same as Bible"). */
  readerBible(): string;
  rng?: () => Rng;
  now?: () => string;
}

export type ExploreLoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface SectionFlow {
  badge: string;
  section: SectionDef;
  /** Playable activities, in order. */
  activities: ActivityDef[];
  /** Index of the first unfinished one (activities.length when all are finished). */
  firstOpen: number;
  /** Activities the user finished before. */
  finished: string[];
  /** The section has no activity this version can play. */
  unplayable: boolean;
}

export class ExploreController {
  badges: ExploreBadge[] = [];
  progress: ExploreProgress = emptyProgress();
  settings: ExploreSettings = {};
  state: ExploreLoadState = 'idle';
  error: string | null = null;
  language = 'en';
  private version = 0;
  private listeners = new Set<() => void>();
  private rngMaker: () => Rng;

  constructor(private readonly deps: ExploreDeps) {
    this.rngMaker = deps.rng ?? (() => mulberry32(Date.now() & 0xffffffff));
  }

  // ---- state for the UI ----
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  getVersion(): number { return this.version; }
  private changed(): void { this.version++; for (const l of [...this.listeners]) l(); }
  /** @internal */
  nowIso(): string { return this.now(); }
  private now(): string { return this.deps.now?.() ?? new Date().toISOString(); }

  async load(language: string = this.language): Promise<void> {
    this.language = language;
    this.state = 'loading'; this.error = null; this.changed();
    try {
      const [badges, progress, settings] = await Promise.all([
        this.deps.loadBadges(language), this.deps.store.load(), this.deps.store.loadSettings(),
      ]);
      this.badges = badges; this.progress = progress; this.settings = settings;
      this.state = 'ready';
    } catch (e) {
      this.state = 'error';
      this.error = e instanceof Error ? e.message : String(e);
    }
    this.changed();
  }

  badge(key: string): ExploreBadge | undefined { return this.badges.find((b) => b.def.key === key); }
  home(): { lists: HomeLists; byKey: Map<string, ExploreBadge> } {
    const byKey = new Map(this.badges.map((b) => [b.def.key, b]));
    return { lists: homeLists(this.badges.map((b) => b.def), this.progress), byKey };
  }
  action(badgeKey: string): BadgeAction | null {
    const b = this.badge(badgeKey);
    return b ? badgeAction(b.def, this.progress) : null;
  }
  sectionState(badgeKey: string, section: SectionDef) { return sectionStatus(badgeKey, section, this.progress); }

  // ---- Bible version ----
  /** The translation in use: the stored choice, else the reader's. */
  translation(): string { return this.settings.bible ?? this.deps.readerBible(); }
  async setBible(bible: string | undefined): Promise<void> {
    this.settings = bible ? { bible } : {};
    this.changed();
    await this.deps.store.saveSettings(this.settings);
  }

  // ---- Working on ----
  async workOn(badge: string): Promise<void> {
    const at = this.now();
    this.progress.badges.set(badge, { on: true, at });
    this.changed();
    await this.deps.store.setBadgeOn(badge, true, at);
  }
  /** Stop: deletes nothing. */
  async stop(badge: string): Promise<void> {
    const at = this.now();
    this.progress.badges.set(badge, { on: false, at });
    this.changed();
    await this.deps.store.setBadgeOn(badge, false, at);
  }

  // ---- Sections ----
  /** Verse text of a section's points in the version in use (point key -> text); a missing verse is left out. For About. */
  async pointTexts(badgeKey: string, sectionKeyName: string): Promise<Record<string, string>> {
    const b = this.badge(badgeKey);
    const section = b?.def.sections.find((s) => s.key === sectionKeyName);
    if (!b || !section) return {};
    const out: Record<string, string> = {};
    const chapters = new Map<number, Promise<Array<{ id: number; text: string }>>>();
    for (const p of section.points) {
      const book = Math.floor(p.range.start / 1_000_000);
      const chapter = Math.floor((p.range.start % 1_000_000) / 1000);
      const k = book * 1000 + chapter;
      let c = chapters.get(k);
      if (!c) { c = this.deps.text.getChapter(this.translation(), book, chapter).catch(() => []); chapters.set(k, c); }
      const v = (await c).find((x) => x.id === p.range.start);
      if (v) out[p.key] = v.text;
    }
    return out;
  }

  sectionFlow(badgeKey: string, sectionKeyName: string): SectionFlow | null {
    const b = this.badge(badgeKey);
    const section = b?.def.sections.find((s) => s.key === sectionKeyName);
    if (!b || !section) return null;
    const activities = [...section.activities]
      .filter((a) => isKnownKind(a.kind))
      .sort((a, c) => (a.sortOrder ?? 0) - (c.sortOrder ?? 0));
    const finished = activities.filter((a) => this.progress.activities.has(activityKey(badgeKey, section.key, a.key))).map((a) => a.key);
    const firstOpen = activities.findIndex((a) => !finished.includes(a.key));
    return { badge: badgeKey, section, activities, firstOpen: firstOpen < 0 ? activities.length : firstOpen, finished, unplayable: activities.length === 0 };
  }

  /** Make the activity's item for the version in use. */
  makeItem(badgeKey: string, sectionKeyName: string, activity: ActivityDef | string, recent?: ReadonlySet<string>): Promise<GenResult> {
    const b = this.badge(badgeKey);
    const section = b?.def.sections.find((s) => s.key === sectionKeyName);
    if (!b || !section) return Promise.resolve({ ok: false, reason: 'unsupported' });
    return makeExploreItem({
      badge: b, section, text: this.deps.text, translation: this.translation(), bookName: this.deps.bookName, rng: this.rngMaker(),
      ...(recent ? { recent } : {}),
    }, activity);
  }

  /**
   * A finished activity: one row at once, and the section row when it was the last. Adds the badge to
   * Working on (by the activity event itself). Returns what became newly done.
   */
  async finishActivity(badgeKey: string, sectionKeyName: string, activity: string): Promise<{ sectionDone: boolean }> {
    const b = this.badge(badgeKey);
    const section = b?.def.sections.find((s) => s.key === sectionKeyName);
    if (!b || !section) return { sectionDone: false };
    const at = this.now();
    const aKey = activityKey(badgeKey, section.key, activity);
    const replay = this.progress.activities.has(aKey);
    if (!replay) this.progress.activities.set(aKey, { at, version: b.def.version });
    const kinds = playableActivities(section);
    const done = kinds.length > 0 && kinds.every((k) => this.progress.activities.has(activityKey(badgeKey, section.key, k)));
    const sKey = sectionKey(badgeKey, section.key);
    const wasDone = this.progress.sections.has(sKey);
    if (done && !wasDone) this.progress.sections.set(sKey, { at, version: b.def.version });
    this.changed();
    try {
      await this.deps.store.finishActivity(badgeKey, section, activity, b.def.version, at);
    } catch (e) {
      // Not saved: take it back out so the screens never show progress a reload would lose.
      if (!replay) this.progress.activities.delete(aKey);
      if (done && !wasDone) this.progress.sections.delete(sKey);
      this.changed();
      throw e;
    }
    // A repeated activity writes no new row, but still puts a badge with levels left back on Working on.
    if (replay && nextLevel(b.def, this.progress) && !this.home().lists.workingOn.some((x) => x.key === badgeKey)) await this.workOn(badgeKey);
    return { sectionDone: done && !wasDone };
  }

  /**
   * Finishes a section whose other activities cannot be made in the Bible version in use: call it once the
   * activities that could be played are all finished. The skipped ones are not stored as finished.
   */
  async completeSection(badgeKey: string, sectionKeyName: string): Promise<void> {
    const b = this.badge(badgeKey);
    const section = b?.def.sections.find((s) => s.key === sectionKeyName);
    if (!b || !section) return;
    const sKey = sectionKey(badgeKey, section.key);
    if (this.progress.sections.has(sKey)) return;
    const at = this.now();
    this.progress.sections.set(sKey, { at, version: b.def.version });
    this.changed();
    try {
      await this.deps.store.finishSection(badgeKey, section.key, b.def.version, at);
    } catch (e) {
      this.progress.sections.delete(sKey);
      this.changed();
      throw e;
    }
  }

  /** One warm-up question about another finished elective of the badge: not counted, not stored. Null when none. */
  async warmUp(badgeKey: string, sectionKeyName: string): Promise<{ section: SectionDef; item: ExploreItem } | null> {
    const b = this.badge(badgeKey);
    if (!b) return null;
    const rng = this.rngMaker();
    const pool = b.def.sections.filter((s) => !s.required && s.key !== sectionKeyName && this.sectionState(badgeKey, s).state === 'done');
    for (let i = 0; i < Math.min(3, pool.length); i++) {
      const s = pool[Math.floor(rng() * pool.length)]!;
      const kinds = s.activities.filter((a) => isKnownKind(a.kind));
      const a = kinds[Math.floor(rng() * kinds.length)];
      if (!a) continue;
      const r = await this.makeItem(badgeKey, s.key, a);
      if (r.ok) return { section: s, item: r.item };
    }
    return null;
  }

  // ---- Final review ----
  reviewReady(badgeKey: string): LevelNo | null {
    const b = this.badge(badgeKey);
    return b ? readyLevel(b.def, this.progress)?.level ?? null : null;
  }

  /** Start a review for a ready level. Nothing is stored until it is passed. */
  startReview(badgeKey: string, level: LevelNo): ReviewSession | null {
    const b = this.badge(badgeKey);
    if (!b) return null;
    // Only the next level, and only when it is ready: levels are earned in order.
    if (readyLevel(b.def, this.progress)?.level !== level) return null;
    const plan = planReview(b.def, this.progress, level, this.rngMaker());
    return plan && plan.picks.length > 0 ? new ReviewSession(this, b, plan) : null;
  }

  /** @internal Store a passed review. */
  async storeAward(b: ExploreBadge, level: LevelNo, row: AwardRow): Promise<void> {
    const key = awardKey(b.def.key, level);
    const fresh = !this.progress.awards.has(key);
    if (fresh) this.progress.awards.set(key, row);
    this.changed();
    try {
      await this.deps.store.addAward(b.def.key, level, row);
    } catch (e) {
      if (fresh) this.progress.awards.delete(key); // not saved: nothing shows as earned
      this.changed();
      throw e;
    }
  }
}

/** One attempt at a final review. Leaving discards it: nothing was written. */
export class ReviewSession {
  readonly firstTry: boolean[] = [];
  private items = new Map<number, Promise<GenResult>>();
  private used = new Set<string>();
  /** Index of the question being answered. */
  index = 0;
  award: AwardRow | null = null;

  constructor(private readonly ctl: ExploreController, readonly badge: ExploreBadge, readonly plan: ReviewPlan) {}

  get total(): number { return this.plan.picks.length; }
  get finished(): boolean { return this.index >= this.total; }

  /** The question's item (made once per slot; items already used are avoided). */
  question(i: number): Promise<GenResult> {
    let p = this.items.get(i);
    if (!p) {
      const pick = this.plan.picks[i]!;
      const activity = this.badge.def.sections.find((s) => s.key === pick.section)!.activities.find((a) => a.kind === pick.kind) ?? pick.kind;
      p = this.ctl.makeItem(this.badge.def.key, pick.section, activity, this.used).then((r) => {
        if (r.ok) this.used.add(r.item.key);
        return r;
      });
      this.items.set(i, p);
    }
    return p;
  }

  /** Record question `i`: right on the first try or not. Moves on. */
  answer(i: number, rightFirstTry: boolean): void {
    if (this.firstTry[i] === undefined) this.firstTry[i] = rightFirstTry;
    this.index = Math.max(this.index, i + 1);
  }

  result(): ReviewResult { return scoreReview(this.plan, this.firstTry); }

  /** Score; on a pass store the award. */
  async finish(): Promise<{ result: ReviewResult; award: AwardRow | null }> {
    const result = this.result();
    const award = awardFor(this.badge.def, this.plan, result, this.ctl.nowIso());
    if (award) {
      this.award = award;
      await this.ctl.storeAward(this.badge, this.plan.level, award);
    }
    return { result, award };
  }
}
