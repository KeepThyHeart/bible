/** Sync status store (contracts 0063 §8): a core ReadableStore, so both apps' hooks can read it. */
import type { ReadableStore } from '../../Ui/ReadableStore';
import type { ApiErrorCode } from '../api';

export interface SyncStatus {
  state: 'signed-out' | 'locked' | 'idle' | 'syncing' | 'offline' | 'error';
  accountEmail?: string; lastSyncedAt?: string; pending: number; opaque: number;
  /**
   * Rows skipped as too large this session (they stay on this device only); kept while those rows remain failed,
   * cleared when a row is edited smaller / succeeds. Absent when none. `tooLargeLimit` is the max note content in bytes.
   */
  tooLarge?: number; tooLargeLimit?: number;
  error?: { code: ApiErrorCode | 'crypto' | 'network' | 'internal'; message: string };
  /**
   * 0235 section 5: the mass-delete brake is holding deletes. `send`: these local deletes were not pushed (everything
   * else was); `receive`: the run stopped before applying them. `deletes` counts root deletes only (cascaded children
   * are not counted); `byKind` by record kind. Cleared by `confirmDeletes`, `keepDeleted`, `keepMine` and a run that
   * does not trip.
   */
  paused?: { direction: 'send' | 'receive'; deletes: number; byKind: Record<string, number> };
  /** 0235 section 13: writing items kept on this device only while "Sync my writing" is off (absent before a count). */
  localOnly?: number;
  /** 0235: something worth telling the user that did not stop sync (an automatic backup failed). */
  warning?: { code: 'backup_failed'; message: string };
}
export interface SyncStatusStore extends ReadableStore<SyncStatus> { set(patch: Partial<SyncStatus>): void }

function sameError(a: SyncStatus['error'], b: SyncStatus['error']): boolean {
  return a === b || (a !== undefined && b !== undefined && a.code === b.code && a.message === b.message);
}

/**
 * A small immutable store: `set` merges the patch into a NEW snapshot object and notifies listeners only when a
 * field actually changed, so `getSnapshot()` is stable between changes (the `useSyncExternalStore` rule). A key
 * present in the patch with the value `undefined` clears that field (e.g. `{ error: undefined }`).
 */
export function createSyncStatusStore(initial?: Partial<SyncStatus>): SyncStatusStore {
  let snapshot: SyncStatus = { state: 'signed-out', pending: 0, opaque: 0, ...initial };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(patch) {
      const next: SyncStatus = { ...snapshot };
      let changed = false;
      for (const key of Object.keys(patch) as Array<keyof SyncStatus>) {
        const value = patch[key];
        const cur = snapshot[key];
        const same = key === 'error'
          ? sameError(snapshot.error, value as SyncStatus['error'])
          : typeof value === 'object' && value !== null && typeof cur === 'object' && cur !== null
            ? JSON.stringify(cur) === JSON.stringify(value)   // paused / warning: plain data, compared by value
            : cur === value;
        if (same && (key in snapshot || value === undefined)) continue;
        changed = true;
        if (value === undefined) delete (next as unknown as Record<string, unknown>)[key];
        else (next as unknown as Record<string, unknown>)[key] = value;
      }
      if (!changed) return;
      snapshot = next;
      for (const l of [...listeners]) l();
    },
  };
}
