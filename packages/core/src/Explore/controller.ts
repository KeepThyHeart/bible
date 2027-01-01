/**
 * The Explore controller: everything the UI needs behind one object. It holds the loaded badges, the
 * validated progress and the settings, writes at once through the store, and hands out view models, step
 * runs, reviews and stages. No DOM, no storage details.
 *
 * PUBLIC API (task 0288 round 2; view-model shapes are in `models.ts`, runs in `stepRun.ts` and `reviewRun.ts`)
 *
 *   Load and state     load(lang), state, error, subscribe(fn), getVersion(), badge(key), translation(), setBible(b)
 *   Working on         workOn(badge), stop(badge)
 *   Testing switch     testing, enableTesting(key): Promise<boolean>, disableTesting(), deleteTestProgress(): Promise<number>
 *                      (while on: every written row has `test: true`; waits and the daily limit are skipped; local only)
 *   View models        homeModel(), badgeModel(badge), sectionModel(badge, section): Promise<SectionModel>
 *                      (pure data: no words, only structured values such as Waiting, UsefulNow, DayRef)
 *   Steps              openStep(badge, section, step, { replay?, testOut? }): Promise<StepRun>
 *                      resumeInfo(badge, section), canTestOut(badge, section, step), stepRun.finish(): Promise<StepOutcome>
 *   Section reviews    openSectionReview(badge, section, n?): Promise<ReviewRun>, dueReviews(), openDueReviews(): Promise<ReviewSitting>
 *   Badge stages       openStage(badge, level, stage, { practise? }): Promise<StageRun>, stageRun.finish(): Promise<StageOutcome>
 *   Clear              clearBadge(badge, { awards })
 *   Modules without steps (older content) keep the old flow: sectionFlow, makeItem, finishActivity, completeSection,
 *   warmUp, reviewReady, startReview (one final review), home(), action(). Pages pick by `SectionModel.legacy`.
 *
 * Errors a page can meet: StepNotOpenError (held or after the other steps), TestOutNotAllowedError, ReviewNotDueError,
 * StageNotOpenError. A failed save throws and leaves the progress as it was.
 */
import type { Rng } from '../Exercises/rng';
import { mulberry32 } from '../Exercises/rng';
import type { BadgeCatalog, ExploreBadge, SectionContent } from './content';
import { fullLabel } from '../Quiz/Practice/book';
import { chaptersFor, one } from './make/shared';
import { richOf } from './make/rich';
import type { PlayQuestion, ShownVerse } from './play';
import { ENGLISH_PROMPTS, promptsFrom } from './make';
import type { Prompts } from './make';
import { makeExploreItem } from './generators';
import type { ExploreItem, ExploreTextPort, GenResult } from './generators';
import { awardFor, planReview, scoreReview } from './review';
import type { ReviewPlan, ReviewResult } from './review';
import { badgeAction, nextLevel, playableActivities, readyLevel, sectionStatus } from './rules';
import { carryOver } from './carryOver';
import type { BadgeAction } from './rules';
import type { ExploreProgressStore } from './store';
import { activityKey, awardKey, emptyProgress, isKnownKind, sectionKey, stageKey } from './types';
import type { ActivityDef, AwardRow, ExploreSettings, LevelNo, SectionDef, VerseRange } from './types';
import { buildStudy } from './study';
import type { StudyModel } from './study';
import { bookOf, kjvVerseIndex } from './ranges';
import { deviceTz } from './pacing';
import type { TzOffset } from './pacing';
import { isWorkingOn, homeLists } from './workingOn';
import type { HomeLists } from './workingOn';
import type { RoundedProgress } from './rounds';
import { buildBadgeModel, buildHomeModel, buildSectionModel } from './models';
import type { BadgeModel, HomeModel, SectionModel } from './models';
import { canTestOutStep, forgetStepPlace, openStepRun, probeSkippedSteps, stepPlacesInfo, stepResumeInfo } from './stepRun';
import type { StepPlaceInfo } from './stepRun';
import type { StepRun, StepRunOptions } from './stepRun';
import { ReviewSitting, awardFromStages, dueReviews, openReviewRun, openStageRun } from './reviewRun';
import type { DueReview, ReviewRun, StageRun } from './reviewRun';
import type { RunHost } from './runSupport';

export * from './models';
export * from './stepRun';
export * from './reviewRun';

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
  /** One section's questions in a language and for a badge version. Null: the server has none. Without it, no step play. */
  loadSection?(badge: string, section: string, lang: string, version: number): Promise<SectionContent | null>;
  /** Ask the server whether a testing key is right. Without it, the switch cannot be turned on with a key. */
  verifyTestingKey?(key: string): Promise<boolean>;
  /** Where the testing switch is kept: this browser or device only, never synced. Default: memory. */
  testingStorage?: { get(): boolean; set(on: boolean): void };
  /** Minutes east of UTC for an instant. Default: the device's. */
  tz?: TzOffset;
  /** The Bible module uuid of a version (picks spoken words of a quote). Default: the version's abbreviation. */
  bibleUuid?(translation: string): string;
  /** A badge's catalog for a language, badge version and Bible module (`bibleUuid` keeps the payload small). Null: none. Without it, no `name`, `number` or `who_said` questions. */
  loadCatalog?(badge: string, lang: string, version: number, bibleUuid: string): Promise<BadgeCatalog | null>;
  /** Texts of the question prompts (the app's string catalogs). Default: English. */
  prompts?: Prompts;
  /** An installed Bible module by its uuid: its translation id and label. Null: not installed (the default). The open version is used when the uuid is its own. */
  installedBible?(uuid: string): { translation: string; label: string } | null;
  /** The label printed with the verses of a version ("KJV"). Default: the translation id. */
  versionLabel?(translation: string): string;
  /** The Bible version has the language of the catalog (entries without rows may try all forms). Default: false. */
  formsFallback?(translation: string): boolean;
  /** Small words of the language, for blanks and "alike". Default: English. */
  smallWords?: ReadonlySet<string>;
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

export class ExploreController implements RunHost {
  badges: ExploreBadge[] = [];
  progress: RoundedProgress = emptyProgress();
  settings: ExploreSettings = {};
  state: ExploreLoadState = 'idle';
  error: string | null = null;
  language = 'en';
  private version = 0;
  private listeners = new Set<() => void>();
  private rngMaker: () => Rng;
  private testingOn = false;
  private readonly sectionCache = new Map<string, Promise<SectionContent | null>>();
  private readonly catalogCache = new Map<string, Promise<BadgeCatalog | null>>();
  private readonly skips = new Map<string, Set<string>>();
  private readonly probed = new Set<string>();
  private readonly testOuts = new Map<string, string>();

  constructor(private readonly deps: ExploreDeps) {
    this.rngMaker = deps.rng ?? (() => mulberry32(Date.now() & 0xffffffff));
    try { this.testingOn = deps.testingStorage ? deps.testingStorage.get() : false; } catch { this.testingOn = false; }
    deps.store.setTesting(this.testingOn);
  }

  // ---- what the runs use (RunHost) ----
  get store(): ExploreProgressStore { return this.deps.store; }
  get text(): ExploreTextPort { return this.deps.text; }
  get tz(): TzOffset { return this.deps.tz ?? deviceTz; }
  bookName(book: number): string { return this.deps.bookName(book); }
  bibleUuid(): string { const t = this.translation(); return this.deps.bibleUuid ? this.deps.bibleUuid(t) : t; }
  prompts(): Prompts { return this.deps.prompts ?? promptsFrom(ENGLISH_PROMPTS); }
  versionLabel(): string { const t = this.translation(); return this.deps.versionLabel?.(t) ?? t; }
  officialBible(uuid: string): { translation: string; label: string } | null {
    if (uuid === this.bibleUuid()) return { translation: this.translation(), label: this.versionLabel() };
    return this.deps.installedBible?.(uuid) ?? null;
  }
  formsFallback(): boolean { return this.deps.formsFallback ? this.deps.formsFallback(this.translation()) : false; }
  smallWords(): ReadonlySet<string> | undefined { return this.deps.smallWords; }
  /** @internal The badge's catalog (cached per badge version, language and Bible module). */
  catalog(badgeKey: string): Promise<BadgeCatalog | null> {
    const b = this.badge(badgeKey);
    if (!b || !this.deps.loadCatalog) return Promise.resolve(null);
    const uuid = this.bibleUuid();
    const key = `${this.language}|${b.def.version}|${badgeKey}|${uuid}`;
    let hit = this.catalogCache.get(key);
    if (!hit) {
      hit = this.deps.loadCatalog(badgeKey, this.language, b.def.version, uuid);
      hit.catch(() => this.catalogCache.delete(key));
      this.catalogCache.set(key, hit);
    }
    return hit;
  }
  newSeed(): number { return Math.floor(this.rngMaker()() * 0x100000000) >>> 0; }
  /** @internal */
  notify(): void { this.changed(); }
  /** @internal Re-read the progress from the store. */
  async refresh(): Promise<void> {
    this.progress = await this.deps.store.load();
    carryOver(this.badges.map((b) => b.def), this.progress);
    this.changed();
  }
  /** @internal */
  async workOnIfOff(badge: string): Promise<void> {
    if (!isWorkingOn(badge, this.progress)) await this.workOn(badge);
  }
  /** @internal `section/step` keys this language and Bible version cannot play. */
  skippedKeys(badge: string): Set<string> {
    const k = `${this.language}|${this.translation()}|${badge}`;
    let set = this.skips.get(k);
    if (!set) this.skips.set(k, (set = new Set()));
    return set;
  }
  /** @internal */
  testOutLast(badge: string, section: string, step: string): string | undefined {
    const key = `${badge}/${section}/${step}`;
    const mine = this.testOuts.get(key);
    const stored = this.progress.runs.get(key)?.testOutAt;
    return mine && stored ? (Date.parse(mine) >= Date.parse(stored) ? mine : stored) : mine ?? stored;
  }
  /** @internal */
  noteTestOut(badge: string, section: string, step: string, at: string): Promise<void> {
    const key = `${badge}/${section}/${step}`;
    this.testOuts.set(key, at);
    const prev = this.progress.runs.get(key);
    this.progress.runs.set(key, { at, n: prev?.n ?? 0, last: prev?.last ?? [], testOutAt: at });
    return this.deps.store.noteTestOut(badge, section, step, at, { test: this.testing ? true : undefined });
  }

  // ---- testing switch ----
  /** Waits and the daily limit are skipped, and rows carry `test: true`. Local to this browser or device. */
  get testing(): boolean { return this.testingOn; }
  private async setTesting(on: boolean): Promise<void> {
    const changed = this.testingOn !== on;
    this.testingOn = on;
    this.deps.store.setTesting(on);
    if (changed) this.testOuts.clear(); // today's tries are read from the stored rows again
    try { this.deps.testingStorage?.set(on); } catch { /* storage unavailable: the switch lives in memory */ }
    this.changed();
    if (changed) await this.refresh().catch(() => undefined); // test rows are read only while the switch is on
  }
  /** Turn the switch on when the server accepts the key. Returns whether it is on. */
  async enableTesting(key: string): Promise<boolean> {
    const ok = this.deps.verifyTestingKey ? await this.deps.verifyTestingKey(key).catch(() => false) : false;
    if (ok) await this.setTesting(true);
    return ok;
  }
  disableTesting(): Promise<void> { return this.setTesting(false); }
  /** Development builds only (`?exploreNoWait=1`): turn the switch on without a key. */
  forceTesting(on: boolean): Promise<void> { return this.setTesting(on); }
  /** Are there test rows stored, whatever the switch says? Keeps "Delete test progress" reachable. */
  hasTestProgress(): Promise<boolean> { return this.deps.store.hasTestRows(); }
  /** "Delete test progress": removes every row written with the switch on. Returns how many. */
  async deleteTestProgress(): Promise<number> {
    const n = await this.deps.store.deleteTestRows();
    await this.refresh();
    return n;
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
      carryOver(badges.map((b) => b.def), progress);
      await this.repairAwards().catch(() => undefined);
      this.state = 'ready';
    } catch (e) {
      this.state = 'error';
      this.error = e instanceof Error ? e.message : String(e);
    }
    this.changed();
  }

  /**
   * A level whose stages are all passed in this round but has no award (a save was cut off): build the award from the
   * stage rows. Best effort.
   */
  private async repairAwards(): Promise<void> {
    let wrote = false;
    for (const b of this.badges) {
      for (const lvl of b.def.levels) {
        const stages = [...(lvl.stages ?? [])].sort((a, c) => a.stage - c.stage);
        if (stages.length === 0) continue;
        const key = `${b.def.key}/${lvl.level}`;
        if (this.progress.awards.has(key) && !this.progress.keptAwards?.has(key)) continue;
        const rows = stages.map((s) => this.progress.stages.get(stageKey(b.def.key, lvl.level, s.stage)));
        if (!rows.every((r): r is NonNullable<typeof r> => !!r)) continue;
        const at = rows.reduce((m, r) => (Date.parse(r.at) > Date.parse(m) ? r.at : m), rows[0]!.at);
        const award = awardFromStages(rows, b.def.version, at, rows.some((r) => r.test));
        wrote = (await this.deps.store.addAward(b.def.key, lvl.level as LevelNo, award)) || wrote;
      }
    }
    if (wrote) { this.progress = await this.deps.store.load(); carryOver(this.badges.map((b) => b.def), this.progress); }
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
      await this.deps.store.finishActivity(badgeKey, section, activity, b.def.version, at, this.testingOn || undefined);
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
      await this.deps.store.finishSection(badgeKey, section.key, b.def.version, at, this.testingOn || undefined);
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

  // ---- sections on demand ----
  /** One section's questions (cached per badge, section, language and badge version). Null: none on the server. */
  sectionContent(badgeKey: string, sectionKeyName: string): Promise<SectionContent | null> {
    const b = this.badge(badgeKey);
    if (!b || !this.deps.loadSection) return Promise.resolve(null);
    const key = `${this.language}|${b.def.version}|${badgeKey}/${sectionKeyName}`;
    let hit = this.sectionCache.get(key);
    if (!hit) {
      hit = this.deps.loadSection(badgeKey, sectionKeyName, this.language, b.def.version);
      hit.catch(() => this.sectionCache.delete(key)); // a failed fetch is asked again
      this.sectionCache.set(key, hit);
    }
    return hit;
  }

  /** Find out which steps of a section cannot be played here (too little text in this language or version). Remembered. */
  async ensureSkips(badgeKey: string, sectionKeyName: string): Promise<void> {
    const b = this.badge(badgeKey);
    const sec = b?.def.sections.find((s) => s.key === sectionKeyName);
    if (!b || !sec?.steps?.length) return;
    const k = `${this.language}|${this.translation()}|${b.def.version}|${badgeKey}/${sectionKeyName}`;
    if (this.probed.has(k)) return;
    const content = await this.sectionContent(badgeKey, sectionKeyName);
    if (!content) return;
    await probeSkippedSteps(this, badgeKey, sec, content);
    this.probed.add(k);
  }

  // ---- the verses behind an answer ----
  /** The official version of the language, found from the sections loaded so far; null when there is none or it is not installed. */
  private async officialOpen(): Promise<{ translation: string; label: string } | null> {
    for (const p of [...this.sectionCache.values()]) {
      const c = await p.catch(() => null);
      if (!c?.blanks) continue;
      const o = this.officialBible(c.blanks.bibleUuid);
      if (o) return { translation: o.translation, label: o.label || c.blanks.bible };
    }
    return null;
  }

  /**
   * Up to four verses of a question (the first verse of a longer range), as text with styled runs and a reference ("Genesis 1:1, KJV"),
   * for the page to show after a wrong answer. From the official version for blanks, slips and numbers, else the open version.
   * A failed fetch gives [].
   */
  async versesOf(q: PlayQuestion): Promise<ShownVerse[]> {
    try {
      let translation = this.translation(), label = this.versionLabel();
      if (q.form === 'blanks' || q.form === 'slips' || q.maker === 'number') {
        const o = await this.officialOpen();
        if (o) { translation = o.translation; label = o.label; }
      }
      const ids = [...new Set(q.verses.map((r) => r.start))].slice(0, 4);
      const chapters = chaptersFor({ text: this.text, translation });
      const out: ShownVerse[] = [];
      for (const id of ids) {
        const v = await chapters.verse(id);
        if (!v) continue;
        out.push({ id, text: v.text, rich: richOf({ id, text: v.text, ...(v.spans ? { spans: v.spans } : {}) }), ref: `${fullLabel(one(id), (b) => this.bookName(b))}, ${label}` });
      }
      return out;
    } catch {
      return [];
    }
  }

  // ---- the Study sheet ----
  /** What the Study sheet shows for a section (`step`: the one it was opened from). Null for a section that does not exist. */
  async studyModel(badgeKey: string, sectionKeyName: string, step?: string): Promise<StudyModel | null> {
    const b = this.badge(badgeKey);
    const sec = b?.def.sections.find((s) => s.key === sectionKeyName);
    return b && sec ? buildStudy(b, sec, await this.sectionContent(badgeKey, sectionKeyName).catch(() => null), step) : null;
  }
  /** The verses of these ranges in the version in use, in order. Chapters that cannot be read throw. */
  async passage(ranges: readonly VerseRange[]): Promise<ShownVerse[]> {
    const chapters = chaptersFor({ text: this.text, translation: this.translation() });
    const out: ShownVerse[] = [];
    for (const r of ranges) for (const id of kjvVerseIndex([...new Set([bookOf(r.start), bookOf(r.end)])]).versesIn([r])) {
      const v = await chapters.verse(id);
      if (v) out.push({ id, text: v.text, rich: richOf({ id, text: v.text, ...(v.spans ? { spans: v.spans } : {}) }) });
    }
    return out;
  }

  // ---- view models ----
  homeModel(): HomeModel { return buildHomeModel(this); }
  badgeModel(badgeKey: string): BadgeModel | null { return buildBadgeModel(this, badgeKey); }
  sectionModel(badgeKey: string, sectionKeyName: string): Promise<SectionModel | null> { return buildSectionModel(this, badgeKey, sectionKeyName); }

  // ---- steps ----
  /** Open one run of a step. A held check or a not-allowed test-out throws (see the error classes). */
  async openStep(badgeKey: string, sectionKeyName: string, stepKeyName: string, o: StepRunOptions = {}): Promise<StepRun> {
    await this.ensureSkips(badgeKey, sectionKeyName);
    return openStepRun(this, badgeKey, sectionKeyName, stepKeyName, o);
  }
  /** "I know this part" is offered: not the check, not a finished step, one attempt a day. */
  canTestOut(badgeKey: string, sectionKeyName: string, stepKeyName: string): boolean {
    const sec = this.badge(badgeKey)?.def.sections.find((s) => s.key === sectionKeyName);
    const step = sec?.steps?.find((s) => s.key === stepKeyName);
    return !!sec && !!step && canTestOutStep(this, badgeKey, sec, step);
  }
  /** The half-finished step of a section ("Continue step 4, question 7 of 13"), or null. */
  async resumeInfo(badgeKey: string, sectionKeyName: string): Promise<{ step: string; position: number; total: number; verdict: 'resume' | 'remake-made' | 'restart' } | null> {
    const sec = this.badge(badgeKey)?.def.sections.find((s) => s.key === sectionKeyName);
    if (!sec?.steps?.length) return null;
    return stepResumeInfo(this, badgeKey, sec, await this.sectionContent(badgeKey, sectionKeyName).catch(() => null));
  }
  /** Every step of a section left part-way ("8 of 20"), newest first. */
  async stepPlaces(badgeKey: string, sectionKeyName: string): Promise<StepPlaceInfo[]> {
    const sec = this.badge(badgeKey)?.def.sections.find((s) => s.key === sectionKeyName);
    if (!sec?.steps?.length) return [];
    return stepPlacesInfo(this, badgeKey, sec, await this.sectionContent(badgeKey, sectionKeyName).catch(() => null));
  }
  /** "Start over" in a half-finished step: its kept place is forgotten. Open the step again for a fresh run. */
  async startStepOver(badgeKey: string, sectionKeyName: string, stepKeyName: string): Promise<void> {
    await forgetStepPlace(this, badgeKey, sectionKeyName, stepKeyName);
  }

  // ---- reviews and stages ----
  /** The next due review of a section (or review `n`). Throws ReviewNotDueError when there is none. */
  async openSectionReview(badgeKey: string, sectionKeyName: string, n?: 1 | 2 | 3): Promise<ReviewRun> {
    return openReviewRun(this, badgeKey, sectionKeyName, n);
  }
  /** Reviews that can be taken now over all badges still going for a level. */
  dueReviews(): DueReview[] { return dueReviews(this); }
  /** All due reviews as one sitting: `next()` opens them one after the other. */
  openDueReviews(): ReviewSitting { return new ReviewSitting(this, this.dueReviews()); }
  /** One try of a badge review stage (or star review). Throws StageNotOpenError unless the stage is open. */
  async openStage(badgeKey: string, level: number, stage: number, o: { practise?: boolean } = {}): Promise<StageRun> {
    return openStageRun(this, badgeKey, level, stage, o);
  }

  // ---- clear and start again ----
  /** Clear a badge's progress: a new round. The badge ends on Working on with nothing done. A failed save throws and changes nothing. */
  async clearBadge(badgeKey: string, o: { awards: boolean }): Promise<void> {
    await this.deps.store.clearBadge(badgeKey, { awards: o.awards, at: this.now() });
    for (const k of [...this.testOuts.keys()]) if (k.startsWith(`${badgeKey}/`)) this.testOuts.delete(k);
    await this.refresh();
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
    if (this.testingOn) row = { ...row, test: true };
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
