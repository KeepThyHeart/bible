/**
 * The note dialog's "History" entry point, decoupled from the lazy accounts chunk: the accounts module registers
 * itself here while active (flag `accounts` on), the annotations overlay only reads this tiny store.
 */
export interface NoteHistoryEntry {
  /** True while an account is signed in. */
  signedIn(): boolean;
  /** Open the history dialog for a local note. */
  open(noteId: number): void;
  subscribe(cb: () => void): () => void;
}

let entry: NoteHistoryEntry | null = null;
let offEntry: (() => void) | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const l of [...listeners]) l(); };

export const noteHistory = {
  set(e: NoteHistoryEntry | null): void {
    offEntry?.();
    entry = e;
    offEntry = e ? e.subscribe(notify) : null;
    notify();
  },
  /** `true` when the History menu item should show. */
  available(): boolean { return entry?.signedIn() ?? false; },
  open(noteId: number): void { entry?.open(noteId); },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
};
