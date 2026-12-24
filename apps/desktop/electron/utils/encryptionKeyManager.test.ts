import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const state = vi.hoisted(() => ({
  userData: '',
  available: true,
  backend: 'gnome_libsecret',
  encrypt: (s: string): Buffer => Buffer.from(`enc:${s}`),
  decrypt: (_b: Buffer): string => {
    throw new Error('not set');
  },
}));

vi.mock('electron', () => ({
  app: { getPath: () => state.userData, isPackaged: true },
  safeStorage: {
    isEncryptionAvailable: () => state.available,
    getSelectedStorageBackend: () => state.backend,
    encryptString: (s: string) => state.encrypt(s),
    decryptString: (b: Buffer) => state.decrypt(b),
  },
}));

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe('encryptionKeyManager', () => {
  let keyFile: string;
  let fileKey: string;
  const origPlatform = process.platform;
  const setPlatform = (p: string) => Object.defineProperty(process, 'platform', { value: p });
  const KEY = 'a'.repeat(64);
  const OTHER = 'b'.repeat(64);
  const fileJson = (key: string) => JSON.stringify({ format: 'kth-user-db-key', version: 1, protection: 'file-permissions', key, created: 'x', backend: 'basic_text' });

  beforeEach(() => {
    vi.resetModules();
    state.available = true;
    state.backend = 'gnome_libsecret';
    state.encrypt = (s: string) => Buffer.from(`enc:${s}`);
    state.decrypt = (b: Buffer) => b.toString().replace(/^enc:/, '');
    setPlatform('linux');
    state.userData = mkdtempSync(join(tmpdir(), 'bible-keymgr-'));
    mkdirSync(join(state.userData, 'secrets'), { recursive: true });
    keyFile = join(state.userData, 'secrets', 'encryption-key.enc');
    fileKey = join(state.userData, 'secrets', 'encryption-key.file');
  });

  afterEach(() => {
    setPlatform(origPlatform);
    rmSync(state.userData, { recursive: true, force: true });
  });

  it('K1: never overwrites an existing key file it cannot decrypt', async () => {
    const original = Buffer.from([1, 2, 3, 4, 5]);
    writeFileSync(keyFile, original);
    state.decrypt = () => {
      throw new Error('User denied keychain access');
    };
    const { getOrCreateEncryptionKey, EncryptionKeyUnreadableError } = await import('./encryptionKeyManager');

    await expect(getOrCreateEncryptionKey()).rejects.toBeInstanceOf(EncryptionKeyUnreadableError);

    expect(readFileSync(keyFile).equals(original)).toBe(true);
  });

  it('returns the stored key when the file decrypts', async () => {
    writeFileSync(keyFile, Buffer.from('blob'));
    state.decrypt = () => 'a'.repeat(64);
    const { getOrCreateEncryptionKey } = await import('./encryptionKeyManager');
    await expect(getOrCreateEncryptionKey()).resolves.toBe('a'.repeat(64));
  });

  it('creates and stores a new key only when no key file exists', async () => {
    expect(existsSync(keyFile)).toBe(false);
    const { getOrCreateEncryptionKey } = await import('./encryptionKeyManager');
    const key = await getOrCreateEncryptionKey();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(keyFile)).toBe(true);
  });

  describe('no OS keyring', () => {
    it('A: fresh basic_text creates a 0600 key file and reuses it', async () => {
      state.available = false;
      state.backend = 'basic_text';
      const m1 = await import('./encryptionKeyManager');
      const key = await m1.getOrCreateEncryptionKey();
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(existsSync(keyFile)).toBe(false);
      expect(statSync(fileKey).mode & 0o777).toBe(0o600);
      const json = JSON.parse(readFileSync(fileKey, 'utf8'));
      expect(json).toMatchObject({ format: 'kth-user-db-key', version: 1, protection: 'file-permissions', key, backend: 'basic_text' });
      expect(m1.getKeyStatus()).toMatchObject({ protection: 'file', backend: 'basic_text' });
      vi.resetModules();
      const m2 = await import('./encryptionKeyManager');
      await expect(m2.getOrCreateEncryptionKey()).resolves.toBe(key);
    });

    it('C: .enc exists + keyring unavailable -> keyring_unavailable, nothing written', async () => {
      const blob = Buffer.from('enc:' + KEY);
      writeFileSync(keyFile, blob);
      state.available = false;
      state.backend = 'basic_text';
      const { getOrCreateEncryptionKey } = await import('./encryptionKeyManager');
      await expect(getOrCreateEncryptionKey()).rejects.toMatchObject({ code: 'ENCRYPTION_KEY_UNREADABLE', reason: 'keyring_unavailable', backend: 'basic_text' });
      expect(readFileSync(keyFile).equals(blob)).toBe(true);
      expect(existsSync(fileKey)).toBe(false);
    });

    it('D1: only .file + keyring available -> upgrades to .enc', async () => {
      writeFileSync(fileKey, fileJson(KEY));
      const m = await import('./encryptionKeyManager');
      await expect(m.getOrCreateEncryptionKey()).resolves.toBe(KEY);
      expect(readFileSync(keyFile).toString()).toBe('enc:' + KEY);
      expect(existsSync(fileKey)).toBe(false);
      expect(m.getKeyStatus()).toMatchObject({ protection: 'os', upgradedThisRun: true });
    });

    it('D2: verification mismatch keeps the .file and writes no .enc', async () => {
      writeFileSync(fileKey, fileJson(KEY));
      state.decrypt = () => 'wrong';
      const m = await import('./encryptionKeyManager');
      await expect(m.getOrCreateEncryptionKey()).resolves.toBe(KEY);
      expect(existsSync(keyFile)).toBe(false);
      expect(existsSync(fileKey)).toBe(true);
      expect(m.getKeyStatus()).toMatchObject({ protection: 'file', upgradedThisRun: false });
    });

    it('D3: both files + keyring unavailable -> uses .file, .enc untouched', async () => {
      const blob = Buffer.from('enc:' + KEY);
      writeFileSync(keyFile, blob);
      writeFileSync(fileKey, fileJson(KEY));
      state.available = false;
      state.backend = 'basic_text';
      const { getOrCreateEncryptionKey } = await import('./encryptionKeyManager');
      await expect(getOrCreateEncryptionKey()).resolves.toBe(KEY);
      expect(readFileSync(keyFile).equals(blob)).toBe(true);
    });

    it('D4: both files + keyring available: same key removes .file; different key keeps both', async () => {
      writeFileSync(keyFile, Buffer.from('enc:' + KEY));
      writeFileSync(fileKey, fileJson(KEY));
      let m = await import('./encryptionKeyManager');
      await expect(m.getOrCreateEncryptionKey()).resolves.toBe(KEY);
      expect(existsSync(fileKey)).toBe(false);

      vi.resetModules();
      writeFileSync(fileKey, fileJson(OTHER));
      m = await import('./encryptionKeyManager');
      await expect(m.getOrCreateEncryptionKey()).resolves.toBe(KEY);
      expect(existsSync(fileKey)).toBe(true);
      expect(existsSync(keyFile)).toBe(true);
      expect(m.getKeyStatus().protection).toBe('os');
    });

    it.each(['darwin', 'win32'])('%s without encryption refuses (storage_unavailable) and writes no .file', async (p) => {
      setPlatform(p);
      state.available = false;
      state.backend = 'basic_text';
      const { getOrCreateEncryptionKey } = await import('./encryptionKeyManager');
      await expect(getOrCreateEncryptionKey()).rejects.toMatchObject({ code: 'ENCRYPTION_KEY_UNREADABLE', reason: 'storage_unavailable' });
      expect(existsSync(fileKey)).toBe(false);
    });

    it('linux backend "unknown" without encryption throws', async () => {
      state.available = false;
      state.backend = 'unknown';
      const { getOrCreateEncryptionKey } = await import('./encryptionKeyManager');
      await expect(getOrCreateEncryptionKey()).rejects.toMatchObject({ reason: 'storage_unavailable' });
      expect(existsSync(fileKey)).toBe(false);
    });

    it('basic_text reported as available still uses the file fallback, never a basic_text .enc', async () => {
      state.available = true;
      state.backend = 'basic_text';
      const { getOrCreateEncryptionKey, getKeyStatus } = await import('./encryptionKeyManager');
      await getOrCreateEncryptionKey();
      expect(existsSync(fileKey)).toBe(true);
      expect(existsSync(keyFile)).toBe(false);
      expect(getKeyStatus().protection).toBe('file');
    });

    it('allowCreate=false with no key files -> key_missing, nothing written', async () => {
      const { getOrCreateEncryptionKey } = await import('./encryptionKeyManager');
      await expect(getOrCreateEncryptionKey({ allowCreate: false })).rejects.toMatchObject({ reason: 'key_missing' });
      expect(existsSync(keyFile)).toBe(false);
      expect(existsSync(fileKey)).toBe(false);
    });

    it('invalid .file -> file_invalid and left unchanged', async () => {
      writeFileSync(fileKey, '{"format":"kth-user-db-key","key":"nothex"}');
      const { getOrCreateEncryptionKey } = await import('./encryptionKeyManager');
      await expect(getOrCreateEncryptionKey()).rejects.toMatchObject({ reason: 'file_invalid' });
      expect(readFileSync(fileKey, 'utf8')).toBe('{"format":"kth-user-db-key","key":"nothex"}');
      expect(existsSync(keyFile)).toBe(false);
    });
  });
});
