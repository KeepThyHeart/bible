/**
 * The notes UI's "History" entry point, decoupled from the lazy accounts module: the module registers here while
 * active (see `modules/accounts/module.ts`); the notes UI only reads this tiny store.
 */
import { useSyncExternalStore } from 'react';

export interface NoteHistoryEntry {
  /** Runs `accounts.noteHistory` for a note (.bn path relative to the notes dir, or a user_note row id). */
  open(noteId: string): void;
}

let entry: NoteHistoryEntry | null = null;
let signedIn = false;
const listeners = new Set<() => void>();
const notify = () => { for (const l of [...listeners]) l(); };

export const noteHistoryEntry = {
  /** Called by the accounts module: `null` removes the entry. */
  register(e: NoteHistoryEntry | null): void { entry = e; if (!e) signedIn = false; notify(); },
  setSignedIn(v: boolean): void { if (signedIn !== v) { signedIn = v; notify(); } },
  available(): boolean { return entry !== null && signedIn; },
  open(noteId: string): void { entry?.open(noteId); },
  subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; },
};

/** True while the accounts module is active and an account is signed in. */
export function useNoteHistoryAvailable(): boolean {
  return useSyncExternalStore(noteHistoryEntry.subscribe, noteHistoryEntry.available, noteHistoryEntry.available);
}
