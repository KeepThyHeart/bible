/**
 * Lazy half of the Accounts module (desktop, task 0150). Activated once the renderer is idle: it loads the sync
 * status and keeps it current from main's `statusChanged` events. Switching the module off removes the subscription.
 */
import type { FeatureModuleContext } from '@bible/core/browser';
import { accountsClient } from './accountsClient';
import { useAccountsStore } from './useAccountsStore';
import { openNoteHistory } from './commands';
import { noteHistoryEntry } from '../../services/noteHistoryEntry';

const signedIn = (s: { state: string } | null): boolean => s !== null && s.state !== 'signed-out' && s.state !== 'locked';

export async function activate(ctx: FeatureModuleContext): Promise<void> {
  let unsubscribe: (() => void) | undefined;
  try {
    unsubscribe = accountsClient.on('statusChanged', (status) => useAccountsStore.getState().setStatus(status)); // allow-getstate: event handler
  } catch {
    return; // no module bridge (not running in Electron)
  }
  ctx.subscriptions.push({ dispose: unsubscribe });
  // The notes UI's History item (a note's context menu): shown while signed in; runs `accounts.noteHistory`.
  noteHistoryEntry.register({ open: (noteId) => { void openNoteHistory(noteId); } });
  noteHistoryEntry.setSignedIn(signedIn(useAccountsStore.getState().status)); // allow-getstate: activation
  const offStore = useAccountsStore.subscribe((st) => noteHistoryEntry.setSignedIn(signedIn(st.status)));
  ctx.subscriptions.push({ dispose: () => { offStore(); noteHistoryEntry.register(null); } });
  await useAccountsStore.getState().refreshStatus(); // allow-getstate: activation, outside render
}
