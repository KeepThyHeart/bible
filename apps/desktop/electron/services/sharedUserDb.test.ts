import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ err: null as unknown, dir: require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'bible-sud-')) as string }));

vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../providers/EncryptedSqliteProvider', () => ({ EncryptedSqliteProvider: class {} }));
vi.mock('@bible/core', () => ({ Backup: {} }));
vi.mock('./backup/nodeAdapters', () => ({ createPreRestoreSnapshot: vi.fn() }));
vi.mock('../utils/encryptionKeyManager', async () => {
  class EncryptionKeyUnreadableError extends Error {
    code = 'ENCRYPTION_KEY_UNREADABLE';
    constructor(public keyFilePath: string, _c?: unknown, public reason = 'decrypt_failed', public backend?: string) { super('locked'); }
  }
  return {
    EncryptionKeyUnreadableError,
    getKeyStatus: () => ({ protection: null, backend: null, upgradedThisRun: false }),
    getOrCreateEncryptionKey: vi.fn(async () => { throw h.err; }),
  };
});

describe('sharedUserDb locked status', () => {
  beforeEach(() => vi.resetModules());

  it('is pending, then locked with the reason after the key is unreadable', async () => {
    const km = await import('../utils/encryptionKeyManager');
    h.err = new km.EncryptionKeyUnreadableError('/p', undefined, 'keyring_unavailable', 'basic_text');
    const m = await import('./sharedUserDb');
    expect(m.getUserDbStatus()).toEqual({ state: 'pending' });
    await expect(m.getSharedUserDb()).rejects.toBe(h.err);
    await expect(m.getSharedUserDb()).rejects.toBe(h.err);
    expect(m.getUserDbStatus()).toEqual({ state: 'locked', reason: 'keyring_unavailable', backend: 'basic_text' });
  });
});
