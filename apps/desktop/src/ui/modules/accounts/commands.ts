/** Accounts commands: open the Account & sync section of Preferences. */
import type { ICommandRegistry } from '../../services/ICommandRegistry';
import type { IDisposable } from '../../types/Command';

export const OPEN_PREFERENCES_SECTION_EVENT = 'open-preferences-section';

export function registerAccountsCommands(registry: ICommandRegistry): IDisposable[] {
  return [
    registry.register({
      id: 'accounts.openSettings',
      title: { key: 'accounts.openSettings' },
      category: { key: 'accounts.openSettings.category' },
      handler: () => {
        window.dispatchEvent(new CustomEvent(OPEN_PREFERENCES_SECTION_EVENT, { detail: 'account' }));
      },
    }),
    // 0235: version history of one note. `args = { noteId }` (the note's local id, or a .bn file path). The notes UI
    // calls `commands.execute('accounts.noteHistory', { noteId })` (or `openNoteHistory(noteId)` below).
    registry.register({
      id: 'accounts.noteHistory',
      title: { key: 'accounts.noteHistory' },
      category: { key: 'accounts.openSettings.category' },
      handler: (ctx) => openNoteHistory((ctx.args as { noteId?: unknown } | undefined)?.noteId),
    }),
  ];
}

/** Open the account section on the version history of one note. */
export async function openNoteHistory(noteId: unknown): Promise<void> {
  if (typeof noteId !== 'string' && typeof noteId !== 'number') return;
  const { useAccountsStore } = await import('./useAccountsStore');
  useAccountsStore.getState().openNoteHistory(String(noteId)); // allow-getstate: command handler, outside render
  window.dispatchEvent(new CustomEvent(OPEN_PREFERENCES_SECTION_EVENT, { detail: 'account' }));
}
