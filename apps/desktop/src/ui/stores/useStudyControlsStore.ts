import { create } from 'zustand';

/**
 * Whether Study mode's controls panel is expanded. ONE setting for every Study
 * pane (not per pane): the controls are a reader's preference about how much
 * chrome they want above the text, not a property of a passage. Closed until
 * the reader opens it, and it stays as they leave it across restarts.
 */
export const STUDY_CONTROLS_OPEN_KEY = 'kth.studyControlsOpen';

function load(): boolean {
  try {
    return window.localStorage.getItem(STUDY_CONTROLS_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function persist(open: boolean): void {
  try {
    window.localStorage.setItem(STUDY_CONTROLS_OPEN_KEY, open ? '1' : '0');
  } catch {
    /* storage unavailable: the panel still opens and closes for this session */
  }
}

interface StudyControlsState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}

export const useStudyControlsStore = create<StudyControlsState>((set, get) => ({
  open: load(),
  setOpen: (open) => {
    persist(open);
    set({ open });
  },
  toggle: () => get().setOpen(!get().open),
}));

// Another window (a popped-out pane) changed it: follow.
try {
  window.addEventListener('storage', (e) => {
    if (e.key === STUDY_CONTROLS_OPEN_KEY && e.newValue !== null) {
      useStudyControlsStore.setState({ open: e.newValue === '1' });
    }
  });
} catch {
  /* no window (tests in node) */
}
