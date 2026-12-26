/**
 * Which screen is showing, and how we got there (task 0287: one Home, a page per list, no tabs).
 *
 * There is no router and no history. A panel is a docked pane inside another
 * application; pushing entries onto the iframe's history would put a Back
 * gesture in a place the user has no reason to expect one, and popping it
 * would fight the host's own navigation. So view state is an ordinary value
 * and this module is an ordinary reducer over it - which has the pleasant side
 * effect that "where does leaving an activity return to?" is a pure function
 * with a unit test rather than a variable someone forgot to reset.
 *
 * DOM-free on purpose; see the note at the top of `format.ts`.
 */

import type { Rung } from '../core/types';
import type { PracticeSettings } from '../core/practiceSettings';
import type { PracticeClock } from './practiceClock';

/** The list filter of the Home table: all lists, or one list's id. */
export type VersesFilter = 'all' | number;

/**
 * The screens. Home and a list's page are the roots; the verse page, the starter-set browser, the
 * reminder cards, practice and recite are opened from them and return to where they were opened.
 * Settings is a dialog, not a screen.
 *
 * Practice carries the session id rather than the session: the worker owns the
 * session, and a copy stored here would go stale on the first step.
 */
export type View =
  | { name: 'home'; highlight?: number }
  | { name: 'list'; id: number; highlight?: number }
  | { name: 'verse'; passageId: number }
  | { name: 'starters'; key: string | null }
  | { name: 'card' }
  | { name: 'practice'; sessionId: string }
  | { name: 'recite'; reciteId: string; mode: 'tap' | 'handsfree' };

/**
 * What the user pressed to get into practice. Flows are immutable values: every
 * skip or visit creates a new one.
 *
 * `run` is the timed run of the Start practicing card; the older kinds stay for the verse page, the
 * activity squares and the recite flow.
 */
export type Flow =
  | { kind: 'today'; skipped: readonly number[]; startTotal?: number; list?: number }
  | { kind: 'anyway'; visited: readonly number[]; startTotal?: number; list?: number; all?: boolean }
  | { kind: 'mixed'; visited: readonly number[]; startTotal?: number }
  | { kind: 'activity'; rung: Rung; visited: readonly number[]; startTotal?: number }
  | { kind: 'verse'; passageId: number }
  /**
   * A timed run from the Start practicing card. `done` holds `"{passageId}:{rung}"` keys of what it
   * already served; `list` keeps it inside one list page; `clock` is shared by every copy.
   */
  | { kind: 'run'; settings: PracticeSettings; done: readonly string[]; clock: PracticeClock; list?: number; startTotal?: number };

export interface NavState {
  view: View;
  /** Where leaving practice, recite, a verse page, the starter sets or the cards goes back to. */
  returnTo: View;
  /** The flow of the current (or most recent) session; only practice reads it. */
  flow: Flow | null;
}

export type NavAction =
  | { type: 'goHome'; highlight?: number }
  | { type: 'goList'; id: number; highlight?: number }
  | { type: 'goCard' }
  | { type: 'goVerse'; passageId: number }
  /** The verse page's close: back to wherever the verse was opened from. */
  | { type: 'leaveVerse' }
  /** The starter-set browser, with one set's preview open (null: none). */
  | { type: 'goStarters'; key?: string | null }
  | { type: 'leaveStarters' }
  | { type: 'sessionStarted'; sessionId: string; passageId: number; rung: Rung; flow: Flow }
  | { type: 'sessionEnded' }
  /** A5 "Stop for today". */
  | { type: 'stopForToday' }
  | { type: 'reciteStarted'; reciteId: string; mode: 'tap' | 'handsfree' }
  | { type: 'reciteEnded' }
  /** The verse a view is about has gone away (removed here or in another window). */
  | { type: 'passageRemoved'; passageId: number }
  /** A list has gone away (deleted here, in another window, or by sync). */
  | { type: 'listRemoved'; id: number };

export const INITIAL_NAV: NavState = {
  view: { name: 'home' },
  returnTo: { name: 'home' },
  flow: null,
};

/** True for the two root screens. */
export function isRoot(view: View): boolean {
  return view.name === 'home' || view.name === 'list';
}

/**
 * Where a screen opened from `state` returns to. Home and a list page are screens to come back to
 * (without their one-off highlight); a screen opened from another opened screen keeps the first one's
 * origin; practice, recite and the cards are transient and fall back to Home.
 */
function originOf(state: NavState): View {
  const v = state.view;
  switch (v.name) {
    case 'home':
      return { name: 'home' };
    case 'list':
      return { name: 'list', id: v.id };
    case 'verse':
    case 'starters':
      return state.returnTo;
    default:
      return state.returnTo.name === 'practice' || state.returnTo.name === 'recite' ? { name: 'home' } : state.returnTo;
  }
}

/** The returnTo a screen gets when it is arrived at by going back to it. */
function returnToFor(view: View): View {
  return view.name === 'card' ? { name: 'home' } : view;
}

export function navReduce(state: NavState, action: NavAction): NavState {
  const keep = { flow: state.flow };
  switch (action.type) {
    case 'goHome': {
      const view: View = action.highlight !== undefined ? { name: 'home', highlight: action.highlight } : { name: 'home' };
      return { ...keep, view, returnTo: { name: 'home' } };
    }

    case 'goList': {
      const view: View = action.highlight !== undefined ? { name: 'list', id: action.id, highlight: action.highlight } : { name: 'list', id: action.id };
      return { ...keep, view, returnTo: { name: 'list', id: action.id } };
    }

    case 'goCard':
      return { ...keep, view: { name: 'card' }, returnTo: originOf(state) };

    case 'goVerse':
      return { ...keep, view: { name: 'verse', passageId: action.passageId }, returnTo: originOf(state) };

    case 'leaveVerse': {
      if (state.view.name !== 'verse') return state;
      // Back on a verse page after practice or recite started from it, returnTo is that same page
      // and its own origin is gone: fall back to Home.
      const to: View = state.returnTo.name === 'verse' ? { name: 'home' } : state.returnTo;
      return { ...keep, view: to, returnTo: returnToFor(to) };
    }

    case 'goStarters': {
      const key = action.key === undefined ? (state.view.name === 'starters' ? state.view.key : null) : action.key;
      const view: View = { name: 'starters', key };
      return { ...keep, view, returnTo: state.view.name === 'starters' ? state.returnTo : originOf(state) };
    }

    case 'leaveStarters': {
      if (state.view.name !== 'starters') return state;
      const to = state.returnTo;
      return { ...keep, view: to, returnTo: returnToFor(to) };
    }

    case 'sessionStarted': {
      const view: View = { name: 'practice', sessionId: action.sessionId };
      // Another session started without ending the first (Again, Continue), or one started from
      // recite: returnTo already names where the chain began and is left alone.
      if (state.view.name === 'practice' || state.view.name === 'recite') return { ...keep, flow: action.flow, view, returnTo: state.returnTo };
      return { ...keep, flow: action.flow, view, returnTo: state.view.name === 'card' ? state.returnTo : state.view };
    }

    case 'sessionEnded':
    case 'stopForToday':
      if (state.view.name !== 'practice') return state;
      return { ...keep, view: state.returnTo, returnTo: returnToFor(state.returnTo) };

    case 'reciteStarted': {
      const v = state.view.name;
      const returnTo: View =
        v === 'practice' || v === 'recite' ? state.returnTo : v === 'card' ? state.returnTo : state.view;
      return { ...keep, view: { name: 'recite', reciteId: action.reciteId, mode: action.mode }, returnTo };
    }

    case 'reciteEnded':
      if (state.view.name !== 'recite') return state;
      return { ...keep, view: state.returnTo, returnTo: returnToFor(state.returnTo) };

    case 'passageRemoved': {
      const on = (v: View) => v.name === 'verse' && v.passageId === action.passageId;
      if (!on(state.view) && !on(state.returnTo)) return state;
      const home: View = { name: 'home' };
      // A practice session on a removed verse is left alone (the worker ends it);
      // only the destination is repaired. The same goes for a recite run.
      if (state.view.name === 'practice' || state.view.name === 'recite') return { ...keep, view: state.view, returnTo: home };
      // On the removed verse's own page: back to where it was opened from.
      if (on(state.view) && !on(state.returnTo)) {
        return { ...keep, view: state.returnTo, returnTo: returnToFor(state.returnTo) };
      }
      return { ...keep, view: home, returnTo: home };
    }

    case 'listRemoved': {
      const gone = (v: View) => v.name === 'list' && v.id === action.id;
      if (!gone(state.view) && !gone(state.returnTo)) return state;
      const home: View = { name: 'home' };
      if (state.view.name === 'practice' || state.view.name === 'recite') return { ...keep, view: state.view, returnTo: home };
      return { ...keep, view: gone(state.view) ? home : state.view, returnTo: home };
    }

    default:
      return state;
  }
}

/** True when the two views would render the same screen. */
export function sameView(a: View, b: View): boolean {
  if (a.name !== b.name) return false;
  if (a.name === 'list' && b.name === 'list') return a.id === b.id;
  if (a.name === 'starters' && b.name === 'starters') return a.key === b.key;
  if (a.name === 'verse' && b.name === 'verse') return a.passageId === b.passageId;
  if (a.name === 'practice' && b.name === 'practice') return a.sessionId === b.sessionId;
  if (a.name === 'recite' && b.name === 'recite') return a.reciteId === b.reciteId;
  return true;
}

/**
 * True when going from `a` to `b` stays on the same screen (a refresh, or a starter-set preview opened or
 * closed): mount keeps the scroll position and the focus instead of starting at the top.
 */
export function sameScreen(a: View, b: View): boolean {
  return (a.name === 'starters' && b.name === 'starters') || sameView(a, b);
}
