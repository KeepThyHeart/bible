import * as crypto from 'crypto';
import { app, safeStorage } from 'electron';
import { join } from 'path';
import {
  existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, renameSync, chmodSync, statSync,
  openSync, closeSync, fsyncSync, writeSync,
} from 'fs';
import log from 'electron-log';

const KEY_FILENAME = 'encryption-key.enc';
const FILE_KEY_FILENAME = 'encryption-key.file';
const KEY_RE = /^[0-9a-f]{64}$/;

export type KeyProtection = 'os' | 'file';
export type KeyUnreadableReason = 'keyring_unavailable' | 'decrypt_failed' | 'key_missing' | 'file_invalid' | 'storage_unavailable';

function reasonMessage(reason: KeyUnreadableReason, path: string, backend?: string): string {
  switch (reason) {
    case 'keyring_unavailable':
      return `The saved encryption key is protected by the OS keyring, which is not available in this session` +
        `${backend ? ` (backend: ${backend})` : ''} (${path}). Your data is untouched; a new key was NOT created. ` +
        'Start or unlock your keyring and restart the app.';
    case 'storage_unavailable':
      return `No secure storage is available to protect a new encryption key${backend ? ` (backend: ${backend})` : ''} (${path}). Nothing was written.`;
    case 'key_missing':
      return `The user database exists but its encryption key is missing (${path}). Your data is untouched; a new key was NOT created.`;
    case 'file_invalid':
      return `The key file is damaged or invalid (${path}). Your data is untouched; a new key was NOT created.`;
    default:
      return `The saved encryption key could not be read (${path}). Your data is untouched; ` +
        'a new key was NOT created. Allow keychain/keyring access and restart the app.';
  }
}

/**
 * Thrown when a saved key exists but cannot be read (or is required but
 * missing). Nothing is ever overwritten in that case: generating a new key
 * would make the existing encrypted user database permanently unreadable.
 */
export class EncryptionKeyUnreadableError extends Error {
  readonly code = 'ENCRYPTION_KEY_UNREADABLE';
  constructor(
    readonly keyFilePath: string,
    cause?: unknown,
    readonly reason: KeyUnreadableReason = 'decrypt_failed',
    readonly backend?: string,
  ) {
    super(reasonMessage(reason, keyFilePath, backend));
    this.name = 'EncryptionKeyUnreadableError';
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

let cachedKey: string | null = null;
let keyProtection: KeyProtection | null = null;
let keyBackend: string | null = null;
let upgradedThisRun = false;

export function getKeyStatus(): { protection: KeyProtection | null; backend: string | null; upgradedThisRun: boolean } {
  return { protection: keyProtection, backend: keyBackend, upgradedThisRun };
}

function getBackend(): string | null {
  try {
    const fn = (safeStorage as unknown as { getSelectedStorageBackend?: () => string }).getSelectedStorageBackend;
    return typeof fn === 'function' ? fn.call(safeStorage) : null;
  } catch {
    return null;
  }
}

/** The file fallback is allowed only on Linux when Electron has no real keyring (basic_text). */
export function canUseFileFallback(): boolean {
  return process.platform === 'linux' && getBackend() === 'basic_text';
}

function getSecretsDir(): string {
  const dir = join(app.getPath('userData'), 'secrets');
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function getKeyFilePath(): string {
  return join(getSecretsDir(), KEY_FILENAME);
}

function getFileKeyPath(): string {
  return join(getSecretsDir(), FILE_KEY_FILENAME);
}

/** Atomic write: temp file in the same directory, then rename. */
function writeAtomic(path: string, data: Buffer | string): void {
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, data, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* nothing to clean */ }
    throw err;
  }
}

/** Returns null only when no key file exists; throws EncryptionKeyUnreadableError when it exists but cannot be read. */
function readEncryptedKey(): string | null {
  const path = getKeyFilePath();
  if (!existsSync(path)) return null;
  try {
    const blob = readFileSync(path);
    return safeStorage.decryptString(blob);
  } catch (err) {
    log.error('[Encryption] Failed to decrypt key file:', err);
    throw new EncryptionKeyUnreadableError(path, err, 'decrypt_failed');
  }
}

function writeEncryptedKey(hexKey: string): void {
  const blob = safeStorage.encryptString(hexKey);
  writeFileSync(getKeyFilePath(), blob, { mode: 0o600 });
}

/** Returns null when the file does not exist; throws file_invalid when it is not a valid key file. */
function readFileKey(): string | null {
  const path = getFileKeyPath();
  if (!existsSync(path)) return null;
  try {
    try {
      if ((statSync(path).mode & 0o077) !== 0) log.warn(`[Encryption] ${path} was readable by others; tightening to 0600`);
      chmodSync(path, 0o600);
    } catch (err) {
      log.warn('[Encryption] Could not chmod key file:', err);
    }
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { format?: unknown; key?: unknown };
    if (parsed?.format !== 'kth-user-db-key' || typeof parsed.key !== 'string' || !KEY_RE.test(parsed.key)) {
      throw new Error('not a valid key file');
    }
    return parsed.key;
  } catch (err) {
    log.error('[Encryption] Key file is invalid:', err);
    throw new EncryptionKeyUnreadableError(path, err, 'file_invalid');
  }
}

function writeFileKey(hexKey: string, backend: string | null): void {
  const body = JSON.stringify(
    { format: 'kth-user-db-key', version: 1, protection: 'file-permissions', key: hexKey, created: new Date().toISOString(), backend },
    null,
    2,
  );
  writeAtomic(getFileKeyPath(), body);
}

/** Overwrite with zeros, fsync, unlink. Best effort (SSD/COW file systems may keep old blocks). */
function shredFileKey(): void {
  const path = getFileKeyPath();
  try {
    const size = statSync(path).size;
    const fd = openSync(path, 'r+');
    try {
      writeSync(fd, Buffer.alloc(size));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (err) {
    log.warn('[Encryption] Could not overwrite old key file before removal:', err);
  }
  try {
    unlinkSync(path);
    log.info('[Encryption] Removed old key file (SSD/copy-on-write file systems may retain old blocks)');
  } catch (err) {
    log.warn('[Encryption] Could not remove old key file:', err);
  }
}

/** Move a file-protected key into the OS keyring. Returns true on success; on any failure keeps the file. */
function tryUpgradeToKeyring(key: string, backend: string | null): boolean {
  const encPath = getKeyFilePath();
  let wroteEnc = false;
  try {
    const blob = safeStorage.encryptString(key);
    if (safeStorage.decryptString(blob) !== key) throw new Error('verification mismatch');
    writeAtomic(encPath, blob);
    wroteEnc = true;
    if (safeStorage.decryptString(readFileSync(encPath)) !== key) throw new Error('read-back mismatch');
  } catch (err) {
    log.warn('[Encryption] Key upgrade to OS keyring failed; keeping the key file:', err);
    if (wroteEnc) {
      try { unlinkSync(encPath); } catch { /* best effort */ }
    }
    return false;
  }
  shredFileKey();
  log.info(`[Encryption] Key protection upgraded: file -> OS keyring (${backend ?? 'unknown'})`);
  return true;
}

// One-shot migration from the old keytar-backed key store. keytar is no longer
// a dependency - the dynamic require below is best-effort, and a missing or
// broken binding is treated as "no prior key to migrate."
interface KeytarLike {
  getPassword(service: string, account: string): Promise<string | null>;
  deletePassword(service: string, account: string): Promise<boolean>;
}

async function migrateFromKeytar(): Promise<string | null> {
  let keytar: KeytarLike;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    keytar = require('keytar') as KeytarLike;
  } catch {
    return null;
  }
  try {
    const key = await keytar.getPassword('bible-desktop-app', 'user-db-encryption-key');
    if (!key) return null;
    log.info('[Encryption] Migrating encryption key from OS keychain to safeStorage');
    writeEncryptedKey(key);
    try {
      await keytar.deletePassword('bible-desktop-app', 'user-db-encryption-key');
    } catch (err) {
      log.warn('[Encryption] Failed to remove old keytar entry after migration:', err);
    }
    return key;
  } catch (err) {
    log.warn('[Encryption] keytar migration attempt failed:', err);
    return null;
  }
}

/**
 * Get or create the encryption key for user databases.
 *
 * Stores the key as a safeStorage-encrypted blob under userData/secrets/.
 * On first run after upgrading from a keytar-based install, migrates any
 * existing key out of the OS keychain. Cached in memory after first call.
 */
export async function getOrCreateEncryptionKey(opts: { allowCreate?: boolean } = {}): Promise<string> {
  const allowCreate = opts.allowCreate ?? true;
  if (cachedKey) return cachedKey;

  // The deterministic test key must NEVER be used by a real (packaged) install,
  // even if NODE_ENV=test leaks into its environment - that would make every
  // user's database trivially decryptable. Gate it on `!app.isPackaged`.
  if (process.env.NODE_ENV === 'test' && !app.isPackaged) {
    log.info('[Encryption] Test mode: using deterministic encryption key');
    cachedKey = crypto.createHash('sha256').update('bible-test-key').digest('hex');
    return cachedKey;
  }

  // `basic_text` never counts as OS protection, even if a future Electron (or a
  // setUsePlainTextEncryption call) reports it as available: its key is public.
  const avail = safeStorage.isEncryptionAvailable() && getBackend() !== 'basic_text';
  const backend = getBackend();
  const encPath = getKeyFilePath();
  const filePath = getFileKeyPath();
  const done = (key: string, protection: KeyProtection): string => {
    cachedKey = key;
    keyProtection = protection;
    keyBackend = backend;
    return key;
  };

  if (existsSync(encPath)) {
    if (!avail) {
      if (existsSync(filePath)) {
        const fileKey = readFileKey();
        log.warn('[Encryption] OS keyring unavailable; using the key file');
        return done(fileKey as string, 'file');
      }
      throw new EncryptionKeyUnreadableError(encPath, undefined, 'keyring_unavailable', backend ?? undefined);
    }
    const key = readEncryptedKey() as string;
    if (existsSync(filePath)) {
      let fileKey: string | null = null;
      try {
        fileKey = readFileKey();
      } catch {
        fileKey = null;
      }
      if (fileKey === key) {
        log.info('[Encryption] Finishing an interrupted key upgrade: removing the old key file');
        shredFileKey();
      } else {
        log.error('[Encryption] Both key files exist with different keys; leaving both and using the OS keyring key');
      }
    }
    log.info('[Encryption] Loaded encryption key from safeStorage');
    return done(key, 'os');
  }

  if (existsSync(filePath)) {
    const key = readFileKey() as string;
    if (avail && process.platform === 'linux' && backend !== 'basic_text') {
      if (tryUpgradeToKeyring(key, backend)) {
        upgradedThisRun = true;
        return done(key, 'os');
      }
    }
    log.info('[Encryption] Loaded encryption key from key file');
    return done(key, 'file');
  }

  if (avail) {
    const migrated = await migrateFromKeytar();
    if (migrated) return done(migrated, 'os');
  }

  if (!allowCreate) {
    throw new EncryptionKeyUnreadableError(encPath, undefined, 'key_missing', backend ?? undefined);
  }

  if (avail) {
    log.info('[Encryption] No encryption key found, generating new key...');
    const key = crypto.randomBytes(32).toString('hex');
    writeEncryptedKey(key);
    log.info('[Encryption] New encryption key generated and stored via safeStorage');
    return done(key, 'os');
  }

  if (canUseFileFallback()) {
    const key = crypto.randomBytes(32).toString('hex');
    writeFileKey(key, backend);
    log.warn(`[Encryption] No OS keyring (basic_text): user DB key stored in ${filePath}, protected by file permissions only`);
    return done(key, 'file');
  }

  // No keyring and no allowed fallback (macOS/Windows without secure storage, or a Linux
  // keyring backend that is selected but not working): nothing is written; the banner explains.
  throw new EncryptionKeyUnreadableError(encPath, undefined, 'storage_unavailable', backend ?? undefined);
}

/**
 * Delete the encryption key. WARNING: encrypted databases become unreadable.
 */
export async function deleteEncryptionKey(): Promise<boolean> {
  const paths = [getKeyFilePath(), getFileKeyPath()].filter((p) => existsSync(p));
  if (paths.length === 0) {
    log.info('[Encryption] No encryption key found to delete');
    return false;
  }
  for (const p of paths) unlinkSync(p);
  cachedKey = null;
  keyProtection = null;
  log.warn('[Encryption] Encryption key file deleted');
  return true;
}

export async function hasEncryptionKey(): Promise<boolean> {
  return existsSync(getKeyFilePath()) || existsSync(getFileKeyPath());
}
