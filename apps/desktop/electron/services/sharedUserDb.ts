import { app } from 'electron';
import { dirname, join } from 'path';
import { existsSync, mkdirSync, statSync } from 'fs';
import log from 'electron-log';
import { EncryptedSqliteProvider } from '../providers/EncryptedSqliteProvider';
import { getOrCreateEncryptionKey, getKeyStatus, EncryptionKeyUnreadableError, type KeyProtection, type KeyUnreadableReason } from '../utils/encryptionKeyManager';
import { Backup } from '@bible/core';
import { createPreRestoreSnapshot } from './backup/nodeAdapters';

/**
 * Shared encrypted user database connection singleton.
 * Opens the user DB once and shares across session, notes, and highlight handlers.
 */

let userDb: EncryptedSqliteProvider | null = null;
/**
 * The in-flight open. `getSharedUserDb` used to test `if (!userDb)` and then
 * `await` the key lookup -- so every caller that arrived during that await saw
 * a null `userDb` and opened its own connection. At startup that is five
 * callers (session handlers, notes, highlights, the extension host, file
 * notes), i.e. five SQLCipher key derivations instead of one, serialised on the
 * main thread. Caching the PROMISE is what makes this a singleton.
 */
let userDbOpening: Promise<EncryptedSqliteProvider> | null = null;

let lockedError: EncryptionKeyUnreadableError | null = null;
let lockedLogged = false;

export interface UserDbStatus {
  state: 'ok' | 'locked' | 'pending';
  reason?: KeyUnreadableReason;
  backend?: string;
  protection?: KeyProtection;
  upgraded?: boolean;
}

/** What the renderer needs to know: open, locked (key unreadable) or not tried yet. */
export function getUserDbStatus(): UserDbStatus {
  if (userDb) {
    const k = getKeyStatus();
    return { state: 'ok', ...(k.protection ? { protection: k.protection } : {}), ...(k.backend ? { backend: k.backend } : {}), upgraded: k.upgradedThisRun };
  }
  if (lockedError) {
    return { state: 'locked', reason: lockedError.reason, ...(lockedError.backend ? { backend: lockedError.backend } : {}) };
  }
  return { state: 'pending' };
}

/** Absolute path of the encrypted user database file (creating its folder). */
export function getUserDbPath(username: string = 'default'): string {
  const userDataPath = app.getPath('userData');
  const dbDir = join(userDataPath, 'data', 'users');

  // Ensure directory exists
  if (!existsSync(dbDir)) {
    mkdirSync(dbDir, { recursive: true });
  }

  return join(dbDir, `user_${username}.db`);
}

/**
 * Get the shared encrypted user database, opening it on first access.
 */
export async function getSharedUserDb(username: string = 'default'): Promise<EncryptedSqliteProvider> {
  if (userDb) return userDb;
  if (!userDbOpening) {
    userDbOpening = (async () => {
      const dbPath = getUserDbPath(username);
      log.info('[SharedUserDb] Opening encrypted user database at:', dbPath);

      // Only an absent or empty database may get a brand-new key.
      const allowCreate = !existsSync(dbPath) || statSync(dbPath).size === 0;
      const encryptionKey = await getOrCreateEncryptionKey({ allowCreate });
      lockedError = null;
      lockedLogged = false;
      const db = new EncryptedSqliteProvider(dbPath, encryptionKey);
      // Task 0150: the user schema moves to v3 (new tables only). Keep a copy of an
      // existing database first; a failed copy only warns.
      try {
        const before = Backup.readUserSchemaVersion(db);
        const hasUserTables = db.queryOne("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='user_note'") !== undefined;
        if ((before > 0 || hasUserTables) && before < Backup.USER_SCHEMA_VERSION) {
          db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
          createPreRestoreSnapshot({ userDbPath: dbPath, root: join(dirname(dbPath), 'pre-migration'), keep: 3 });
          log.info(`[SharedUserDb] user schema v${before} -> v${Backup.USER_SCHEMA_VERSION}: copied the database first`);
        }
      } catch (e) {
        log.warn('[SharedUserDb] pre-migration copy failed', e);
      }
      userDb = db;

      log.info('[SharedUserDb] Encrypted user database opened successfully');
      return db;
    })().catch((err: unknown) => {
      // A failed open must not poison every later attempt.
      userDbOpening = null;
      if (err instanceof EncryptionKeyUnreadableError) {
        lockedError = err;
        if (!lockedLogged) {
          lockedLogged = true;
          log.error('[SharedUserDb] User database is locked:', err.message);
        }
      }
      throw err;
    });
  }
  return userDbOpening;
}

/**
 * Close the shared user database connection. Call on app shutdown.
 */
export function closeSharedUserDb(): void {
  if (userDb) {
    try {
      userDb.close();
      log.info('[SharedUserDb] User database closed');
    } catch (error) {
      log.error('[SharedUserDb] Error closing user database:', error);
    }
    userDb = null;
    userDbOpening = null;
  }
}
