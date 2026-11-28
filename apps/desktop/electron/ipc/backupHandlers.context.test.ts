// @vitest-environment node
/** `buildBackupContext`: the context automatic backups share with manual ones, extension port included. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron-log/main', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, dialog: {} }));
vi.mock('../services/sharedUserDb', () => ({ getSharedUserDb: async () => ({ sql: true }), getUserDbPath: () => '/data/user.db' }));
vi.mock('../services/sharedMainDb', () => ({ getSharedModuleMetadataRepo: () => ({ getAll: () => [] }) }));
vi.mock('./fileNotesHandlers', () => ({ getFileNotesService: () => ({ getNotesDir: () => '/notes' }) }));
vi.mock('../services/backup/workerKdf', () => ({ createWorkerKdf: () => ({}) }));
vi.mock('../services/MainI18n', () => ({ t: (k: string) => k }));
vi.mock('./handler-helper', () => ({ ipcHandler: vi.fn(), IpcKnownError: class extends Error {} }));

import { buildBackupContext, registerBackupHandlers } from './backupHandlers';

const port = { dbRoot: '/ext' } as never;

describe('buildBackupContext', () => {
  it('has no extension data before the handlers are registered and without deps', async () => {
    const ctx = await buildBackupContext();
    expect(ctx.extensions).toBeUndefined();
    expect(ctx.notesDir).toBe('/notes');
  });

  it('uses the extension port given explicitly', async () => {
    const ctx = await buildBackupContext({ getExtensionPort: () => port });
    expect(ctx.extensions).toBe(port);
  });

  it('uses the port registered with the handlers, looked up per call', async () => {
    let current: unknown;
    registerBackupHandlers({ getExtensionPort: () => current as never });
    expect((await buildBackupContext()).extensions).toBeUndefined();
    current = port;
    expect((await buildBackupContext()).extensions).toBe(port);
    expect((await buildBackupContext()).snapshot?.userDbPath).toBe('/data/user.db');
  });
});
