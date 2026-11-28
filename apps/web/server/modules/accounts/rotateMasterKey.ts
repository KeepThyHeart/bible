/**
 * Offline master-key tool for the sync database (0235 D23). STOP THE SERVER FIRST: it must not run against
 * the same sync.db while this does.
 *
 *   tsx server/modules/accounts/rotateMasterKey.ts rotate --old-key-file OLD --new-master B64|FILE --out-key-file NEW [--compromise]
 *   tsx server/modules/accounts/rotateMasterKey.ts keys-status [--key-file FILE]      (or KTH_ACCOUNTS_MASTER_KEY)
 *
 * Common: --state-dir DIR (default $BIBLE_APP_STATE_DIR or apps/web/data; the database is DIR/plugin-data/sync/sync.db).
 * `--old-key-file` defaults to the KTH_ACCOUNTS_MASTER_KEY environment variable when omitted. `--new-master`
 * omitted: a new random master is generated. The new key file (mode 0600, never overwritten, never inside the app
 * data dir) holds the new master plus the identity subkeys of the old master: keep it, the identity keys do not rotate.
 *
 * Output never holds a key, an address or a username; only counts and key ids.
 */

import { chmodSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { SqliteProvider } from '../../providers/SqliteProvider.js';
import { AccountsConfigError } from './syncOptions.js';
import { MASTER_KEY_ENV, decodeKey, isInside, parseKeyFile } from './masterKey.js';
import type { IdentityKeyBytes } from './masterKey.js';
import { SYNC_DB_FILE } from './createAccounts.js';
import { syncStateDir } from './serverSecret.js';
import { createKeyRing, createSqliteSyncStore, deriveEscrowKeys, rotateMasterKey } from './syncServerBridge.js';

export interface CliIo { out: (line: string) => void; err: (line: string) => void; env: NodeJS.ProcessEnv }

const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');

function parseArgs(argv: string[]): { cmd: string; flags: Map<string, string | true> } {
  const [cmd = '', ...rest] = argv;
  const flags = new Map<string, string | true>();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (!a.startsWith('--')) throw new AccountsConfigError(`unexpected argument ${a}`);
    const eq = a.indexOf('=');
    if (eq > 0) flags.set(a.slice(2, eq), a.slice(eq + 1));
    else if (a === '--compromise') flags.set('compromise', true);
    else {
      const v = rest[++i];
      if (v === undefined) throw new AccountsConfigError(`${a} needs a value`);
      flags.set(a.slice(2), v);
    }
  }
  return { cmd, flags };
}

function str(flags: Map<string, string | true>, name: string): string | undefined {
  const v = flags.get(name);
  return typeof v === 'string' && v ? v : undefined;
}

function loadKey(file: string | undefined, env: NodeJS.ProcessEnv, what: string): { master: Uint8Array; identityKeys?: IdentityKeyBytes } {
  if (file) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      throw new AccountsConfigError(`${what}: the key file could not be read`);
    }
    return parseKeyFile(text, what);
  }
  const e = env[MASTER_KEY_ENV];
  if (e && e.trim()) return { master: decodeKey(e, MASTER_KEY_ENV) };
  throw new AccountsConfigError(`${what}: give a key file or set ${MASTER_KEY_ENV}`);
}

export function defaultStateDir(env: NodeJS.ProcessEnv): string {
  // apps/web/server/modules/accounts -> apps/web
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  return env.BIBLE_APP_STATE_DIR || join(packageRoot, 'data');
}

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  try {
    const { cmd, flags } = parseArgs(argv);
    const appDir = str(flags, 'state-dir') ?? defaultStateDir(io.env);
    const dir = syncStateDir(appDir);
    const dbFile = join(dir, SYNC_DB_FILE);
    if (!existsSync(dbFile)) throw new AccountsConfigError(`no ${SYNC_DB_FILE} in the sync state directory`);

    if (cmd === 'keys-status') {
      const key = loadKey(str(flags, 'key-file'), io.env, '--key-file');
      const ring = createKeyRing({ masterKey: key.master, ...(key.identityKeys ? { identityKeys: key.identityKeys } : {}) });
      const sql = new SqliteProvider(dbFile);
      try {
        const store = createSqliteSyncStore(sql, ring);
        const escrow = deriveEscrowKeys(ring.escrowSeed);
        io.out(JSON.stringify({ ...store.keyStats(escrow.keyId), escrowKeyId: escrow.keyId, sealKeyId: ring.keyId }, null, 2));
      } finally {
        sql.close();
      }
      return 0;
    }

    if (cmd !== 'rotate') throw new AccountsConfigError('usage: rotate --old-key-file F --new-master B64|FILE --out-key-file F [--compromise] | keys-status [--key-file F]');
    const oldKey = loadKey(str(flags, 'old-key-file'), io.env, '--old-key-file');
    const outFile = str(flags, 'out-key-file');
    if (!outFile) throw new AccountsConfigError('--out-key-file is required');
    if (existsSync(outFile)) throw new AccountsConfigError('--out-key-file already exists; it is never overwritten');
    if (isInside(outFile, appDir)) throw new AccountsConfigError('--out-key-file must not be inside the app data directory (it would be backed up with the data); keep it outside apps/web/data');
    const nm = str(flags, 'new-master');
    let newMaster: Uint8Array;
    if (!nm) newMaster = new Uint8Array(randomBytes(32));
    else if (existsSync(nm)) newMaster = parseKeyFile(readFileSync(nm, 'utf8'), '--new-master').master;
    else newMaster = decodeKey(nm, '--new-master');
    const compromise = flags.get('compromise') === true;

    const oldRing = createKeyRing({ masterKey: oldKey.master, ...(oldKey.identityKeys ? { identityKeys: oldKey.identityKeys } : {}) });
    const identity = oldRing.identity();
    const content = JSON.stringify({
      master: b64(newMaster),
      identity: { lookup: b64(identity.lookup), auth: b64(identity.auth), prelogin: b64(identity.prelogin) },
    }, null, 2) + '\n';
    // Write the new key file BEFORE touching the database, so a crash can never leave a rotated DB without its key.
    writeFileSync(outFile, content, { mode: 0o600, flag: 'wx' });
    try {
      chmodSync(outFile, 0o600);
    } catch {
      /* best effort */
    }
    const sql = new SqliteProvider(dbFile);
    try {
      const store = createSqliteSyncStore(sql, oldRing);
      const res = await rotateMasterKey(store, oldRing, newMaster, { compromise });
      io.out(`Rotated ${res.accounts} accounts (escrow re-wrapped ${res.escrowRewrapped}, kept ${res.escrowKept}); new seal key id ${res.ring.keyId}.`);
      io.out(compromise ? 'Compromise mode: every account is flagged rotate_recommended; clients will be asked to rotate their keys.' : 'Routine rotation: accounts were not flagged.');
      io.out('Keep the new key file safe and use it (accounts.masterKeyFile). It also holds the identity keys of the old master: without them logins stop working. Delete the old master only after the server started with the new file.');
    } catch (err) {
      try { unlinkSync(outFile); } catch { /* ignore */ }
      throw err;
    } finally {
      sql.close();
    }
    return 0;
  } catch (err) {
    // Messages name settings and flags only; never a key or a path.
    io.err(err instanceof AccountsConfigError ? err.message : `failed: ${err instanceof Error ? err.name : 'error'}`);
    return 1;
  }
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2), { out: (l) => console.log(l), err: (l) => console.error(l), env: process.env }).then((code) => { process.exitCode = code; });
}
