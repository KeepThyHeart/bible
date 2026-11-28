/**
 * Loads the sync server's master secret (0235 D18). Sources, in order: the environment variable
 * `KTH_ACCOUNTS_MASTER_KEY` (base64, 32 bytes), then the file named by `accounts.masterKeyFile`.
 * A key file is either a JSON object `{"master": base64, "identity"?: {lookup, auth, prelogin}}` (written by the
 * rotation CLI; `identity` carries the identity subkeys of the original master) or just the raw base64 master.
 *
 * Failures throw AccountsConfigError naming the setting only. Neither the key, nor a path, nor file contents are
 * ever put in a message or a log line.
 */

import { existsSync, readFileSync, realpathSync } from 'fs';
import { dirname, isAbsolute, relative, resolve } from 'path';
import { AccountsConfigError } from './syncOptions.js';

export const MASTER_KEY_ENV = 'KTH_ACCOUNTS_MASTER_KEY';
export const MASTER_KEY_BYTES = 32;

export interface IdentityKeyBytes { lookup: Uint8Array; auth: Uint8Array; prelogin: Uint8Array }

export interface LoadedMasterKey {
  master: Uint8Array;
  identityKeys?: IdentityKeyBytes;
  source: 'env' | 'file';
}

const B64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

/** Decodes a base64 (or base64url) string that must hold exactly 32 bytes; `what` names the setting. */
export function decodeKey(value: unknown, what: string): Uint8Array {
  if (typeof value !== 'string') throw new AccountsConfigError(`${what} must be a base64 string`);
  const s = value.trim();
  if (!s || !B64.test(s)) throw new AccountsConfigError(`${what} is not valid base64`);
  const bytes = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (bytes.length !== MASTER_KEY_BYTES) throw new AccountsConfigError(`${what} must decode to exactly ${MASTER_KEY_BYTES} bytes`);
  return new Uint8Array(bytes);
}

/** Parses the content of a key file (JSON or a bare base64 master). */
export function parseKeyFile(text: string, what = 'accounts.masterKeyFile'): { master: Uint8Array; identityKeys?: IdentityKeyBytes } {
  const t = text.trim();
  if (t.startsWith('{')) {
    let obj: unknown;
    try {
      obj = JSON.parse(t);
    } catch {
      throw new AccountsConfigError(`${what} is not valid JSON`);
    }
    const o = obj as { master?: unknown; identity?: { lookup?: unknown; auth?: unknown; prelogin?: unknown } };
    const master = decodeKey(o.master, `${what} "master"`);
    if (o.identity === undefined) return { master };
    if (!o.identity || typeof o.identity !== 'object') throw new AccountsConfigError(`${what} "identity" must be an object`);
    return {
      master,
      identityKeys: {
        lookup: decodeKey(o.identity.lookup, `${what} identity.lookup`),
        auth: decodeKey(o.identity.auth, `${what} identity.auth`),
        prelogin: decodeKey(o.identity.prelogin, `${what} identity.prelogin`),
      },
    };
  }
  return { master: decodeKey(t, what) };
}

/** Real path of `p`, resolving symlinks through the deepest existing ancestor (the file may not exist yet). */
function realish(p: string): string {
  let cur = resolve(p);
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const up = dirname(cur);
    if (up === cur) break;
    tail.unshift(cur.slice(up.length + 1));
    cur = up;
  }
  let base = cur;
  try {
    base = realpathSync(cur);
  } catch {
    /* keep the lexical path */
  }
  return resolve(base, ...tail);
}

/** True when `file` resolves to a place inside `dir` (symlinks resolved). */
export function isInside(file: string, dir: string): boolean {
  const rel = relative(realish(dir), realish(file));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export interface LoadMasterKeyOptions {
  masterKeyFile?: string;
  /** The app state directory (apps/web/data, BIBLE_DATA_DIR): a key file anywhere inside it is refused. */
  stateDir: string;
  env?: NodeJS.ProcessEnv;
}

export function loadMasterKey(o: LoadMasterKeyOptions): LoadedMasterKey {
  const env = (o.env ?? process.env)[MASTER_KEY_ENV];
  if (env !== undefined && env.trim() !== '') {
    return { master: decodeKey(env, MASTER_KEY_ENV), source: 'env' };
  }
  const file = o.masterKeyFile?.trim();
  if (!file) {
    throw new AccountsConfigError(`no master key: set ${MASTER_KEY_ENV} (base64, 32 bytes; generate with "openssl rand -base64 32") or accounts.masterKeyFile`);
  }
  if (isInside(file, o.stateDir)) {
    throw new AccountsConfigError('accounts.masterKeyFile must not be inside the app data directory (it would be backed up with the data); keep it outside apps/web/data');
  }
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new AccountsConfigError('accounts.masterKeyFile could not be read');
  }
  return { ...parseKeyFile(text), source: 'file' };
}
