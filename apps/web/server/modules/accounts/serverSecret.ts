/**
 * The sync state directory. (Historically this file also created `server-secret.key`; since 0235 the server's
 * keys derive from the master secret, see `masterKey.ts`. An existing `server-secret.key` is no longer read or
 * created and is left in place; it can be deleted.)
 */

import { join } from 'path';

/** `<appState>/plugin-data/sync`. */
export function syncStateDir(appStateDir: string): string {
  return join(appStateDir, 'plugin-data', 'sync');
}
