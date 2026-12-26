/**
 * The exercise runner.
 *
 * Everything else in this panel is a list. This is the part the extension is
 * actually for, and almost every decision in it was made deliberately rather
 * than inherited from a component library, so they are all written down here.
 *
 * LAYOUT. The passage is rendered once, as real scripture, and the exercise
 * happens *inside it*. A blank is an input sitting where its word sits, in its
 * own poetic line; a first-letter slot is the same. There is no answer box
 * below the passage. That arrangement was rejected explicitly, and it is worth
 * being clear about why it is worse than it looks: an answer box detaches what
 * you are typing from the line it belongs to, so the user reads the line, then
 * looks away to type, and the thing being trained - producing the next word
 * while looking at its context - never happens.
 *
 * WIDTHS. Every hidden word is sized to the *measured* width of the word it
 * hides (see `measure.ts`), so revealing it does not move anything. Overtyping
 * grows the input, which can push the rest of that line along; it never
 * repaginates the passage, because the input never gets narrower and the
 * surrounding blocks never change height for a single wrapped line.
 *
 * FEEDBACK. Wrong answers are red with a ✗ beside them, never struck through.
 * Striking through scripture was ruled out, and the reason is a good one - the
 * user's mistake gets a mark, but the words of the verse are not defaced.
 *
 * BLOCKING vs ADVANCING. The picker blocks: a wrong pick is marked so you can
 * see which one you clicked, and the same step comes back. The mark is
 * transient by design - it says "not that one", it does not keep a tally on
 * screen, and it is gone before the retry. The typed exercises do not block;
 * they show what was missed and move on.
 *
 * ## v1: one hidden-word mechanic, two answer modes
 *
 * `blanks` and `firstletters` used to be built out of two unrelated pieces of
 * code - one that showed the initial as a spoiler and asked you to retype it,
 * and one that asked for a whole word behind a Check button. Task 0004's
 * review called the first one out as a bug ("the first letters shouldn't be
 * visible") and asked for the two activities to differ only in *how many*
 * words are hidden, never in *how* a hidden word is answered. So there is now
 * one mechanic, `buildHiddenWordRenderer`, driven by `Step.answerMode`:
 *
 *   - `firstLetter` (the default) - a one-character box per hidden word, never
 *     pre-filled with anything. A correct letter reveals the whole word and
 *     moves on automatically; there is no Check button because there is
 *     nothing left to confirm once every box is resolved.
 *   - `fullWord` - a full-word box per hidden word, graded leniently on
 *     spelling but not on the letters themselves, confirmed with Check - this
 *     is what all of `blanks` looked like in v0.
 */

import type {
  AnswerMode,
  BlanksStep,
  FirstLettersStep,
  OrderingStep,
  PassageContext,
  PassageView,
  PlanView,
  RefMatchStep,
  RefProvideStep,
  Rung,
  SessionSummary,
  SessionView,
  StepAnswer,
  StepResult,
} from '../core/types';
import { startReciteRun } from './activities';
import { reciteEnabled } from '../core/features';
import { append, button, clear, el, focusQuietly, replace, textNode } from './dom';
import { errorBanner, menu, modal } from './components';
import type { MenuItem } from './components';
import { RUNG_LABEL, formatScore, inLadderOrder, matchesFirstLetter } from './format';
import type { PanelHost } from './host';
import type { Flow, NavAction } from './state';
import { plainWord, renderPassage } from './scripture';
import type { WordRenderer } from './scripture';
import { resolveWrongPositions, revealedWord } from './stepResult';
import type { HiddenWords } from './stepResult';
import { tr } from './i18n';
import { scopedView } from './dataCache';
import { flowRemaining, flowScope, planNextTarget } from './flows';
import { runKey } from '../core/today';
import type { PracticeTarget } from './flows';
import { queueBar } from './queueBar';
import { MAX_NEW_PER_DAY, countStartedToday } from '../core/today';
import { focusedHeader } from './shell';
import { nextReviewText, statusChip } from './verseStatusUi';
import './styles/practice.css';

/** How long a wrong pick stays marked before the picker is handed back clean. */
const WRONG_MARK_MS = 3000;

/** How long a correct pick shows as correct before the next step replaces it. */
const CORRECT_FLASH_MS = 420;

/** The last "Put in order" verse is placed automatically after this pause. */
const AUTO_PLACE_MS = 400;

/** A typed step answered with no misses moves on after this pause (auto-advance on). */
const STEP_ADVANCE_MS = 900;

/** Seconds counted down before the next verse starts by itself. */
const COUNTDOWN_SECONDS = 3;
/** After an imperfect verse: a little longer, so the result can be read first. */
const COUNTDOWN_SECONDS_IMPERFECT = 5;

/** The activities whose prompt is a reference: a countdown line must not name the next verse for these. */
const HIDES_REFERENCE: readonly Rung[] = ['refmatch', 'refprovide'];

export class PracticeView {
  readonly root: HTMLElement;

  private readonly headEl: HTMLElement;
  private readonly contextEl: HTMLElement;
  private readonly exerciseEl: HTMLElement;
  private readonly feedbackEl: HTMLElement;
  private readonly actionsEl: HTMLElement;
  /** Wraps exercise prompt/hint, feedback and actions; sticks to the bottom on typed steps (see `renderExercise`). */
  private readonly dockEl: HTMLElement;
  /** The compact queue status bar (non-verse flows); empty until the plan arrives. */
  private readonly queueEl: HTMLElement;
  /** Document-level key handlers of the current step (letter picks); removed on re-render and destroy. */
  private keyCleanups: (() => void)[] = [];

  private session: SessionView;
  private context: PassageContext | null = null;
  private summary: SessionSummary | null = null;

  /**
   * The passage's own ladder, fetched alongside `loadContext` - see
   * `loadPassageView`. Only the chrome (`renderHead`'s tab strip and tier
   * text) ever reads it; it never touches `contextEl`/`exerciseEl`, so unlike
   * `renderContext` it needs no `this.interacted` guard for a late arrival.
   */
  private passageView: PassageView | null = null;

  /** Speech is ready, so the strip may show "Recite aloud" (see `loadSpeechReady`). */
  private reciteReady = false;

  /** Guards against a second submission while one is in flight. */
  private busy = false;

  /**
   * Guards against a second tab/shuffle click while one switch (end the
   * current session, then start the next) is already in flight. Never reset
   * back to `false`: once a switch has begun, `host.startSession` will - in
   * the real panel - replace this view outright, so there is nothing to
   * re-enable.
   */
  private switchingActivity = false;

  /**
   * True once the user has touched the current step.
   *
   * Context arrives after the first paint (see `loadContext`), and slotting it
   * in means rebuilding the passage - which destroys the very inputs the user
   * may already be typing into. On a slow first fetch that is a whole verse of
   * work thrown away for a cosmetic improvement. So the late arrival is only
   * applied to an untouched step; otherwise it waits for the next one.
   */
  private interacted = false;
  private disposed = false;
  private readonly timers = new Set<number>();

  /** `SettingsView.autoAdvance` (default on); read with the speech probe in `loadSpeechReady`. */
  private autoAdvanceOn = true;
  /** Bumped by every `renderExercise`; a timer from an earlier render must not act on a later one. */
  private renderEpoch = 0;
  /** The running auto-advance countdown, if any (see `startCountdown`). */
  private countdown: { stop: () => void } | null = null;
  /** A next verse has been started (by button or countdown); blocks a second start. */
  private starting = false;

  constructor(
    private readonly host: PanelHost,
    session: SessionView,
    /**
     * The flow this session belongs to (`state.ts#Flow`). Only a non-`passage`
     * flow shows the Next skip button. Defaults to the session's own passage.
     */
    private readonly flow: Flow = { kind: 'verse', passageId: session.passageId },
  ) {
    this.session = session;

    this.headEl = el('header', { class: 'sm-practice-head' });
    this.contextEl = el('div', { class: 'sm-context' });
    this.exerciseEl = el('div', { class: 'sm-exercise' });

    // `aria-live` on a region that is ALWAYS present, never created on demand:
    // a live region inserted at the same moment as its text is frequently not
    // announced at all, because the announcement is triggered by a mutation
    // inside an existing region. It also holds its own minimum height so the
    // passage does not jump when a verdict appears.
    this.feedbackEl = el('div', {
      class: 'sm-feedback',
      attrs: { 'aria-live': 'assertive', role: 'status' },
    });
    this.actionsEl = el('div', { class: 'sm-exercise-actions' });
    this.dockEl = el('div', { class: 'sm-dock' }, [this.exerciseEl, this.feedbackEl, this.actionsEl]);

    this.queueEl = el('div', { class: 'sm-queue', hidden: true });

    this.root = el('section', { class: 'sm-screen sm-practice' }, [this.headEl, this.queueEl, this.contextEl, this.dockEl]);

    // Whichever blank gets focus (typing, Tab, Enter, a click) scrolls into view
    // and is announced in the dock, so a long passage never loses the user's place.
    this.contextEl.addEventListener('focusin', (ev) => this.onSlotFocus(ev.target));
  }

  /**
   * Attaches to the document and draws.
   *
   * Mounting is a method rather than something the caller does with `.root`
   * because width measurement needs a laid-out element: `getComputedStyle` on
   * a detached node returns nothing useful, and a blank measured before mount
   * gets the fallback estimate instead of the real font. Owning the moment of
   * insertion means the measure pass can be guaranteed to run after it.
   */
  mount(container: HTMLElement): void {
    container.appendChild(this.root);
    this.root.ownerDocument.addEventListener('keydown', this.onDocumentKey);
    if (this.flow.kind === 'run') {
      this.root.ownerDocument.addEventListener('visibilitychange', this.onVisibility);
      if (!this.root.ownerDocument.hidden) this.flow.clock.resume(this.host.now());
      this.startClockTick();
    }
    this.render();
    void this.loadContext();
    void this.loadPassageView();
    void this.loadQueue();
  }

  /**
   * Esc closes practice, unless something else owns it: an open "..." menu or
   * dialog handles its own Escape (and marks it handled with preventDefault).
   * Added in `mount()` and removed in `destroy()`; separate from `keyCleanups`,
   * which are per step.
   *
   * Scoped, because on web the Memory UI shares the document with the reader:
   * only an Escape whose target is inside the Memory app root (`.sm-app`, or
   * this screen when mounted elsewhere) counts, so Escape for a reader popover,
   * search box or tooltip is left alone. An Escape aimed at the page itself
   * (nothing focused) counts too, like `attachLetterKeys`: the picker steps
   * focus nothing when drawn, so focus is usually on the body there.
   */
  private readonly onDocumentKey = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || ev.defaultPrevented || this.disposed) return;
    // Duck-typed, not `instanceof Node`: the panel may live in another realm.
    const target = ev.target as Node | null;
    const scope = this.root.closest('.sm-app') ?? this.root;
    const doc = this.root.ownerDocument;
    const onPage = target === doc.body || target === doc.documentElement;
    if (target === null || typeof target.nodeType !== 'number' || (!onPage && !scope.contains(target))) return;
    if (doc.querySelector('[role="menu"]:not([hidden]), [role="dialog"]:not([hidden]), .sm-modal-backdrop:not([hidden])')) return;
    ev.preventDefault();
    void this.endSession();
  };

  /** The run clock counts only while the window is visible (and this screen is open). */
  private readonly onVisibility = (): void => {
    if (this.flow.kind !== 'run' || this.disposed) return;
    if (this.root.ownerDocument.hidden) this.flow.clock.pause(this.host.now());
    else this.flow.clock.resume(this.host.now());
  };

  /** Redraws the time left once a second while the run's clock is open. */
  private startClockTick(): void {
    if (this.flow.kind !== 'run') return;
    const flow = this.flow;
    const id = window.setInterval(() => {
      if (this.disposed) return;
      this.renderQueue(flow, this.lastQueueLeft);
    }, 1000);
    this.timers.add(id);
  }
  private lastQueueLeft: number | null = null;

  destroy(): void {
    this.disposed = true;
    if (this.flow.kind === 'run') this.flow.clock.pause(this.host.now());
    this.root.ownerDocument.removeEventListener('visibilitychange', this.onVisibility);
    this.root.ownerDocument.removeEventListener('keydown', this.onDocumentKey);
    this.layoutObserver?.disconnect();
    this.layoutObserver = null;
    this.clearKeyHandlers();
    this.countdown?.stop();
    for (const id of this.timers) window.clearTimeout(id);
    this.timers.clear();
    this.root.remove();
  }

  // -------------------------------------------------------------------------
  // Data
  // -------------------------------------------------------------------------

  /**
   * Fetches the surrounding verses.
   *
   * Deliberately not awaited before the first paint. The step itself carries
   * everything needed to start answering, and blocking the exercise behind a
   * context fetch would put a spinner between the user and the thing they
   * pressed a button to do. Context arrives and slots in above.
   */
  private async loadContext(): Promise<void> {
    const reply = await this.host.request({
      type: 'getContext',
      passageId: this.session.passageId,
    });
    if (this.disposed) return;
    if (!reply.ok) {
      // Not fatal: the exercise works without its surroundings, so this is
      // reported quietly rather than replacing the screen with an error.
      this.host.announce(reply.error);
      return;
    }
    this.context = reply.data;

    // The reference (`renderHead`'s title) comes from `this.context` alone -
    // see the header comment - and was otherwise stuck blank in the toolbar
    // until the next unrelated re-render (e.g. the first submitted answer),
    // since nothing here used to touch the head once context arrived. Safe
    // to redraw regardless of `interacted`: unlike `renderContext` below, it
    // never touches the exercise inputs the user may already be typing into.
    this.renderHead();
    if (this.interacted) return;

    this.renderContext();
    this.restoreExerciseFocus();
  }

  /**
   * Fetches the passage's own ladder, for the activity tab strip and the tier
   * label beside the activity name.
   *
   * Deliberately a second, independent request rather than folded into
   * `loadContext` - `getContext` and `getPassageView` answer different
   * questions and one failing must not take the other down with it. Like
   * `loadContext`'s own head redraw, this is safe to apply the moment it
   * arrives, `this.interacted` or not: `renderHead` never touches
   * `contextEl`/`exerciseEl`, so a late arrival here cannot clobber an input
   * the user is mid-typing into.
   */
  private async loadPassageView(): Promise<void> {
    const reply = await this.host.request({
      type: 'getPassageView',
      passageId: this.session.passageId,
    });
    if (this.disposed) return;
    if (!reply.ok) {
      this.host.announce(reply.error);
      return;
    }
    this.passageView = reply.data;
    this.renderHead();
    void this.loadSpeechReady();
  }

  /**
   * Whether "Recite aloud" can be offered in the tab strip. It is not a
   * practice session (it has its own run, `startRecite`), so the tab appears
   * only when speech is ready - the same condition as the passage screen's
   * Recite button - and then opens the recite flow instead of a session.
   */
  private async loadSpeechReady(): Promise<void> {
    const reply = await this.host.request({ type: 'getSettings' });
    if (this.disposed || !reply.ok) return;
    this.autoAdvanceOn = reply.data.autoAdvance !== false;
    const ready = reciteEnabled() && reply.data.speech?.state === 'ready';
    if (ready === this.reciteReady) return;
    this.reciteReady = ready;
    this.renderHead();
  }

  /**
   * Puts the caret back after the passage has been rebuilt underneath it.
   *
   * Only reached on an untouched step, so "back" means the first slot - there
   * is no position to preserve, but there is a focus to not lose.
   */
  private restoreExerciseFocus(): void {
    focusQuietly(this.contextEl.querySelector<HTMLInputElement>('.sm-blank, .sm-fl'));
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private render(): void {
    this.renderHead();
    this.renderContext();
    this.renderExercise();
  }

  private renderHead(): void {
    const step = this.session.step;
    // `refmatch`/`refprovide`: the passage's own reference IS the answer being
    // asked for, so the title must not show it: just the activity name.
    const hidesReference = this.session.rung === 'refprovide' || this.session.rung === 'refmatch';
    const activity = RUNG_LABEL[this.session.rung];
    const reference = this.context?.reference ?? '';
    const title = hidesReference || reference === ''
      ? activity
      : tr('memory.ui.practice.title', '{reference} · {activity}', { reference, activity });

    replace(this.headEl, [
      // Leaving mid-exercise is not "ending" anything: the resume point is
      // written to disk after every verse (see `main.ts`), so coming back
      // picks up later.
      focusedHeader({
        title,
        onClose: () => void this.endSession(),
        closeLabel: tr('memory.ui.practice.closePractice', 'Close practice'),
        menu: this.buildMenu(),
      }),
      step !== null && step.totalSteps > 1
        ? el('div', { class: 'sm-practice-progress' }, [
            el(
              'div',
              {
                class: 'sm-bar sm-bar-slim',
                attrs: {
                  role: 'progressbar',
                  'aria-label': tr('memory.ui.practice.progress', 'Progress'),
                  'aria-valuemin': '0',
                  'aria-valuemax': String(Math.max(step.totalSteps, step.stepNumber)),
                  'aria-valuenow': String(step.stepNumber),
                },
              },
              [
                el('div', {
                  class: 'sm-bar-fill',
                  style: {
                    width: `${(this.doneStep === step.stepNumber ? 1 : stepFraction(step.stepNumber, step.totalSteps)) * 100}%`,
                  },
                }),
              ],
            ),
            el('span', {
              class: 'sm-step-count',
              text: tr('memory.ui.practice.stepCount', '{step} of {total}', {
                step: step.stepNumber,
                total: Math.max(step.totalSteps, step.stepNumber),
              }),
            }),
          ])
        : null,
    ]);
  }

  /**
   * The "..." menu: Switch activity, Skip this verse (queue flows), Show in
   * Bible, and Harder/Easier version when the activity has more than one tier.
   */
  private buildMenu(): HTMLElement {
    const items: MenuItem[] = [];
    if (this.switchTargets().length > 0) {
      items.push({
        label: tr('memory.ui.practice.switchActivity', 'Switch activity'),
        onClick: () => this.openSwitchPicker(),
      });
    }
    if (this.flow.kind !== 'verse') {
      items.push({
        label: tr('memory.ui.practice.skipVerse', 'Skip this verse'),
        onClick: () => void this.skipVerse(),
      });
    }
    items.push({
      label: tr('memory.ui.practice.showInBible', 'Show in Bible'),
      onClick: () => this.showInBible(),
    });
    const { tier, tiers } = this.session;
    if (tiers > 1 && tier + 1 < tiers) {
      items.push({
        label: tr('memory.ui.practice.harderVersion', 'Harder version'),
        onClick: () => void this.changeTier(tier + 1),
      });
    }
    if (tiers > 1 && tier > 0) {
      items.push({
        label: tr('memory.ui.practice.easierVersion', 'Easier version'),
        onClick: () => void this.changeTier(tier - 1),
      });
    }
    return menu({ label: tr('memory.ui.practice.moreOptions', 'More options'), items });
  }

  /** Applicable activities on this verse other than the current one, in ladder order. */
  private switchTargets(): Rung[] {
    if (this.passageView === null) return [];
    return inLadderOrder(this.passageView.rungs)
      .filter((rv) => rv.applicable && rv.rung !== this.session.rung && (rv.rung !== 'recite' || this.reciteReady))
      .map((rv) => rv.rung);
  }

  /** A small modal listing the other activities; each button switches to it. */
  private openSwitchPicker(): void {
    const rungs = this.switchTargets();
    if (rungs.length === 0) return;
    const handle = modal({
      title: tr('memory.ui.practice.switchActivity', 'Switch activity'),
      body: [
        el(
          'div',
          { class: 'sm-switch-list' },
          rungs.map((rung) =>
            button(
              RUNG_LABEL[rung],
              () => {
                handle.close();
                void this.switchActivity(this.session.passageId, rung);
              },
              { class: 'sm-btn' },
            ),
          ),
        ),
      ],
      onClose: () => handle.element.remove(),
    });
    (this.host.overlayRoot ?? document.body).appendChild(handle.element);
    handle.open();
  }

  private showInBible(): void {
    const verseId = this.context?.verses[0]?.verseId ?? this.passageView?.passage.startVerseId;
    if (verseId !== undefined) this.host.openInBible(verseId);
  }

  /** The flow with this verse added to what it has skipped or visited (flows are immutable). */
  private flowWithVisited(): Flow {
    const id = this.session.passageId;
    const f = this.flow;
    switch (f.kind) {
      case 'today':
        return f.skipped.includes(id) ? f : { ...f, skipped: [...f.skipped, id] };
      case 'verse':
        return f;
      case 'run': {
        const key = runKey(id, this.session.rung);
        return f.done.includes(key) ? f : { ...f, done: [...f.done, key] };
      }
      default:
        return f.visited.includes(id) ? f : { ...f, visited: [...f.visited, id] };
    }
  }

  private async skipVerse(): Promise<void> {
    if (this.disposed || this.switchingActivity) return;
    const next = this.flowWithVisited();
    await this.endSession();
    void this.host.startFlow(next);
  }

  private async changeTier(tier: number): Promise<void> {
    if (this.disposed || this.switchingActivity) return;
    const { passageId, rung } = this.session;
    const flow = this.flow;
    await this.endSession();
    void this.host.startSession(passageId, rung, true, tier, flow);
  }

  /**
   * Ends the current session and starts a different one, for "Switch
   * activity" (and the tier changes).
   *
   * The old session is ended *before* the new one starts, and its reply is
   * not inspected - same reasoning as `endSession()` below: the resume point
   * for whatever was in progress is already on disk, and the user has already
   * committed to leaving. What matters here is the ORDER: ending first means
   * the old session id is never in flight at the same time as a new one, so
   * it can never be handed a stray submission after the switch.
   */
  private async switchActivity(passageId: number, rung: Rung): Promise<void> {
    if (this.disposed || this.switchingActivity) return;
    this.switchingActivity = true;

    await this.host.request({
      type: 'endSession',
      sessionId: this.session.sessionId,
    });
    if (this.disposed) return;

    if (rung === 'recite') {
      void startReciteRun(this.host, { kind: 'passage', passageId }, 'tap');
      return;
    }
    void this.host.startSession(passageId, rung, undefined, undefined, this.flow);
  }

  /**
   * Draws the scripture above the exercise.
   *
   * What counts as safe context depends entirely on the step, because for two
   * of the four kinds the surrounding text *is* the answer:
   *
   *   - ordering  - only the verses already placed. `PassageContext.verses`
   *     holds the whole passage including the one being guessed, so rendering
   *     it would print the answer directly above the picker.
   *   - refmatch  - the verse alone, and without its chapter:verse label,
   *     which would otherwise answer the question in the margin.
   *   - blanks / firstletters - the real passage, with the working verse
   *     highlighted. Here the surrounding verses give away nothing and are
   *     exactly the context that makes the exercise worth doing.
   *
   * `PassageContext.after` is empty during an exercise by design. Nothing is
   * rendered for it - no placeholder, no ellipsis, no empty bordered box that
   * reads as a failure to load.
   */
  private renderContext(): void {
    clear(this.contextEl);
    // The measurement list points at nodes that have just been discarded.
    // Left in place it would size elements that are no longer in the document,
    // which is harmless but hides real bugs behind writes that go nowhere.
    this.measured = [];
    this.interacted = false;
    const step = this.session.step;

    if (step === null) {
      this.contextEl.hidden = true;
      return;
    }
    this.contextEl.hidden = false;

    const before = this.context?.before ?? [];

    switch (step.kind) {
      case 'ordering':
        append(this.contextEl, renderPassage(before, () => ({ muted: true })));
        if (step.placed.length === 0 && before.length === 0) {
          this.contextEl.appendChild(
            el('p', {
              class: 'sm-context-note',
              text: tr('memory.ui.practice.startOfPassage', 'Start of the passage.'),
            }),
          );
        }
        append(this.contextEl, renderPassage(step.placed, () => ({})));
        break;

      case 'refmatch':
        // No `before`, no label: both would identify the verse.
        append(
          this.contextEl,
          renderPassage([step.verse], () => ({ current: true, showLabel: false })),
        );
        break;

      case 'refprovide':
        // The words ARE the given here - the whole point is supplying the
        // reference from them - so no label, same as `refmatch`.
        append(
          this.contextEl,
          renderPassage([step.verse], () => ({ current: true, showLabel: false })),
        );
        // The worker (`truncateForProvide`) already cut this at a word
        // boundary - never mid-word - when the verse ran long; this note only
        // says so, it never re-trims anything itself. See `RefProvideStep`'s
        // own doc comment on why the truncation decision belongs to the
        // worker, not the panel.
        if (step.truncatedPreview) {
          this.contextEl.appendChild(
            el('p', {
              class: 'sm-context-note',
              text: tr('memory.ui.practice.shownInPart', '… (shown in part - the reference is asked from what is given)'),
            }),
          );
        }
        break;

      case 'blanks':
        append(this.contextEl, renderPassage(before, () => ({ muted: true })));
        append(this.contextEl, this.renderBlanksPassage(step));
        break;

      case 'firstletters':
        append(this.contextEl, renderPassage(before, () => ({ muted: true })));
        append(
          this.contextEl,
          step.tier === 0 && this.firstLettersStartedFor !== step
            ? this.renderFirstLettersPreview(step)
            : this.renderWorkingPassage(step),
        );
        break;

      default:
        break;
    }

    this.applyMeasuredWidths();
  }

  /**
   * The passage with `step.verse` shown in full and unblanked - `firstletters`
   * tier 0 only, before "Start" is pressed (see `firstLettersStartedFor`).
   *
   * Easy tier shows the verse before asking for it back from memory, so the
   * recall being trained is "read it, then recite it" rather than "guess it
   * cold" - tier 1 skips straight to `renderWorkingPassage` for exactly the
   * opposite reason. Same verse-substitution as `renderWorkingPassage`: the
   * step's own copy stands in for whichever context verse shares its id, so
   * what is read here is exactly what gets hidden once the user presses
   * Start.
   */
  private renderFirstLettersPreview(step: FirstLettersStep): HTMLElement[] {
    const verses = this.context?.verses ?? [step.verse];
    const target = step.verse.verseId;
    return renderPassage(
      verses.map((v) => (v.verseId === target ? step.verse : v)),
      (verse) => (verse.verseId === target ? { current: true } : {}),
    );
  }

  /**
   * The passage with one verse made interactive - `firstletters` only.
   *
   * The interactive verse is rendered in its place inside the passage, not
   * lifted out of it. `verses` comes from the context when we have it and
   * falls back to the single verse the step carries, so the exercise is
   * playable in the window before the context request returns.
   */
  private renderWorkingPassage(step: FirstLettersStep): HTMLElement[] {
    const verses = this.context?.verses ?? [step.verse];
    const target = step.verse.verseId;
    const hidden = hiddenIndicesFor(step);
    const onAllResolved =
      step.answerMode === 'firstLetter'
        ? () => void this.submitHidden(step)
        : undefined;
    const renderWord = this.buildHiddenWordRenderer(hidden, step.answerMode, onAllResolved);

    return renderPassage(
      // Substituting the step's copy of the verse for the context's copy means
      // the word indices the exercise uses always match the words on screen,
      // even if the two arrived from different queries.
      verses.map((v) => (v.verseId === target ? step.verse : v)),
      (verse) =>
        verse.verseId === target
          ? { current: true, renderWord }
          : {},
    );
  }

  /**
   * The passage with `step.verses` made interactive - `blanks`, at any tier.
   *
   * At tier 0 this is a single verse, exactly like `renderWorkingPassage`
   * above; at tier 1 (see `session.ts`) `step.verses` is the whole passage, so
   * every verse in it becomes interactive at once. `this.hiddenCounter` gives
   * each hidden slot, across every verse, a running FLAT position matching the
   * exact order `StepAnswer.words` must be submitted in (`types.ts`'s own
   * documented contract: `step.blanks` in order, each entry's `indices` in
   * order) - `renderPassage` visits each verse's words in ascending order, so
   * counting hidden slots as they render produces that order for free.
   */
  private renderBlanksPassage(step: BlanksStep): HTMLElement[] {
    this.hiddenAnswers = [];
    this.hiddenPending = step.blanks.reduce((n, b) => n + b.indices.length, 0);
    this.hiddenInputs = [];
    this.hiddenCounter = 0;

    const interactive = new Set(step.verses.map((v) => v.verseId));
    const baseVerses = this.context?.verses ?? step.verses;
    const onAllResolved =
      step.answerMode === 'firstLetter' ? () => void this.submitBlanksHidden(step) : undefined;

    return renderPassage(
      baseVerses.map((v) => step.verses.find((sv) => sv.verseId === v.verseId) ?? v),
      (verse) => {
        if (!interactive.has(verse.verseId)) return {};
        const hidden = step.blanks.find((b) => b.verseId === verse.verseId)?.indices ?? [];
        const renderWord = this.buildBlanksWordRenderer(hidden, step.answerMode, onAllResolved);
        return { current: true, renderWord };
      },
    );
  }

  private clearKeyHandlers(): void {
    for (const off of this.keyCleanups) off();
    this.keyCleanups = [];
  }

  /**
   * Scrolls the focused blank to the middle of the view (clear of the sticky
   * dock) and says which blank it is, e.g. "Blank 3 of 40".
   */
  private onSlotFocus(target: EventTarget | null): void {
    if (!(target instanceof HTMLInputElement)) return;
    if (!target.classList.contains('sm-blank') && !target.classList.contains('sm-fl')) return;
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const all = Array.from(this.contextEl.querySelectorAll<HTMLInputElement>('input.sm-blank, input.sm-fl'));
    const index = all.indexOf(target);
    // First-letter mode swaps each answered slot for its word, so the inputs
    // left are only the remaining ones; `slotTotal` is the count at the start.
    const total = Math.max(this.slotTotal, all.length);
    if (index >= 0 && this.slotCounterEl !== null) {
      this.slotCounterEl.textContent = tr('memory.ui.practice.blankCounter', 'Blank {position} of {total}', {
        position: total - all.length + index + 1,
        total,
      });
    }
  }

  /** The "Blank 3 of 40" label inside the dock, when the current step has one. */
  private slotCounterEl: HTMLElement | null = null;
  private slotTotal = 0;

  private renderExercise(): void {
    clear(this.exerciseEl);
    clear(this.actionsEl);
    this.clearKeyHandlers();
    this.slotCounterEl = null;
    this.renderEpoch += 1;
    this.countdown?.stop();
    const typed = this.session.step?.kind === 'blanks' || this.session.step?.kind === 'firstletters';
    this.dockEl.classList.toggle('sm-dock-sticky', typed);
    this.setFeedback(null);

    if (this.summary !== null && this.session.step === null) {
      this.renderResult(this.summary);
      return;
    }

    const step = this.session.step;
    if (step === null) {
      this.exerciseEl.appendChild(
        el('p', { class: 'sm-prompt', text: tr('memory.ui.practice.nothingLeft', 'Nothing left to do in this session.') }),
      );
      this.actionsEl.appendChild(
        button(tr('memory.ui.practice.done', 'Done'), () => void this.endSession(), { class: 'sm-btn sm-btn-primary' }),
      );
      return;
    }

    switch (step.kind) {
      case 'ordering':
        this.renderOrdering(step);
        break;
      case 'refmatch':
        this.renderRefMatch(step);
        break;
      case 'blanks':
        this.renderBlanks(step);
        break;
      case 'firstletters':
        this.renderFirstLetters(step);
        break;
      case 'refprovide':
        this.renderRefProvide(step);
        break;
      default:
        return;
    }

    // Typed steps: a live "Blank 3 of 40" so the user always knows where they are.
    if (typed && this.contextEl.querySelector('input.sm-blank, input.sm-fl') !== null) {
      this.slotTotal = this.contextEl.querySelectorAll('input.sm-blank, input.sm-fl').length;
      this.slotCounterEl = el('span', { class: 'sm-slot-counter' });
      this.exerciseEl.appendChild(this.slotCounterEl);
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && this.contextEl.contains(active)) this.onSlotFocus(active);
    }
  }

  // -------------------------------------------------------------------------
  // ordering - the next-verse picker
  // -------------------------------------------------------------------------

  /**
   * Candidates as previews of real text, chosen with one click or one Enter.
   *
   * No submit button. The user has made a choice the moment they press a
   * candidate, and an extra "confirm" step buys nothing except a second place
   * to lose your keyboard focus.
   */
  private renderOrdering(step: OrderingStep): void {
    const only = step.candidates.length === 1 ? step.candidates[0]! : null;
    if (only !== null) {
      // One verse left: there is nothing to choose, so no question. It is shown as placed and then
      // submitted exactly like a click, so scoring and step counts are the core's, unchanged.
      const placed = el('button', {
        class: 'sm-choice sm-choice-placed',
        attrs: { 'data-verse-id': String(only.verseId) },
        disabled: true,
      });
      placed.type = 'button';
      append(placed, [
        el('span', { class: 'sm-choice-text', text: only.truncated ? `${only.preview}…` : only.preview }),
        el('span', { class: 'sm-choice-mark', attrs: { 'aria-hidden': 'true' } }),
      ]);
      this.exerciseEl.appendChild(
        el('ul', { class: 'sm-choices', attrs: { 'aria-label': tr('memory.ui.practice.placedVerse', 'Placed') } }, [
          el('li', {}, [placed]),
        ]),
      );
      this.markStepDone(step);
      this.setFeedback(tr('memory.ui.practice.lastVersePlaced', 'Last verse placed.'), 'good');
      const epoch = this.renderEpoch;
      this.after(AUTO_PLACE_MS, () => {
        if (epoch === this.renderEpoch) void this.pickOrdering(step, only.verseId, placed);
      });
      return;
    }

    this.exerciseEl.appendChild(
      el('h2', { class: 'sm-prompt', text: tr('memory.ui.practice.whichVerseNext', 'Which verse comes next?') }),
    );

    const list = el('ul', {
      class: 'sm-choices',
      attrs: { 'aria-label': tr('memory.ui.practice.chooseNextVerse', 'Choose the next verse') },
    });

    const buttons: HTMLButtonElement[] = [];

    step.candidates.forEach((candidate, index) => {
      const choice = el('button', {
        class: 'sm-choice',
        attrs: { 'data-verse-id': String(candidate.verseId) },
      });
      choice.type = 'button';
      append(choice, [
        // The letter is a keyboard-shortcut hint, not part of the scripture
        // text, so it is `aria-hidden` the same way the verdict mark is - a
        // screen reader already gets the candidate's text as the button's
        // accessible name and needs no separate announcement for a shortcut
        // it cannot use anyway.
        el('span', {
          class: 'sm-choice-letter',
          text: letterFor(index),
          attrs: { 'aria-hidden': 'true' },
        }),
        // The truncation mark is folded straight into the text rather than
        // drawn as a trailing sibling element. A sibling span sits outside the
        // text's own line flow, so on a preview that wraps it can land at the
        // top-right corner of the button looking like an unrelated control -
        // exactly the "faint dots, like a menu?" the task 0004 review flagged.
        el('span', {
          class: 'sm-choice-text',
          text: candidate.truncated ? `${candidate.preview}…` : candidate.preview,
        }),
        el('span', { class: 'sm-choice-mark', attrs: { 'aria-hidden': 'true' } }),
      ]);
      choice.addEventListener('click', () => void this.pickOrdering(step, candidate.verseId, choice));
      buttons.push(choice);
      list.appendChild(el('li', {}, [choice]));
    });

    // Buttons are already reachable with Tab; arrows are added on top because
    // in a list of four or five options Tab is a poor fit - it walks out of the
    // group at the end instead of wrapping, and there is no way back but
    // Shift+Tab. Roving arrows make the group behave like the list it looks
    // like, and Home/End reach the extremes.
    attachListKeys(list, buttons);
    // A second, independent shortcut on top of the arrows: pressing the
    // candidate's own letter (A, B, C, ...) picks it outright, from anywhere
    // in the list, without first moving focus onto it.
    this.keyCleanups.push(attachLetterKeys(list, buttons, () => this.busy));

    this.exerciseEl.appendChild(list);
    this.exerciseEl.appendChild(this.letterHint(buttons.length));
  }

  /** One line telling the user the letters on the choices are keys too. */
  private letterHint(count: number): HTMLElement {
    const last = letterFor(Math.max(0, count - 1));
    return el('p', {
      class: 'sm-hint',
      text: tr('memory.ui.practice.letterHint', 'Click an answer, or press its letter (A to {last}).', { last }),
    });
  }

  private async pickOrdering(
    step: OrderingStep,
    verseId: number,
    choice: HTMLButtonElement,
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;

    const reply = await this.submit({ kind: 'ordering', verseId });
    if (this.disposed) return;
    if (reply === null) {
      this.busy = false;
      return;
    }

    const { result } = reply;

    if (result.correct) {
      this.busy = false;
      choice.classList.add('sm-choice-correct');
      this.setFeedback(tr('memory.ui.practice.yes', 'Yes.'), 'good');
      // A short pause before the next step so the confirmation is actually
      // seen. Without it the screen changes at the same instant as the click
      // and the user cannot tell whether they were right or the picker simply
      // moved on.
      this.afterCorrectPick(reply.summary);
      return;
    }

    // Wrong, and the picker blocks. The DOM is deliberately NOT re-rendered
    // here: re-rendering would replace the very button the mark is on, which
    // is the one piece of information the mark exists to carry. `busy` stays
    // true for the whole of the transient wrong-mark window rather than being
    // cleared immediately: a second pick - mouse or letter key - landing while
    // the "not that one" mark is still showing would submit against a step
    // that, from the user's perspective, has not finished telling them
    // anything yet.
    choice.classList.add('sm-choice-wrong');
    this.setFeedback(tr('memory.ui.practice.notThatOne', 'Not that one. Try again.'), 'bad');

    this.after(WRONG_MARK_MS, () => {
      this.busy = false;
      choice.classList.remove('sm-choice-wrong');
      this.setFeedback(null);
      // If the retried step is not the same set of candidates after all, the
      // displayed list is stale and has to be rebuilt. Normally it is
      // identical and nothing happens.
      const next = this.session.step;
      if (next !== null && next.kind === 'ordering' && !sameCandidates(step, next)) {
        this.renderAfterStepChange();
      } else {
        focusQuietly(choice);
      }
    });
  }

  // -------------------------------------------------------------------------
  // refmatch - which reference is this?
  // -------------------------------------------------------------------------

  private renderRefMatch(step: RefMatchStep): void {
    this.exerciseEl.appendChild(
      el('h2', { class: 'sm-prompt', text: tr('memory.ui.practice.whichReference', 'Which reference is this?') }),
    );

    const list = el('ul', {
      class: 'sm-choices sm-choices-compact',
      attrs: { 'aria-label': tr('memory.ui.practice.chooseReference', 'Choose the reference') },
    });
    const buttons: HTMLButtonElement[] = [];

    step.candidates.forEach((candidate, index) => {
      const choice = el('button', { class: 'sm-choice' });
      choice.type = 'button';
      append(choice, [
        // Same letter hint as the ordering picker, and for the same reason -
        // see `renderOrdering`'s own comment on why it is `aria-hidden`.
        el('span', {
          class: 'sm-choice-letter',
          text: letterFor(index),
          attrs: { 'aria-hidden': 'true' },
        }),
        el('span', { class: 'sm-choice-text', text: candidate.reference }),
        el('span', { class: 'sm-choice-mark', attrs: { 'aria-hidden': 'true' } }),
      ]);
      choice.addEventListener('click', () =>
        void this.pickRefMatch(candidate.id, choice),
      );
      buttons.push(choice);
      list.appendChild(el('li', {}, [choice]));
    });

    attachListKeys(list, buttons);
    // The same shared letter-shortcut helper `renderOrdering` uses - see its
    // own comment on `attachLetterKeys` for why the keydown logic lives in
    // one place rather than being copied here.
    this.keyCleanups.push(attachLetterKeys(list, buttons, () => this.busy));
    this.exerciseEl.appendChild(list);
    this.exerciseEl.appendChild(this.letterHint(buttons.length));
  }

  private async pickRefMatch(id: string, choice: HTMLButtonElement): Promise<void> {
    if (this.busy) return;
    this.busy = true;

    const reply = await this.submit({ kind: 'refmatch', id });
    if (this.disposed) return;
    if (reply === null) {
      this.busy = false;
      return;
    }

    if (reply.result.correct) {
      this.busy = false;
      choice.classList.add('sm-choice-correct');
      this.setFeedback(tr('memory.ui.practice.yes', 'Yes.'), 'good');
      this.afterCorrectPick(reply.summary);
      return;
    }

    // Wrong, and the picker blocks - see `pickOrdering`'s own comment on why
    // `busy` stays true for the whole of the transient wrong-mark window
    // rather than being cleared immediately: a letter-key or mouse pick
    // landing while the "not that one" mark is still showing must not submit
    // against a step that, from the user's perspective, has not finished
    // telling them anything yet.
    choice.classList.add('sm-choice-wrong');
    this.setFeedback(tr('memory.ui.practice.notThatOne', 'Not that one. Try again.'), 'bad');
    this.after(WRONG_MARK_MS, () => {
      this.busy = false;
      choice.classList.remove('sm-choice-wrong');
      this.setFeedback(null);
      focusQuietly(choice);
    });
  }

  // -------------------------------------------------------------------------
  // refprovide - type the reference from memory
  // -------------------------------------------------------------------------

  /**
   * A single text field, graded worker-side (`session.ts#submitRefProvide`) -
   * this view never judges the typed text itself, only displays the verdict
   * it is handed back.
   */
  private renderRefProvide(step: RefProvideStep): void {
    this.exerciseEl.appendChild(
      el('h2', { class: 'sm-prompt', text: tr('memory.ui.practice.whatReference', 'What is the reference?') }),
    );

    const input = el('input', {
      class: 'sm-input sm-ref-input',
      type: 'text',
      placeholder: tr('memory.ui.practice.referencePlaceholder', 'e.g. John 3:16'),
      attrs: {
        autocomplete: 'off',
        autocapitalize: 'off',
        autocorrect: 'off',
        spellcheck: 'false',
        'aria-label': tr('memory.ui.practice.typeReference', 'Type the reference'),
      },
    });

    const submitText = () => void this.submitRefProvide(step, input);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitText();
    });

    this.exerciseEl.appendChild(input);
    this.actionsEl.appendChild(
      button(tr('memory.ui.practice.check', 'Check'), submitText, { class: 'sm-btn sm-btn-primary' }),
    );
    focusQuietly(input);
  }

  /**
   * Submits whatever is typed - including an empty field - and lets the
   * worker be the one to call it unrecognised (`session.ts#submitRefProvide`
   * treats a blank/unparseable string identically). Stopping an empty
   * submission locally, as an earlier rough version of this did, would give
   * an empty box no feedback at all and diverge from the worker's own D5
   * contract for no benefit.
   */
  private async submitRefProvide(step: RefProvideStep, input: HTMLInputElement): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const text = input.value.trim();

    const reply = await this.submit({ kind: 'refprovide', text });
    if (this.disposed) return;
    this.busy = false;
    if (reply === null) return;

    // Per resolved decision D5: an unrecognised reference re-prompts the SAME
    // step without penalty - it is not a wrong answer, so no verdict beyond
    // "try again" is shown, the step is never advanced, and - unlike the
    // graded-wrong case below - what the user typed is left exactly as it
    // was, still focused, so a near-miss (a typo, a missing colon) can be
    // fixed in place rather than retyped from scratch.
    if (reply.result.unrecognized) {
      this.setFeedback(tr('memory.ui.practice.unrecognisedReference', "I don't recognise that reference — try 'John 3:16'."), 'bad');
      focusQuietly(input);
      return;
    }

    if (reply.result.correct) {
      this.setFeedback(tr('memory.ui.practice.yes', 'Yes.'), 'good');
      this.afterCorrectPick(reply.summary);
      return;
    }

    // Recognised but wrong: graded immediately, single attempt, same as
    // `blanks`/`firstletters` - so the same "show what was missed, wait for
    // an explicit Next" pattern applies rather than the picker's quick
    // auto-advance, since there is a correct reference to actually read here.
    const correct = this.correctReferenceFor(step);
    this.setFeedback(
      correct
        ? tr('memory.ui.practice.notQuiteItsRef', "Not quite — it's {reference}.", { reference: correct })
        : tr('memory.ui.practice.notQuite', 'Not quite.'),
      'bad',
    );
    this.appendAdvanceButton(reply.summary);
  }

  /**
   * The correct reference for `step.verse`, built from the passage's own
   * `PassageContext.reference` (e.g. "1 John 3:1-21") plus the verse's own
   * `chapter:verse` label - never from anything the panel infers about the
   * verse's WORDS, since `refprovide` is graded from the typed text, not the
   * words (see `RefProvideStep`'s doc comment).
   *
   * `null` when the context has not arrived yet (a fast wrong answer,
   * arriving before `loadContext`'s reply) or its `reference` does not end in
   * the expected "chapter:verse[-verse]" shape - the feedback line falls back
   * to a bare "Not quite." rather than showing something wrong or half-built.
   */
  private correctReferenceFor(step: RefProvideStep): string | null {
    const reference = this.context?.reference ?? null;
    if (reference === null) return null;
    const match = /^(.+?)\s+(\d+)(?::\d+)?(?:-[\d:]+)?$/.exec(reference);
    const book = match?.[1];
    if (!book) return null;
    // A passage inside one chapter labels its verses with bare numbers ("6"):
    // the chapter then comes from the passage's own reference.
    const label = step.verse.label.includes(':') ? step.verse.label : `${match?.[2]}:${step.verse.label}`;
    return `${book} ${label}`;
  }

  // -------------------------------------------------------------------------
  // blanks / firstletters - one hidden-word mechanic, per `Step.answerMode`
  // -------------------------------------------------------------------------

  /**
   * `firstletters` tier 0 only: the step (by reference) for which "Start" has
   * been pressed, i.e. the verse is already blanked. Tier 1 never consults
   * this - it goes straight to blanks, per D-firstletters (`types.ts`'s
   * `FirstLettersStep.tier` doc comment).
   *
   * Keyed by step object identity rather than a plain boolean so it resets
   * itself for free: `submitStep`/`startSession` replies are freshly parsed
   * JSON, so a genuinely new step is never `===` the old one, while a
   * re-render of the SAME step (a late `getContext` arrival, for instance)
   * keeps comparing equal and does not re-show the preview out from under an
   * already-started exercise.
   */
  private firstLettersStartedFor: FirstLettersStep | null = null;

  /** Every element whose width is measured, paired with the text to measure. */
  private measured: { node: HTMLElement; text: string }[] = [];

  /** Answers gathered so far, indexed by `verse.words` position (both modes). */
  private hiddenAnswers: string[] = [];
  /** How many hidden slots are still unresolved, in `firstLetter` mode. */
  private hiddenPending = 0;
  /** Live `<input>` elements, in ascending word-index order, in `fullWord` mode. */
  private hiddenInputs: HTMLInputElement[] = [];
  /**
   * `blanks` only: the running count of hidden slots rendered so far, across
   * every verse of the step. Each slot's `data-word-index` and its position in
   * `hiddenAnswers` is this counter's value at the moment it renders, which is
   * what makes it a FLAT position rather than a word index - see
   * `renderBlanksPassage`'s doc comment for why that ordering matches the
   * worker's flattened `StepAnswer.words` contract for free. Reset once per
   * step in `renderBlanksPassage`, not per verse.
   */
  private hiddenCounter = 0;

  /**
   * Builds the per-word renderer for `firstletters` - a single verse, keyed by
   * its own word index directly (there is only one verse in play, so a word
   * index is already unambiguous). `blanks` has its own renderer,
   * `buildBlanksWordRenderer` below, because a `blanks` step can now cover
   * more than one verse (tier 1) and a bare word index would collide between
   * them.
   *
   * `onAllResolved` is provided only in `firstLetter` mode, where there is no
   * Check button: the step submits itself the instant the last hidden word is
   * decided.
   */
  private buildHiddenWordRenderer(
    hidden: HiddenWords,
    answerMode: AnswerMode,
    onAllResolved: (() => void) | undefined,
  ): WordRenderer {
    const hiddenSet = new Set(hidden.hiddenIndices);
    this.hiddenAnswers = [];
    this.hiddenPending = hidden.hiddenIndices.length;
    this.hiddenInputs = [];
    this.measured = [];

    return (word, index) => {
      if (!hiddenSet.has(index)) {
        this.hiddenAnswers[index] = word;
        return plainWord(word);
      }

      // A token with no letters or digits at all - a lone dash, a stray
      // bracket - has no initial to ask for and nothing to type. Printing it
      // outright is better than presenting a box that cannot be answered.
      if (word.trim() === '' || firstLetterMissing(word)) {
        this.hiddenAnswers[index] = word;
        this.hiddenPending -= 1;
        return plainWord(word);
      }

      const position = hidden.hiddenIndices.indexOf(index);
      const label = tr('memory.ui.practice.missingWord', 'Missing word {position} of {total}', {
        position: position + 1,
        total: hidden.hiddenIndices.length,
      });

      if (answerMode === 'firstLetter') {
        const input = el('input', {
          class: 'sm-fl',
          type: 'text',
          attrs: {
            maxlength: '1',
            autocomplete: 'off',
            autocapitalize: 'off',
            autocorrect: 'off',
            spellcheck: 'false',
            'aria-label': label,
            'data-word-index': String(index),
          },
          // Deliberately no `placeholder`: v0 showed the initial here, which
          // made this a copy exercise rather than a recall one - see the file
          // header and the task 0004 review, point 1. The box stays empty
          // until the user types into it.
        });
        const slot = slotFor(input);
        this.measured.push({ node: slot, text: word });

        input.addEventListener('input', () => {
          this.interacted = true;
          if (input.value === '') return;
          const correct = matchesFirstLetter(input.value, word);
          this.hiddenAnswers[index] = correct ? word : input.value;
          const next = nextSlotAfter(input);
          fillSlot(input, correct ? correctWord(word, index) : missedWord(word, input.value));
          this.hiddenPending -= 1;
          this.setFeedback(correct ? null : tr('memory.ui.practice.missedWord', 'Missed: {word}', { word }), 'bad');
          if (this.hiddenPending > 0) {
            focusQuietly(next);
            return;
          }
          onAllResolved?.();
        });
        input.addEventListener('keydown', (ev) => {
          // Enter with nothing typed skips forward rather than submitting an
          // empty answer for a word the user is still thinking about.
          if (ev.key === 'Enter' && input.value === '') {
            ev.preventDefault();
            // Past the last slot, wrap to the first one still open rather than
            // dropping focus to the page.
            const open = Array.from(this.contextEl.querySelectorAll<HTMLInputElement>('.sm-fl'));
            focusQuietly(nextSlotAfter(input) ?? open.find((o) => o !== input && o.value === '') ?? input);
          }
        });
        return slot;
      }

      // `fullWord`: a normal text box, confirmed by the Check button.
      const input = el('input', {
        class: 'sm-blank',
        type: 'text',
        attrs: {
          autocomplete: 'off',
          autocapitalize: 'off',
          autocorrect: 'off',
          spellcheck: 'false',
          enterkeyhint: 'next',
          'aria-label': label,
          'data-word-index': String(index),
        },
      });
      const slot = slotFor(input);
      this.measured.push({ node: slot, text: word });
      this.hiddenInputs.push(input);

      input.addEventListener('input', () => {
        this.interacted = true;
        this.keepCaretVisible(input);
      });
      input.addEventListener('keydown', (ev) => this.onFullWordKey(ev, input));
      return slot;
    };
  }

  /**
   * The per-word renderer for one verse of a `blanks` step.
   *
   * `hiddenIndices` is that ONE verse's own hidden word indices (a `blanks`
   * entry's `indices`, per `types.ts`'s per-verse-ascending contract) - not
   * the whole step's. Every hidden slot claims the next value of
   * `this.hiddenCounter`, shared across every verse `renderBlanksPassage`
   * builds one of these for, so `hiddenAnswers` and each input's
   * `data-word-index` end up keyed by a position that is unique across the
   * whole step rather than by a word index that is only unique within one
   * verse.
   *
   * Deliberately does not reset `hiddenAnswers` / `hiddenPending` /
   * `hiddenInputs` / `measured` itself - `renderBlanksPassage` resets those
   * ONCE for the whole step, before building the first verse's renderer,
   * because several of these run in sequence sharing that state.
   */
  private buildBlanksWordRenderer(
    hiddenIndices: number[],
    answerMode: AnswerMode,
    onAllResolved: (() => void) | undefined,
  ): WordRenderer {
    const hiddenSet = new Set(hiddenIndices);

    return (word, index) => {
      if (!hiddenSet.has(index)) return plainWord(word);

      // A token with no letters or digits at all - a lone dash, a stray
      // bracket - has no initial to ask for and nothing to type. Printing it
      // outright is better than presenting a box that cannot be answered.
      if (word.trim() === '' || firstLetterMissing(word)) {
        const key = this.hiddenCounter++;
        this.hiddenAnswers[key] = word;
        this.hiddenPending -= 1;
        return plainWord(word);
      }

      const key = this.hiddenCounter++;
      const position = hiddenIndices.indexOf(index);
      const label = tr('memory.ui.practice.missingWord', 'Missing word {position} of {total}', {
        position: position + 1,
        total: hiddenIndices.length,
      });

      if (answerMode === 'firstLetter') {
        const input = el('input', {
          class: 'sm-fl',
          type: 'text',
          attrs: {
            maxlength: '1',
            autocomplete: 'off',
            autocapitalize: 'off',
            autocorrect: 'off',
            spellcheck: 'false',
            'aria-label': label,
            'data-word-index': String(key),
          },
          // Deliberately no `placeholder` - see `buildHiddenWordRenderer`'s
          // own comment on the same choice.
        });
        const slot = slotFor(input);
        this.measured.push({ node: slot, text: word });

        input.addEventListener('input', () => {
          this.interacted = true;
          if (input.value === '') return;
          const correct = matchesFirstLetter(input.value, word);
          this.hiddenAnswers[key] = correct ? word : input.value;
          const next = nextSlotAfter(input);
          fillSlot(input, correct ? correctWord(word, key) : missedWord(word, input.value));
          this.hiddenPending -= 1;
          this.setFeedback(correct ? null : tr('memory.ui.practice.missedWord', 'Missed: {word}', { word }), 'bad');
          if (this.hiddenPending > 0) {
            focusQuietly(next);
            return;
          }
          onAllResolved?.();
        });
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && input.value === '') {
            ev.preventDefault();
            const open = Array.from(this.contextEl.querySelectorAll<HTMLInputElement>('.sm-fl'));
            focusQuietly(nextSlotAfter(input) ?? open.find((o) => o !== input && o.value === '') ?? input);
          }
        });
        return slot;
      }

      // `fullWord`: a normal text box, confirmed by the Check button.
      const input = el('input', {
        class: 'sm-blank',
        type: 'text',
        attrs: {
          autocomplete: 'off',
          autocapitalize: 'off',
          autocorrect: 'off',
          spellcheck: 'false',
          enterkeyhint: 'next',
          'aria-label': label,
          'data-word-index': String(key),
        },
      });
      const slot = slotFor(input);
      this.measured.push({ node: slot, text: word });
      this.hiddenInputs.push(input);

      input.addEventListener('input', () => {
        this.interacted = true;
        this.keepCaretVisible(input);
      });
      input.addEventListener('keydown', (ev) => this.onFullWordKey(ev, input));
      return slot;
    };
  }

  private renderBlanks(step: BlanksStep): void {
    const count = step.blanks.reduce((n, b) => n + b.indices.length, 0);
    const wholePassage = step.verses.length > 1;

    this.exerciseEl.appendChild(
      el('h2', {
        class: 'sm-prompt',
        text:
          step.answerMode === 'firstLetter'
            ? wholePassage
              ? tr(
                  'memory.ui.practice.blanksFirstLetterWhole',
                  'Type the first letter of each missing word across the whole passage.',
                )
              : tr(
                  'memory.ui.practice.blanksFirstLetterVerse',
                  'Type the first letter of each missing word in the highlighted verse.',
                )
            : wholePassage
              ? tr(
                  'memory.ui.practice.blanksWordsWhole',
                  'Type the missing {count, plural, one {word} other {words}} across the whole passage.',
                  { count },
                )
              : tr(
                  'memory.ui.practice.blanksWordsVerse',
                  'Type the missing {count, plural, one {word} other {words}} in the highlighted verse.',
                  { count },
                ),
      }),
    );

    if (step.answerMode === 'firstLetter') {
      this.exerciseEl.appendChild(
        el('p', {
          class: 'sm-hint',
          text: wholePassage
            ? tr(
                'memory.ui.practice.hintLetterWhole',
                'No preview this time - a correct letter reveals the word and moves on, verse after verse.',
              )
            : tr('memory.ui.practice.hintLetterVerse', 'A correct letter reveals the word and moves on.'),
        }),
      );
      focusQuietly(this.contextEl.querySelector<HTMLInputElement>('.sm-fl'));
      return;
    }

    this.exerciseEl.appendChild(
      el('p', {
        class: 'sm-hint',
        text: wholePassage
          ? tr(
              'memory.ui.practice.hintEnterBlankWhole',
              'No preview this time - Enter moves to the next blank, across verses in order; Enter on the last one checks the whole passage.',
            )
          : tr(
              'memory.ui.practice.hintEnterBlankVerse',
              'Enter moves to the next blank; Enter on the last one checks your answer.',
            ),
      }),
    );
    this.actionsEl.appendChild(
      button(tr('memory.ui.practice.check', 'Check'), () => void this.submitBlanksHidden(step), { class: 'sm-btn sm-btn-primary' }),
    );
    focusQuietly(this.hiddenInputs[0] ?? null);
  }

  private renderFirstLetters(step: FirstLettersStep): void {

    // Easy tier's preview: the verse in full, read before it is asked for
    // back. Tier 1 never reaches this branch - `renderContext` sends it
    // straight to the blanked rendering, which is what makes the two tiers
    // look different, and the prompt below says so.
    if (step.tier === 0 && this.firstLettersStartedFor !== step) {
      this.exerciseEl.appendChild(
        el('h2', { class: 'sm-prompt', text: tr('memory.ui.practice.readThenStart', 'Read the verse, then press Start.') }),
      );
      this.exerciseEl.appendChild(
        el('p', {
          class: 'sm-hint',
          text: tr('memory.ui.practice.startHint', 'Start hides every word so you can recite it from memory.'),
        }),
      );
      const startButton = button(tr('memory.ui.practice.start', 'Start'), () => this.startFirstLetters(step), { class: 'sm-btn sm-btn-primary' });
      this.actionsEl.appendChild(startButton);
      focusQuietly(startButton);
      return;
    }

    if (step.answerMode === 'firstLetter') {
      this.exerciseEl.appendChild(
        el('h2', {
          class: 'sm-prompt',
          text: tr('memory.ui.practice.typeFirstLetterEachWord', 'Type the first letter of each word ({count} in this verse).', {
            count: step.verse.words.length,
          }),
        }),
      );
      this.exerciseEl.appendChild(
        el('p', {
          class: 'sm-hint',
          text:
            step.tier === 0
              ? tr(
                  'memory.ui.practice.hintWholeWordEasy',
                  'A correct letter reveals the whole word. There is one attempt per word.',
                )
              : tr(
                  'memory.ui.practice.hintWholeWordHard',
                  'No preview this time - a correct letter reveals the whole word. There is one attempt per word.',
                ),
        }),
      );
      focusQuietly(this.contextEl.querySelector<HTMLInputElement>('.sm-fl'));
      return;
    }

    this.exerciseEl.appendChild(
      el('h2', {
        class: 'sm-prompt',
        text: tr(
          'memory.ui.practice.typeEveryWord',
          'Type every word in the verse ({count, plural, one {# word} other {# words}}).',
          { count: step.verse.words.length },
        ),
      }),
    );
    this.exerciseEl.appendChild(
      el('p', {
        class: 'sm-hint',
        text:
          step.tier === 0
            ? tr(
                'memory.ui.practice.hintEnterWordEasy',
                'Enter moves to the next word; Enter on the last one checks your answer.',
              )
            : tr(
                'memory.ui.practice.hintEnterWordHard',
                'No preview this time - Enter moves to the next word; Enter on the last one checks your answer.',
              ),
      }),
    );
    this.actionsEl.appendChild(
      button(tr('memory.ui.practice.check', 'Check'), () => void this.submitHidden(step), { class: 'sm-btn sm-btn-primary' }),
    );
    focusQuietly(this.hiddenInputs[0] ?? null);
  }

  /**
   * Blanks the verse and hands focus to the first slot - `firstletters` tier
   * 0's "Start" button. Re-renders just the context and exercise (not the
   * whole head/progress chrome) because nothing about the step itself has
   * changed, only how much of it is shown.
   */
  private startFirstLetters(step: FirstLettersStep): void {
    if (this.disposed || this.firstLettersStartedFor === step) return;
    this.firstLettersStartedFor = step;
    this.renderContext();
    this.renderExercise();
  }

  /**
   * Enter walks the full-word inputs; Enter on the last one submits.
   *
   * Tab already does the walking, so this is not the only way through - it is
   * the way that does not require the user to know that a passage full of
   * inline inputs is a tab sequence. Shift+Enter goes back for symmetry.
   */
  private onFullWordKey(ev: KeyboardEvent, input: HTMLInputElement): void {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();

    const index = this.hiddenInputs.indexOf(input);
    const step = this.session.step;
    if (index < 0 || step === null || (step.kind !== 'blanks' && step.kind !== 'firstletters')) return;

    if (ev.shiftKey) {
      focusQuietly(this.hiddenInputs[index - 1] ?? input);
      return;
    }
    const next = this.hiddenInputs[index + 1];
    if (next) {
      focusQuietly(next);
      return;
    }
    if (step.kind === 'blanks') void this.submitBlanksHidden(step);
    else void this.submitHidden(step);
  }

  /**
   * Keeps the caret in view in an overtyped input WITHOUT resizing anything.
   *
   * The box is a fixed-width slot (see `slotFor`); resizing it mid-typing
   * would reflow every later word on the line, which is the bug this replaced
   * (`growBlank`). The input scrolls its own text instead - browsers already
   * do this for the caret, and the explicit nudge covers the case where a
   * paste or IME commit leaves the scroll position short of the end.
   */
  private keepCaretVisible(input: HTMLInputElement): void {
    if (input.selectionStart === input.value.length) input.scrollLeft = input.scrollWidth;
  }

  /**
   * Submits a `firstletters` step, in either answer mode.
   *
   * In `fullWord` mode this is called from the Check button; in `firstLetter`
   * mode it is called automatically once every slot has resolved, and by then
   * `this.hiddenAnswers` is already complete because each slot writes into it
   * as it resolves. Still keyed by word index directly - `firstletters` is
   * always a single verse, so a word index is already unambiguous. `blanks`
   * has its own version, `submitBlanksHidden` below, keyed by the flat
   * position `buildBlanksWordRenderer` assigns instead.
   */
  private async submitHidden(step: FirstLettersStep): Promise<void> {
    if (this.busy) return;
    this.busy = true;

    if (step.answerMode === 'fullWord') {
      for (const input of this.hiddenInputs) {
        const index = Number(input.dataset['wordIndex']);
        this.hiddenAnswers[index] = input.value.trim();
      }
    }

    const hidden = hiddenIndicesFor(step);
    const words = step.verse.words.map((_, i) => this.hiddenAnswers[i] ?? '');

    const reply = await this.submit({ kind: 'firstletters', words });
    if (this.disposed) return;
    this.busy = false;
    if (reply === null) return;

    const wrong = resolveWrongPositions(reply.result, hidden.hiddenIndices);

    if (step.answerMode === 'fullWord') {
      // Live `<input>`s are still on screen; replace each with its verdict.
      this.hiddenInputs.forEach((input, position) => {
        const wordIndex = hidden.hiddenIndices[position] ?? -1;
        const answer = revealedWord(reply.result, hidden, position, wordIndex, step.verse.words);
        const typed = input.value.trim();
        const missed = wrong.has(position);
        fillSlot(input, missed ? missedWord(answer, typed) : correctWord(answer, wordIndex));
      });
      this.hiddenInputs = [];
    } else {
      // `firstLetter` mode already replaced every slot as it resolved. The
      // worker's verdict is authoritative even where the panel already drew a
      // conclusion: if it marks a word wrong that the local first-letter check
      // accepted - a homograph, a normalisation difference - the display is
      // corrected to agree with the score the user is about to be given.
      wrong.forEach((position) => {
        const wordIndex = hidden.hiddenIndices[position] ?? -1;
        const node = this.contextEl.querySelector<HTMLElement>(
          `.sm-word-ok[data-word-index="${wordIndex}"]`,
        );
        const word = step.verse.words[wordIndex];
        if (node && word !== undefined) {
          node.replaceWith(missedWord(word, this.hiddenAnswers[wordIndex] ?? ''));
        }
      });
    }

    this.reportTyped(wrong.size, hidden.hiddenIndices.length, reply.summary);
  }

  /**
   * Submits a `blanks` step, at any tier, in either answer mode.
   *
   * The answer is built by reading `this.hiddenAnswers` in flat order (0, 1,
   * 2, ...) rather than by word index - exactly the order
   * `renderBlanksPassage`'s doc comment describes, and exactly what
   * `StepAnswer.words` for `blanks` is documented (`types.ts`) to expect.
   * `StepResult.wrong` for `blanks` is likewise already a set of flat
   * positions (see `session.ts#submitBlanks`), so unlike `submitHidden` above
   * there is no `resolveWrongPositions` translation step - the worker's
   * answer is already in the panel's own coordinate space.
   */
  private async submitBlanksHidden(step: BlanksStep): Promise<void> {
    if (this.busy) return;
    this.busy = true;

    if (step.answerMode === 'fullWord') {
      for (const input of this.hiddenInputs) {
        const key = Number(input.dataset['wordIndex']);
        this.hiddenAnswers[key] = input.value.trim();
      }
    }

    const total = step.blanks.reduce((n, b) => n + b.indices.length, 0);
    const words = Array.from({ length: total }, (_, i) => this.hiddenAnswers[i] ?? '');

    const reply = await this.submit({ kind: 'blanks', words });
    if (this.disposed) return;
    this.busy = false;
    if (reply === null) return;

    const wrong = new Set(reply.result.wrong);
    const revealed = reply.result.reveal?.words ?? [];

    if (step.answerMode === 'fullWord') {
      // Live `<input>`s are still on screen; replace each with its verdict.
      this.hiddenInputs.forEach((input) => {
        const key = Number(input.dataset['wordIndex']);
        const answer = revealed[key] ?? '';
        const typed = input.value.trim();
        const missed = wrong.has(key);
        fillSlot(input, missed ? missedWord(answer, typed) : correctWord(answer, key));
      });
      this.hiddenInputs = [];
    } else {
      // `firstLetter` mode already replaced every slot as it resolved; correct
      // any the worker marks wrong that the local check accepted - same
      // reasoning as `submitHidden`'s own comment on this.
      let position = 0;
      for (const entry of step.blanks) {
        for (let i = 0; i < entry.indices.length; i += 1) {
          const key = position;
          position += 1;
          if (!wrong.has(key)) continue;
          const node = this.contextEl.querySelector<HTMLElement>(
            `.sm-word-ok[data-word-index="${key}"]`,
          );
          const word = revealed[key] ?? '';
          if (node) node.replaceWith(missedWord(word, this.hiddenAnswers[key] ?? ''));
        }
      }
    }

    this.reportTyped(wrong.size, total, reply.summary);
  }

  // -------------------------------------------------------------------------
  // Shared submit / advance machinery
  // -------------------------------------------------------------------------

  private async submit(
    answer: StepAnswer,
  ): Promise<{ result: StepResult; summary: SessionSummary | null } | null> {
    // Covers the two pickers, whose only interaction is the click that submits.
    // A late-arriving context must not rebuild the list out from under a mark
    // that is currently showing which candidate was wrong.
    this.interacted = true;

    const reply = await this.host.request({
      type: 'submitStep',
      sessionId: this.session.sessionId,
      answer,
    });
    if (this.disposed) return null;

    if (!reply.ok) {
      replace(this.feedbackEl, [errorBanner(reply.error)]);
      return null;
    }

    const answered = this.session.step;
    this.session = reply.data.session;
    this.summary = reply.data.summary;
    // The step advanced (or the session ended): the step just graded is done, so its share of
    // the bar is full now, while the head still names it (the head is redrawn on Next).
    if (answered !== null && (this.session.step === null || this.session.step.stepNumber > answered.stepNumber)) {
      this.markStepDone(answered);
    }
    // The head is NOT redrawn here: the session has already advanced, but the review of the
    // step just graded is still on screen, so "Step N of M" must keep naming that step until
    // Next/Finish (B-121). advance() and the Finish handler redraw it. The tally does not name
    // a step, so it is refreshed now.
    const tally = this.headEl.querySelector('.sm-step-tally');
    if (tally) {
      tally.textContent = tr('memory.ui.practice.rightFirstTime', '{count} right first time', { count: this.session.correctFirst });
    }
    return { result: reply.data.result, summary: reply.data.summary };
  }

  /** Fills the step bar to the full share of a step that has just been answered (M4). */
  private markStepDone(step: { stepNumber: number; totalSteps: number }): void {
    this.doneStep = step.stepNumber; // a head redraw (context arriving) keeps the bar full
    const fill = this.headEl.querySelector<HTMLElement>('.sm-practice-progress .sm-bar-fill');
    if (!fill) return;
    const total = Math.max(step.totalSteps, step.stepNumber, 1);
    fill.style.width = `${Math.min(1, step.stepNumber / total) * 100}%`;
  }

  /**
   * The verdict line for a typed exercise, plus the button that moves on.
   *
   * A typed step with misses never moves on by itself: the user has just been shown which words
   * they missed, in place, and taking that away after a delay would remove the only part of the
   * exercise that teaches anything. With no misses (and "Move on automatically" on) there is
   * nothing to study, so it moves on after a short pause; Next is still there.
   */
  private reportTyped(missed: number, total: number, summary: SessionSummary | null): void {
    const right = Math.max(0, total - missed);
    this.setFeedback(
      missed === 0
        ? tr('memory.ui.practice.allCorrect', 'All {total} correct.', { total })
        : tr('memory.ui.practice.someCorrect', '{right} of {total} correct.', { right, total }),
      missed === 0 ? 'good' : 'bad',
    );
    this.appendAdvanceButton(summary);
    if (missed === 0 && summary === null && this.autoAdvanceOn) {
      const epoch = this.renderEpoch;
      this.after(STEP_ADVANCE_MS, () => {
        if (epoch === this.renderEpoch) this.advance();
      });
    }
  }

  /**
   * The "Next" control shared by every non-blocking typed exercise (`blanks`, `firstletters` via
   * `reportTyped`, and `refprovide`'s own graded-wrong case). The last step of a verse has no Next:
   * the result (`renderResult`) is added under the review instead of a "Finish" button.
   */
  private appendAdvanceButton(summary: SessionSummary | null): void {
    clear(this.actionsEl);
    if (summary !== null) {
      this.busy = true;
      this.renderHead();
      this.renderResult(summary);
      return;
    }
    const next = button(tr('memory.ui.practice.next', 'Next'), () => this.advance(), { class: 'sm-btn sm-btn-primary' });
    this.actionsEl.appendChild(next);
    focusQuietly(next);
  }

  /** A correct picker answer: flash, then the next step, or the verse's result when it was the last. */
  private afterCorrectPick(summary: SessionSummary | null): void {
    if (summary !== null) this.busy = true;
    this.after(CORRECT_FLASH_MS, () => this.advance());
  }

  /** Draws whatever the session now says the current step is. */
  private advance(): void {
    if (this.disposed) return;
    if (this.summary !== null && this.session.step === null) {
      // The review of the last step stays on screen; the result is added under it.
      this.renderHead();
      this.renderResult(this.summary);
      return;
    }
    this.renderAfterStepChange();
  }

  private renderAfterStepChange(): void {
    this.renderHead();
    this.renderContext();
    this.renderExercise();
  }

  // -------------------------------------------------------------------------
  // The queue bar and the one result (R2-3, R2-4)
  // -------------------------------------------------------------------------

  /** Finished (or skipped) items of a flow, as recorded in the flow itself. */
  private doneCount(flow: Flow): number {
    switch (flow.kind) {
      case 'today':
        return flow.skipped.length;
      case 'verse':
        return 0;
      case 'run':
        return flow.done.length;
      default:
        return flow.visited.length;
    }
  }

  /** The step number whose bar share is already full (see `markStepDone`). */
  private doneStep: number | null = null;

  private async loadQueue(): Promise<void> {
    if (this.flow.kind === 'verse') return;
    this.renderQueue(this.flow, null);
    if (this.flow.kind !== 'today' && this.flow.kind !== 'anyway' && this.flow.kind !== 'run') return;
    const snap = await this.snapshotFlow(this.flow, false);
    if (this.disposed || snap === null) return;
    this.renderQueue(this.flow, snap.left);
  }

  /** `left` null: only "{n} done". */
  private renderQueue(flow: Flow, left: number | null): void {
    if (flow.kind === 'verse') return;
    this.lastQueueLeft = left;
    this.queueEl.hidden = false;
    const startTotal = flow.startTotal;
    // A timed run shows the time left, not the verses left.
    const time =
      flow.kind === 'run' ? { remainingMs: flow.clock.remainingAt(this.host.now()), budgetMs: flow.clock.budgetMs } : undefined;
    replace(this.queueEl, [
      queueBar({ done: this.doneCount(flow), left, ...(startTotal !== undefined ? { startTotal } : {}), ...(time ? { time } : {}) }),
    ]);
  }

  /**
   * What is left in `flow` and what it would start next, from ONE plan read (and, for today, the
   * all-lists plan the new-verse cap needs). The target is computed once here and then started as
   * it is, so a random flow never redraws between the preview and the start. `null`: unreadable.
   */
  private async snapshotFlow(
    flow: Flow,
    wantTarget: boolean,
  ): Promise<{ left: number | null; target: PracticeTarget | null } | null> {
    if (this.host.data) {
      // One read of the all-lists plan feeds both the scope view and the new-verse cap, and leaves
      // the cache fresh for the screens after practice.
      let all: PlanView;
      try {
        all = await this.host.data.refresh();
      } catch {
        return null;
      }
      const now = this.host.now();
      const plan = scopedView(all, flowScope(flow, all.focus ?? 'all'), now);
      const opts = flow.kind === 'today' || flow.kind === 'run' ? { startedToday: countStartedToday(all.passages, now) } : {};
      return {
        left: flowRemaining(plan, flow, now, opts),
        target: wantTarget ? planNextTarget(plan, flow, now, Math.random, opts) : null,
      };
    }
    const scope = flowScope(flow, 'all');
    const reply = await this.host.request(scope === 'all' ? { type: 'getPlan' } : { type: 'getPlan', scope: { kind: 'list', id: scope } });
    if (!reply.ok) return null;
    let startedToday: number | undefined;
    if (flow.kind === 'today' || flow.kind === 'run') {
      const all = reply.data.scope === 'all' ? reply : await this.host.request({ type: 'getPlan', scope: { kind: 'all' } });
      // The cap counts every list; if they cannot be read, treat it as reached rather than undercount.
      startedToday = all.ok ? countStartedToday(all.data.passages, this.host.now()) : MAX_NEW_PER_DAY;
    }
    const opts = startedToday !== undefined ? { startedToday } : {};
    const now = this.host.now();
    return {
      left: flowRemaining(reply.data, flow, now, opts),
      target: wantTarget ? planNextTarget(reply.data, flow, now, Math.random, opts) : null,
    };
  }

  /**
   * The one message when an activity ends (R2-4): the review of the last step stays where it is and
   * this section is added under it: verdict, score, next review and status, then Continue (N left)
   * or Done, Again, and Stop for today (in flows). Also serves the `summary && step === null`
   * re-render.
   */
  private renderResult(summary: SessionSummary): void {
    this.countdown?.stop();
    clear(this.actionsEl);
    // The result block is the one place that says how it went: the verdict (title) and one
    // count line. A leftover per-step line ("0 of 11 correct.") would repeat it (N3).
    this.setFeedback(null);
    const now = this.host.now();
    const status = summary.passageWellLearned ? 'known' : 'learning';
    const perfect = summary.totalSteps > 0 && summary.correctFirst >= summary.totalSteps;

    const title = el('h2', {
      class: 'sm-result-title',
      text: perfect ? tr('memory.ui.practice.resultPerfect', 'Perfect.') : tr('memory.ui.practice.resultFinished', 'Finished.'),
    });
    title.tabIndex = -1;
    const autoLine = el('p', { class: 'sm-result-auto', hidden: true });
    const buttonsEl = el('div', { class: 'sm-result-actions' });
    const text = el('div', { class: 'sm-result-text', attrs: { role: 'status' } }, [
      title,
      el('p', {
        class: 'sm-result-detail',
        text: tr('memory.ui.practice.summaryRightFirstTime', '{correct} of {total} right first time ({score}).', {
          correct: summary.correctFirst,
          total: summary.totalSteps,
          score: formatScore(summary.score),
        }),
      }),
      el('p', { class: 'sm-result-detail sm-result-next' }, [
        textNode(
          summary.nextDueAt !== null
            ? tr('memory.ui.practice.nextReviewIn', 'Next review: {when}', {
                when: nextReviewText({ status, nextReviewAt: summary.nextDueAt }, now),
              })
            : tr('memory.ui.practice.noFurtherReview', 'No further review scheduled.'),
        ),
        textNode(' '),
        statusChip(status),
      ]),
      autoLine,
    ]);
    const section = el('section', { class: 'sm-result' }, [text, buttonsEl]);
    this.actionsEl.appendChild(section);

    const epoch = this.renderEpoch;
    const next = this.flowWithVisited();
    const show = (left: number | null, target: PracticeTarget | null): void => {
      if (this.disposed || this.summary !== summary || epoch !== this.renderEpoch) return;
      this.renderResultActions(buttonsEl, autoLine, section, summary, next, left, target, perfect);
    };

    if (this.flow.kind === 'verse') {
      show(0, null);
      return;
    }
    // Today and "anyway" count what is left, which needs the plan; open-ended flows say plain
    // Continue at once (and show this verse as done) and learn their next target when the plan arrives.
    const counted = this.flow.kind === 'today' || this.flow.kind === 'anyway' || this.flow.kind === 'run';
    if (!counted) {
      this.renderQueue(next, null);
      show(null, null);
    }
    void (async () => {
      const snap = await this.snapshotFlow(next, true);
      if (this.disposed || this.summary !== summary || epoch !== this.renderEpoch) return;
      if (counted) {
        // A timed run whose time is up finishes this verse and stops: no next verse, no countdown.
        const timeUp = this.flow.kind === 'run' && this.flow.clock.expiredAt(this.host.now());
        show(snap === null || timeUp ? 0 : (snap.left ?? 0), snap === null || timeUp ? null : snap.target);
      } else if (snap !== null && snap.target !== null) {
        this.plannedTarget = snap.target;
        this.maybeStartCountdown(buttonsEl, autoLine, section, next, snap.target, perfect);
      }
      if (snap !== null && (this.flow.kind === 'today' || this.flow.kind === 'anyway' || this.flow.kind === 'run')) this.renderQueue(next, snap.left);
    })();
  }

  /** The target the Continue button (and the countdown) will start; computed once per result. */
  private plannedTarget: PracticeTarget | null = null;

  /** `left`: items remaining; 0 = nothing more (Done); null = open-ended (plain Continue). */
  private renderResultActions(
    buttonsEl: HTMLElement,
    autoLine: HTMLElement,
    section: HTMLElement,
    summary: SessionSummary,
    next: Flow,
    left: number | null,
    target: PracticeTarget | null,
    perfect: boolean,
  ): void {
    clear(buttonsEl);
    this.plannedTarget = target;
    let primary: HTMLButtonElement;
    if (left === null || left > 0) {
      primary = button(
        left === null
          ? tr('memory.ui.practice.continue', 'Continue')
          : tr('memory.ui.practice.continueLeft', 'Continue ({count} left)', { count: left }),
        () => void this.startNext(next, this.plannedTarget),
        { class: 'sm-btn sm-btn-primary' },
      );
    } else {
      primary = button(tr('memory.ui.practice.done', 'Done'), () => void this.endSession(), {
        class: 'sm-btn sm-btn-primary',
      });
      if (this.flow.kind === 'run') {
        autoLine.hidden = false;
        autoLine.textContent = this.flow.clock.expiredAt(this.host.now())
          ? tr('memory.ui.practice.timeUp', 'Time is up for this round.')
          : tr('memory.ui.practice.runOut', 'Nothing else to practice right now.');
      }
    }
    buttonsEl.appendChild(primary);
    buttonsEl.appendChild(
      button(
        tr('memory.ui.practice.again', 'Again'),
        () => void this.host.startSession(this.session.passageId, summary.rung, undefined, undefined, this.flow),
        { class: 'sm-btn' },
      ),
    );
    if (this.flow.kind !== 'verse') {
      buttonsEl.appendChild(
        button(
          tr('memory.ui.practice.stopForToday', 'Stop for today'),
          () => void this.endSession({ type: 'stopForToday' }),
          { class: 'sm-btn sm-btn-quiet' },
        ),
      );
    }
    // The step's controls are gone; land on the primary button, never <body>.
    focusQuietly(primary);
    if (left !== null && left > 0) this.maybeStartCountdown(buttonsEl, autoLine, section, next, target, perfect);
  }

  /** Starts the planned target when the host can, else the host's own pick for the flow. */
  private async startNext(flow: Flow, target: PracticeTarget | null): Promise<void> {
    if (this.disposed || this.starting) return;
    this.starting = true;
    this.countdown?.stop();
    const started =
      target !== null && this.host.startTarget !== undefined
        ? await this.host.startTarget(target, flow)
        : await this.host.startFlow(flow);
    // Nothing started (an error or nothing left): hand the buttons back.
    if (!started) this.starting = false;
  }

  /**
   * The auto-advance countdown (R2-3): after any verse, with "Move on automatically" on (3 s after a
   * perfect one, 5 s after an imperfect one), and only when a next target exists. Visible ("Next: {reference} in 3"), announced once to
   * screen readers, and cancelled by a key, pointer or focus inside the result or by "Stay here".
   * A reference activity next says "Next verse" instead: the reference is the answer there.
   */
  private maybeStartCountdown(
    buttonsEl: HTMLElement,
    autoLine: HTMLElement,
    section: HTMLElement,
    next: Flow,
    target: PracticeTarget | null,
    perfect: boolean,
  ): void {
    if (!this.autoAdvanceOn || target === null || this.starting || this.countdown !== null) return;
    if (this.flow.kind === 'verse') return;

    const total = perfect ? COUNTDOWN_SECONDS : COUNTDOWN_SECONDS_IMPERFECT;
    const hide = HIDES_REFERENCE.includes(target.rung);
    const line = (seconds: number): string =>
      hide
        ? tr('memory.ui.practice.nextVerseIn', 'Next verse in {seconds}', { seconds })
        : tr('memory.ui.practice.nextIn', 'Next: {reference} in {seconds}', { reference: target.reference, seconds });
    const announce = hide
      ? tr('memory.ui.practice.nextVerseAnnounce', 'Next verse in {seconds} seconds. Press any key or choose Stay here to cancel.', {
          seconds: total,
        })
      : tr('memory.ui.practice.nextAnnounce', 'Next: {reference} in {seconds} seconds. Press any key or choose Stay here to cancel.', {
          reference: target.reference,
          seconds: total,
        });

    // The visible number ticks silently (aria-hidden); the sr-only sentence is the one announcement.
    const visible = el('span', { class: 'sm-result-count', text: line(total), attrs: { 'aria-hidden': 'true' } });
    const spoken = el('span', { class: 'sm-sr-only', text: announce });
    const stay = button(tr('memory.ui.practice.stayHere', 'Stay here'), () => this.countdown?.stop(), {
      class: 'sm-btn sm-btn-quiet sm-result-stay',
    });
    replace(autoLine, [visible, spoken]);
    autoLine.hidden = false;
    buttonsEl.appendChild(stay);

    let seconds = total;
    const state: { id: number | null; stop: (deferVisuals?: boolean) => void } = { id: null, stop: () => undefined };
    const cancelEvents = ['keydown', 'pointerdown', 'focusin'] as const;
    // A pointer press cancels the countdown at once but leaves the layout alone for a moment: hiding the
    // line and the "Stay here" button between pointerdown and pointerup shifts the buttons and the click
    // on Continue / Done would miss.
    const onCancel = (ev: Event): void => state.stop(ev.type === 'pointerdown');
    state.stop = (deferVisuals?: boolean): void => {
      if (this.countdown !== state) return;
      this.countdown = null;
      if (state.id !== null) {
        window.clearTimeout(state.id);
        this.timers.delete(state.id);
        state.id = null;
      }
      for (const name of cancelEvents) section.removeEventListener(name, onCancel);
      if (deferVisuals === true) {
        const tid = window.setTimeout(() => {
          this.timers.delete(tid);
          tidyVisuals();
        }, 600);
        this.timers.add(tid);
        return;
      }
      tidyVisuals();
    };
    const tidyVisuals = (): void => {
      if (stay.isConnected) {
        const hadFocus = stay.ownerDocument.activeElement === stay;
        stay.remove();
        if (hadFocus) focusQuietly(buttonsEl.querySelector<HTMLElement>('.sm-btn-primary'));
      }
      autoLine.hidden = true;
      clear(autoLine);
    };
    this.countdown = state;

    const schedule = (): void => {
      const id = window.setTimeout(() => {
        this.timers.delete(id);
        state.id = null;
        if (this.disposed || this.countdown !== state) return;
        seconds -= 1;
        if (seconds <= 0) {
          state.stop();
          void this.startNext(next, target);
          return;
        }
        visible.textContent = line(seconds);
        schedule();
      }, 1000);
      state.id = id;
      this.timers.add(id);
    };
    schedule();

    // Listen only after the primary button took focus, so that does not cancel its own countdown.
    for (const name of cancelEvents) section.addEventListener(name, onCancel);
  }

  /** Ends the session without mounting (used by the first-look screen's Close). */
  closeSession(): Promise<void> {
    return this.endSession();
  }

  private async endSession(dest: NavAction = { type: 'sessionEnded' }): Promise<void> {
    // The reply is not inspected: the user pressed Back, and the screen has to
    // change whether or not the worker had a summary to give. A failure here
    // is announced rather than trapping them in a session that is already over
    // as far as they are concerned. Progress up to the last completed verse is
    // already saved - see `main.ts#submitStep` - so this does not lose work.
    const reply = await this.host.request({
      type: 'endSession',
      sessionId: this.session.sessionId,
    });
    if (this.disposed) return;
    if (!reply.ok) this.host.announce(reply.error);
    this.host.go(dest);
  }

  // -------------------------------------------------------------------------
  // Measurement and feedback plumbing
  // -------------------------------------------------------------------------

  /**
   * Sizes every input to its word, in the font the passage is actually drawn
   * in.
   *
   * Runs after the passage is in the document, and adopts the font from the
   * highlighted verse rather than from `document.body`: the scripture face and
   * size come from the host's `--bible-font-*` tokens and are nothing like the
   * panel chrome's, so a measurement taken in the UI font would be wrong for
   * every hidden word by the same misleading-looking constant.
   */
  private applyMeasuredWidths(): void {
    if (this.measured.length === 0) return;
    this.applyWidths();
    this.armRemeasure();
  }

  /**
   * Writes the measured width onto every slot AND the input inside it, so the
   * two are always the same number. Reveal replaces the input inside the
   * slot; the slot's width is what holds the line still.
   */
  private applyWidths(): void {
    const source =
      this.contextEl.querySelector<HTMLElement>('.sm-verse-current') ?? this.contextEl;
    this.host.measurer.adoptFontFrom(source);

    for (const { node, text } of this.measured) {
      if (!node.isConnected) continue;
      const width = `${this.host.measurer.blankWidth(text)}px`;
      node.style.width = width;
      const input = node.querySelector<HTMLElement>('input');
      if (input) input.style.width = width;
    }
  }

  private layoutObserver: ResizeObserver | null = null;

  /**
   * Re-applies widths once the pane has real layout.
   *
   * A pane that is collapsed (or whose fonts have not settled) at first paint
   * measures as zero and `WordMeasurer` falls back to `estimateTextWidth`;
   * nothing else would ever revisit those widths. So when an estimate was used
   * a `ResizeObserver` waits for the first non-zero layout, then INVALIDATES
   * the measurer's cache (rather than reading stale values back) and
   * re-measures. It stays armed until a pass completes with no estimates.
   * `document.fonts.ready` triggers the same pass once, for the
   * fonts-settling case where measurements were real but in a fallback face.
   */
  private armRemeasure(): void {
    this.layoutObserver?.disconnect();
    this.layoutObserver = null;

    const remeasure = (): void => {
      if (this.disposed || this.measured.length === 0) return;
      this.host.measurer.invalidate();
      this.applyWidths();
      if (!this.host.measurer.usedEstimate) {
        this.layoutObserver?.disconnect();
        this.layoutObserver = null;
      }
    };

    if (this.host.measurer.usedEstimate && typeof ResizeObserver !== 'undefined') {
      this.layoutObserver = new ResizeObserver((entries) => {
        const visible =
          entries.some((e) => e.contentRect.width > 0) ||
          this.contextEl.getBoundingClientRect().width > 0;
        if (visible) remeasure();
      });
      this.layoutObserver.observe(this.contextEl);
    }

    const fonts = (this.root.ownerDocument as Document & { fonts?: { ready?: Promise<unknown> } })
      .fonts;
    void fonts?.ready?.then(remeasure);
  }

  private setFeedback(message: string | null, tone: 'good' | 'bad' = 'good'): void {
    clear(this.feedbackEl);
    this.feedbackEl.className = `sm-feedback${message === null ? '' : ` sm-feedback-${tone}`}`;
    if (message === null) return;
    append(this.feedbackEl, [
      tone === 'bad'
        ? el('span', { class: 'sm-mark sm-mark-bad', text: '✗', attrs: { 'aria-hidden': 'true' } })
        : null,
      textNode(message),
    ]);
  }

  /** A cancellable timeout that is cleaned up if the view goes away first. */
  private after(ms: number, fn: () => void): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      if (!this.disposed) fn();
    }, ms);
    this.timers.add(id);
  }
}

// ---------------------------------------------------------------------------
// Free functions
// ---------------------------------------------------------------------------

function stepFraction(stepNumber: number, totalSteps: number): number {
  if (totalSteps <= 0) return 0;
  return Math.max(0, Math.min(1, (stepNumber - 1) / totalSteps));
}

function firstLetterMissing(word: string): boolean {
  return word.replace(/[^\p{L}\p{N}]/gu, '') === '';
}

/**
 * Every word index of a `firstletters` step's (single) verse - it hides all
 * of them. `blanks` no longer has a use for this shape now that a step can
 * cover more than one verse - see `submitBlanksHidden`, which works in flat
 * positions instead.
 */
function hiddenIndicesFor(step: FirstLettersStep): HiddenWords {
  return {
    verseWordCount: step.verse.words.length,
    hiddenIndices: step.verse.words.map((_, i) => i),
  };
}

function sameCandidates(a: OrderingStep, b: OrderingStep): boolean {
  if (a.candidates.length !== b.candidates.length) return false;
  return a.candidates.every((c, i) => c.verseId === b.candidates[i]?.verseId);
}

/**
 * The fixed-width box every hidden word lives in, before AND after reveal.
 *
 * `applyWidths` sizes it (`blankWidthFor(measure(word))`, floor included) and
 * it never changes size afterwards: the input, the revealed word and the
 * missed-word marker all render INSIDE it, so revealing a word cannot move
 * anything after it on the line.
 */
function slotFor(input: HTMLInputElement): HTMLElement {
  return el('span', { class: 'sm-slot' }, [input]);
}

/** Swaps a resolved word into the slot the input was in (not next to it). */
function fillSlot(input: HTMLInputElement, revealed: HTMLElement): void {
  const slot = input.parentElement;
  if (slot?.classList.contains('sm-slot')) slot.replaceChildren(revealed);
  else input.replaceWith(revealed);
}

/**
 * A correct word, put back into the passage.
 *
 * `data-word-index` is carried so a later correction from the worker can find
 * the node again - see `submitHidden`.
 */
function correctWord(word: string, wordIndex?: number): HTMLElement {
  return el('span', {
    class: 'sm-word sm-word-ok',
    text: word,
    attrs: wordIndex === undefined ? {} : { 'data-word-index': String(wordIndex) },
  });
}

/**
 * A missed word: the right words in the passage, the wrong answer beside them.
 *
 * The verse itself is left intact and readable. What is marked is the *answer*
 * - red, with a ✗ - and it sits next to the word rather than on top of it.
 * There is no strike-through anywhere in this panel, on scripture or on
 * anything else; it was ruled out and it is not a style choice that gets
 * quietly reintroduced by a later tweak.
 */
function missedWord(answer: string, typed: string): HTMLElement {
  const shown = typed.trim();
  return el('span', {
    class: 'sm-word sm-word-missed',
    // Marker decision (D3): what was typed is kept OUT of the inline flow. It
    // is drawn by CSS as a small label absolutely positioned under the slot
    // (`.sm-word-wrong`), so a long wrong answer cannot widen the line; the
    // same text is also on the `title` for hover and in sr-only text.
    attrs: shown === '' ? {} : { title: tr('memory.ui.practice.youTyped', 'You typed: {typed}', { typed: shown }) },
  }, [
    el('span', { class: 'sm-word-answer', text: answer }),
    el('span', { class: 'sm-word-wrong' }, [
      // The ✗ is hidden from assistive tech and replaced by words. Read aloud,
      // a bare cross is either skipped or announced as "multiplication sign",
      // and the sighted reading - "here is the answer, here is what you put" -
      // has to be reconstructed in language for anyone not seeing the colour.
      el('span', { class: 'sm-mark sm-mark-bad', text: '✗', attrs: { 'aria-hidden': 'true' } }),
      shown === ''
        ? el('span', { class: 'sm-sr-only', text: tr('memory.ui.practice.srMissed', '(missed)') })
        : el('span', { class: 'sm-sr-only', text: tr('memory.ui.practice.srMissedYouTyped', '(missed, you typed') }),
      shown === '' ? null : el('span', { class: 'sm-word-typed', text: shown }),
      shown === '' ? null : el('span', { class: 'sm-sr-only', text: ')' }),
    ]),
  ]);
}

/** The next unanswered slot after `input`, if there is one. */
function nextSlotAfter(input: HTMLInputElement): HTMLInputElement | null {
  const root = input.closest('.sm-context') ?? input.ownerDocument.body;
  const slots = Array.from(root.querySelectorAll<HTMLInputElement>('.sm-fl, .sm-blank'));
  const index = slots.indexOf(input);
  return index >= 0 ? (slots[index + 1] ?? null) : null;
}

/**
 * Arrow-key navigation over a group of buttons.
 *
 * The picker has to be fully operable without a mouse, and Tab alone is a
 * clumsy way to move inside a list of options: it never wraps, and it walks
 * straight out of the group past the last item. Up/Down (and Left/Right, since
 * the list is a single column that becomes a row on a wide pane) move within
 * the group and wrap; Home and End jump to the ends.
 */
function attachListKeys(list: HTMLElement, buttons: HTMLButtonElement[]): void {
  if (buttons.length === 0) return;

  list.addEventListener('keydown', (ev) => {
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;

    let target = -1;
    switch (ev.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        target = (current + 1) % buttons.length;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        target = (current - 1 + buttons.length) % buttons.length;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = buttons.length - 1;
        break;
      default:
        return;
    }

    ev.preventDefault();
    focusQuietly(buttons[target] ?? null);
  });
}

/**
 * The letter shown on a picker candidate: A, B, C, D, ... by its position in
 * the list. Only `a`-`z` are ever needed - `PICKER_CHOICES` in `session.ts`
 * is 4 - so a candidate past `z` (26th) simply gets no letter rather than a
 * two-character label that would not match any single keystroke.
 */
function letterFor(index: number): string {
  return index < 26 ? String.fromCharCode('a'.charCodeAt(0) + index).toUpperCase() : '';
}

/**
 * `a`-`z` shortcuts for the ordering picker: pressing a candidate's own
 * letter picks it, from anywhere in the list, without first moving focus onto
 * it with Tab or the arrows `attachListKeys` installs above.
 *
 * Deliberately narrow about when it fires - a stray letter typed into some
 * other control on the page, or one arriving mid-flight while a pick is being
 * graded or its "not that one" mark is still showing, must not be silently
 * queued and applied once the picker is ready again. It has to be ignored
 * outright, which is why `isLocked` is read at keydown time rather than the
 * event being allowed to sit anywhere.
 */
function attachLetterKeys(
  list: HTMLElement,
  buttons: HTMLButtonElement[],
  isLocked: () => boolean,
): () => void {
  if (buttons.length === 0) return () => undefined;

  // Listens on the document, not on the list: nothing in the picker has focus
  // when a step is drawn (and none after a mouse click on the passage), so a
  // handler on the list never saw a keystroke and A-D appeared dead. Scoped to
  // this list by `isConnected`, and cleaned up when the step is redrawn.
  const doc = list.ownerDocument;
  const handler = (ev: KeyboardEvent): void => {
    if (!list.isConnected) return;
    // Memory shares the host's document: only act on keys aimed at the page
    // itself (nothing focused) or at something inside Memory, never at host
    // chrome such as the app rail or toolbar.
    const origin = ev.target;
    const app = list.closest('.sm-app');
    const outside =
      origin instanceof Node && origin !== doc.body && origin !== doc.documentElement && !(app?.contains(origin) ?? true);
    if (outside) return;
    // A held-down key auto-repeating must not be able to walk through several
    // candidates from one physical press.
    if (ev.repeat || ev.defaultPrevented) return;
    // Ctrl/Alt/Meta combinations are reserved for the browser and the OS
    // (Ctrl+A "select all" is the obvious collision); Shift is left alone
    // because a shifted letter is still the same letter and needs no
    // modifier to be typed.
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

    // Never steal letters typed into a field, a select, or an open dialog.
    const target = ev.target;
    if (target instanceof HTMLElement) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
      if (target.closest('[role="dialog"], [role="menu"]') !== null) return;
    }

    if (isLocked()) return;

    if (ev.key.length !== 1) return;
    const letter = ev.key.toLowerCase();
    if (letter < 'a' || letter > 'z') return;

    const index = letter.charCodeAt(0) - 'a'.charCodeAt(0);
    const button = buttons[index];
    if (!button) return;

    ev.preventDefault();
    button.focus({ preventScroll: true });
    button.click();
  };
  doc.addEventListener('keydown', handler);
  return () => doc.removeEventListener('keydown', handler);
}
