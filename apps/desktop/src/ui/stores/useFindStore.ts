import { create } from 'zustand';
import { whenContextService } from '../services/WhenContextService';

/**
 * The find bar's state. The matches themselves are DOM ranges owned by `useFindInText`; only their
 * count and the position in them live here.
 */
interface FindState {
  // State
  isVisible: boolean;
  query: string;
  matchCount: number;
  currentMatchIndex: number;
  isCaseSensitive: boolean;
  /** Counts next/previous requests, so stepping onto the same (only) match still scrolls back to it. */
  stepSeq: number;
  /** Counts requests to open the bar, so Ctrl+F while it is open returns focus to it. */
  openSeq: number;

  // Actions
  setVisible: (visible: boolean) => void;
  setQuery: (query: string) => void;
  setResult: (matchCount: number, currentMatchIndex: number) => void;
  nextMatch: () => void;
  previousMatch: () => void;
  toggleCaseSensitive: () => void;
}

export const useFindStore = create<FindState>((set, get) => ({
  // Initial state
  isVisible: false,
  query: '',
  matchCount: 0,
  currentMatchIndex: 0,
  isCaseSensitive: false,
  stepSeq: 0,
  openSeq: 0,

  // Actions
  setVisible: (visible: boolean) => {
    if (visible) set({ isVisible: true, openSeq: get().openSeq + 1 });
    // The query is kept for re-opening.
    else set({ isVisible: false, matchCount: 0, currentMatchIndex: 0 });
  },

  setQuery: (query: string) => set({ query }),

  setResult: (matchCount: number, currentMatchIndex: number) => set({ matchCount, currentMatchIndex }),

  nextMatch: () => {
    const { matchCount, currentMatchIndex, stepSeq } = get();
    if (matchCount === 0) return;
    set({ currentMatchIndex: (currentMatchIndex + 1) % matchCount, stepSeq: stepSeq + 1 });
  },

  previousMatch: () => {
    const { matchCount, currentMatchIndex, stepSeq } = get();
    if (matchCount === 0) return;
    set({ currentMatchIndex: (currentMatchIndex - 1 + matchCount) % matchCount, stepSeq: stepSeq + 1 });
  },

  toggleCaseSensitive: () => set({ isCaseSensitive: !get().isCaseSensitive }),
}));

// Publish findBarOpen into WhenContextService whenever visibility changes.
function publishFindWhenContext(state: { isVisible: boolean }): void {
  whenContextService.set('findBarOpen', state.isVisible === true);
}

publishFindWhenContext(useFindStore.getState());
useFindStore.subscribe(publishFindWhenContext);
