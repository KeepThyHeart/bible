import { create } from 'zustand';

/**
 * Whether Reading mode's controls panel is expanded. Like Study mode's
 * (`useStudyControlsStore`): one setting for every Reading pane, closed until
 * the reader opens it, and kept as they leave it across restarts.
 */
export const READING_CONTROLS_OPEN_KEY = 'kth.readingControlsOpen';

function load(): boolean {
  try {
    return window.localStorage.getItem(READING_CONTROLS_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function persist(open: boolean): void {
  try {
    window.localStorage.setItem(READING_CONTROLS_OPEN_KEY, open ? '1' : '0');
  } catch {
    /* storage unavailable: the panel still opens and closes for this session */
  }
}

interface ReadingControlsState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}

export const useReadingControlsStore = create<ReadingControlsState>((set, get) => ({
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
    if (e.key === READING_CONTROLS_OPEN_KEY && e.newValue !== null) {
      useReadingControlsStore.setState({ open: e.newValue === '1' });
    }
  });
} catch {
  /* no window (tests in node) */
}
