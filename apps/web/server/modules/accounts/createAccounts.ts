/**
 * Builds the sync server for the web host: its own SQLite file (WAL) and state under
 * `<appState>/plugin-data/sync`, the router (with an HSTS header when `publicUrl` is https) and the
 * hourly purge. Imported only by `routes.ts`, so a disabled module never loads any of it.
 */

import { mkdirSync } from 'fs';
import { join } from 'path';
import { Router } from 'express';
import type { AccountsSettings, TrustProxySetting } from '../../SiteConfig.js';
import { SqliteProvider } from '../../providers/SqliteProvider.js';
import { logger } from '../../utils/logger.js';
import { consoleEmailSender, createSmtpEmailSender, createSyncServer, SyncDbOutdatedError } from './syncServerBridge.js';
import type { SyncServer } from './syncServerBridge.js';
import { syncStateDir } from './serverSecret.js';
import { loadMasterKey } from './masterKey.js';
import { acceptableTrustProxy, TRUST_PROXY_HELP } from '../../trustProxy.js';
import { AccountsConfigError, buildEmailSender, buildSyncOptions, consoleMailAllowed, parsePublicUrl } from './syncOptions.js';

export const SYNC_DB_FILE = 'sync.db';
export const PURGE_INTERVAL_MS = 60 * 60 * 1000;
/** Strict-Transport-Security for the sync API when `publicUrl` is https (global HSTS belongs to the host). */
export const HSTS_VALUE = 'max-age=31536000';

export interface AccountsInstance {
  router: Router;
  server: SyncServer;
  /** Stops the purge timer and closes the server (and its database). Idempotent. */
  close(): void;
}

export interface CreateAccountsOptions {
  settings: AccountsSettings;
  appStateDir: string;
  /** The configured `server.trustProxy` (undefined = unset). `true` and unset are refused: see `acceptableTrustProxy`. */
  trustProxy?: TrustProxySetting;
  /** Test hook: environment to read `KTH_ACCOUNTS_MASTER_KEY` from (default `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Test hook: purge interval. */
  purgeIntervalMs?: number;
  /** Test hook: capture log lines instead of the server log. */
  log?: (level: 'info' | 'warn' | 'error', message: string) => void;
}

export function createAccounts(o: CreateAccountsOptions): AccountsInstance {
  const log = o.log ?? ((level, message) => logger[level](`[accounts] ${message}`));
  const parsedUrl = parsePublicUrl(o.settings.publicUrl); // fail on a bad config before touching the disk
  if (!acceptableTrustProxy(o.trustProxy)) {
    log('error', TRUST_PROXY_HELP);
    throw new AccountsConfigError('server.trustProxy must be set to a hop count, a subnet list or false (not true or unset)');
  }
  const dir = syncStateDir(o.appStateDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = loadMasterKey({ masterKeyFile: o.settings.masterKeyFile, stateDir: o.appStateDir, env: o.env });
  const consoleOptIn = o.settings.email.allowConsoleOnPublicHost === true;
  const email = buildEmailSender(o.settings.email, {
    console: () => consoleEmailSender(),
    smtp: (opts) => createSmtpEmailSender(opts),
  }, consoleMailAllowed(parsedUrl, consoleOptIn));
  if (o.settings.email.kind !== 'smtp' && consoleOptIn && !consoleMailAllowed(parsedUrl)) {
    log('warn', 'console mail is on for a public host (accounts.email.allowConsoleOnPublicHost): sign-in and reset links are written to the server log; use it for a test site only');
  }
  const sql = new SqliteProvider(join(dir, SYNC_DB_FILE));
  const { options, publicUrl } = buildSyncOptions(o.settings, {
    sql,
    masterKey: key.master,
    ...(key.identityKeys ? { identityKeys: key.identityKeys } : {}),
    email,
    log: (level, message) => log(level, message), // meta is dropped on purpose
  });
  let server: SyncServer;
  try {
    server = createSyncServer(options);
  } catch (err) {
    sql.close();
    if (err instanceof SyncDbOutdatedError || (err as { code?: string } | null)?.code === 'sync_db_outdated') {
      log('error', `${SYNC_DB_FILE} is from an older pre-release schema and holds accounts: stop the server, move ${SYNC_DB_FILE} (with its -wal and -shm files) out of ${'plugin-data/sync'}, then start it again (users sign up again; see docs/accounts/operator.md)`);
      throw new AccountsConfigError('the sync database is from an older test-era version; the operator must move sync.db aside (see the server log)');
    }
    throw err;
  }
  try {
    const k = server.keysStatus();
    log('info', `keys: ${k.accounts} accounts, sealed under ${JSON.stringify(k.byKeyId)}, escrow ${k.withEscrow} (current key ${k.escrowKeyId ?? 'none'}), rotate recommended ${k.rotateRecommended}; master key from ${key.source === 'env' ? 'KTH_ACCOUNTS_MASTER_KEY' : 'accounts.masterKeyFile'}`);
  } catch {
    log('warn', 'could not read the key status');
  }

  const router = Router();
  if (publicUrl.protocol === 'https:') {
    router.use((_req, res, next) => {
      res.setHeader('Strict-Transport-Security', HSTS_VALUE);
      next();
    });
  }
  router.use(server.router);

  const timer = setInterval(() => {
    server.purgeExpired().catch((err: unknown) => log('warn', `purge failed: ${err instanceof Error ? err.message : 'error'}`));
  }, o.purgeIntervalMs ?? PURGE_INTERVAL_MS);
  timer.unref();

  let closed = false;
  return {
    router,
    server,
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      server.close();
    },
  };
}
