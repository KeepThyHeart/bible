/**
 * "A sync pull applied changes": main pushes `dataApplied` on the accounts channel after the engine commits remote rows
 * (which includes reading-plan ticks made on another device). Plain subscribe function so tests can replace it.
 */
import { accountsClient } from '../accounts/accountsClient';

/** Returns the unsubscribe; a no-op outside Electron (no module bridge). */
export function onSyncApplied(listener: () => void): () => void {
  try {
    return accountsClient.on('dataApplied', () => listener());
  } catch {
    return () => undefined;
  }
}
