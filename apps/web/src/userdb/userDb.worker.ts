/// <reference lib="webworker" />
/**
 * The user-DB worker. Owned by the leader tab only (see leader.ts); it holds the OPFS handle.
 * Messages in: `UserDbRequestMessage`. Messages out: `UserDbResponse` (has `id`) or `UserDbEvent` (has `event`).
 * Extensions (M3): `sync` = the sync host (S4), `import` = the one-shot `kth-user-data` copy (S1). After a wipe the
 * IndexedDB stores `kth-secrets` and `kth-user-data` are deleted too.
 */
import { createAutoBackupStore } from './autoBackups';
import { handleBackup } from './backupExport';
import { createUserDbHandler } from './handler';
import { importKthUserData } from './importKthUserData';
import { openUserDb } from './openUserDb';
import { openNativeUserDb } from './openNativeUserDb';
import { openPhoneUserDb } from './openPhoneUserDb';
import type { UserDbEvent, UserDbRequestMessage, UserDbResponse } from './protocol';
import { createSyncHost } from './sync/syncHost';
import { wipeBrowserStores } from './wipeStores';

const scope = self as unknown as DedicatedWorkerGlobalScope;

const backups = createAutoBackupStore();
const sync = createSyncHost({ backups, fetch: scope.fetch.bind(scope), indexedDB: scope.indexedDB, origin: scope.location.origin });

const handler = createUserDbHandler({
  // Phone build (Vite mode `android`): the durable copy is the native SQLCipher database. Dead code elsewhere.
  open: import.meta.env.MODE === 'android' ? ({ hostCall }) => openPhoneUserDb(hostCall, { native: openNativeUserDb, web: openUserDb }) : () => openUserDb(),
  emit: (event: UserDbEvent) => scope.postMessage(event),
  extensions: { backup: handleBackup, sync: (req, ctx) => sync.handle(req, ctx), import: importKthUserData },
  onLocalWrite: (tables) => sync.notifyLocalChange(tables),
  // The automatic backups hold the wiped data: they go too (0235).
  onWipe: async () => { await backups.clear(); await wipeBrowserStores(scope.indexedDB); },
});

scope.onmessage = (e: MessageEvent<UserDbRequestMessage>) => {
  const { id, ...req } = e.data;
  handler.handle(req).then(
    (value): UserDbResponse => ({ id, ok: true, value }),
    (error): UserDbResponse => ({ id, ok: false, error: handler.fail(error) }),
  ).then((res) => scope.postMessage(res));
};
