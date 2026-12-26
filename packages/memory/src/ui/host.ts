/**
 * What a view is allowed to ask of the panel.
 *
 * The four screens do not talk to the SDK, the clock or each other. They are
 * handed this, and it is the entire surface they get. That is worth the extra
 * indirection for two reasons: the views stay renderable in a test harness
 * with a stub host, and - more practically - it keeps the number of places
 * that can start a session, mutate navigation or read `Date.now()` down to one
 * file, `panel.ts`, instead of four.
 *
 * `now()` is on the interface rather than being called directly for the same
 * reason `format.ts` takes a `now` argument: a screen that reads the clock
 * itself cannot be shown a fixed moment.
 */

import type { AnalyticsView, PanelReply, PanelRequest, PassageView, PlanView, RequestMap, Rung, VerseText } from '../core/types';
import type { PracticeTarget } from './flows';
import type { Flow, NavAction } from './state';
import type { WordMeasurer } from './measure';
import type { VerseSelectorPort } from './verseSelectorPort';

/**
 * The module-level data cache (design-r2 section 1b). `ui/dataCache.ts#MemoryDataCache`
 * (subtask E) implements it; views depend only on this shape.
 */
export interface MemoryData {
  /** Sync; `null` before the first load. */
  get(): PlanView | null;
  ensure(): Promise<PlanView>;
  refresh(): Promise<PlanView>;
  revalidate(): void;
  onPlanChanged(epoch?: string, version?: number): void;
  applyPlan(plan: PlanView): void;
  patchCardsWaiting(count: number): void;
  patchPassage(pv: PassageView): void;
  dropPassage(id: number): void;
  verseText(id: number): VerseText[] | undefined;
  loadVerseText(id: number): Promise<VerseText[] | null>;
  /** True when loading this passage's text failed (cleared by a later plan fetch). */
  verseTextFailed(id: number): boolean;
  analytics(): AnalyticsView | null;
  loadAnalytics(): Promise<AnalyticsView | null>;
  subscribe(listener: () => void): () => void;
}

/** Structural mirror of `createReferenceFilter(text, engine)`'s result. */
export type ReferenceFilterPort = (text: string) => (range: { startVerseId: number; endVerseId: number }) => boolean;

export interface PanelHost {
  /** Current wall-clock time in epoch ms. */
  now(): number;

  /** Typed request/reply to the worker. Never rejects; see `rpc.ts`. */
  request<R extends PanelRequest>(request: R): Promise<PanelReply<RequestMap[R['type']]>>;

  /** Change screens. */
  go(action: NavAction): void;

  /** Re-fetch the current screen's data and redraw it. */
  reload(): void;

  /** Shared off-screen text measurer for the blanks exercise. */
  readonly measurer: WordMeasurer;

  /**
   * The host app's current verse, as last pushed by the worker.
   *
   * Used to prefill the add-passage field: someone who has just read a verse
   * in the main window and reached for this panel almost certainly wants that
   * verse, and typing the reference again is work the app can do for them.
   * `null` until the first push arrives - a panel opened before the user has
   * navigated anywhere has nothing to offer.
   */
  readonly activeReference: string | null;

  /**
   * Starts a session and switches to the practice screen.
   *
   * Lives on the host rather than in each view because more than one screen
   * can start one, and because a failure to start has to be reported
   * somewhere that survives the view being replaced. `restart` clears any
   * paused position on that activity first - the passage screen's "Restart"
   * button, as opposed to "Resume" or an ordinary "Practice". `tier` picks a
   * specific difficulty tier of `rung`; omitted, the worker auto-selects one
   * (see `PanelRequest`'s `startSession` variant in `types.ts`).
   *
   * `flow` is the panel-side flow (`state.ts#Flow`) this session belongs to.
   * Omitted, the panel defaults it to `{ kind: 'verse', passageId }` (no
   * Continue or Skip). Only `startFlow`, and the practice screen's Next button
   * via it, pass one. The panel records it, with the session's real
   * passage and rung, on `NavState.flow` through `sessionStarted`.
   */
  startSession(
    passageId: number,
    rung?: Rung,
    restart?: boolean,
    tier?: number,
    flow?: Flow,
  ): Promise<void>;

  /**
   * Starts the verse `flow` names next (fetches `getPlan`, runs
   * `flows.ts#nextFlowTarget`, then `startSession` with `flow`) and switches to
   * practice. When nothing qualifies it announces "Nothing else to practice
   * right now." and returns false.
   */
  startFlow(flow: Flow): Promise<boolean>;

  /** Asks the main app to move its Bible pane to a verse. */
  openInBible(verseId: number): void;

  /**
   * Where modal overlays are attached. Inside the mounted `.sm-app` root, so the
   * scoped stylesheet applies to them; stubs may omit it (falls back to `document.body`).
   */
  readonly overlayRoot?: HTMLElement;

  /** Shows a transient message in the panel's status line. */
  announce(message: string): void;

  /** Like `announce`, but styled as an error (stays red until it times out). Optional for stubs. */
  fail?(message: string): void;

  /**
   * The cached plan and friends (section 1b). Optional until the coordinator wires `mount.ts`
   * (wave 4); views written in waves 2-3 may use it when present.
   */
  readonly data?: MemoryData;

  /**
   * Starts exactly this target in `flow` (no new random pick) and switches to practice; the auto-advance
   * countdown and `startFlow` share it. Optional until `mount.ts` implements it.
   */
  startTarget?(target: PracticeTarget, flow: Flow): Promise<boolean>;

  /** The reusable verse selector, when the host injected one (`MemoryUiOptions.verseSelector`). */
  readonly verseSelector?: VerseSelectorPort;

  /**
   * The host's reference filter (`createReferenceFilter` of `@bible/core`): from the text typed in the
   * Home table's filter box to a test on a verse range. Absent: the table matches the reference text.
   */
  readonly referenceFilter?: ReferenceFilterPort;
}
