// @vitest-environment node
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sync } from '@bible/core';
import { DesktopSyncService, KEEP_DAILY_BACKUPS, KEEP_EVENT_BACKUPS, toAccountsError, type DesktopSyncDeps } from '../DesktopSyncService';
import { createSyncSettingsStore } from '../syncSettings';

type Priv = {
  engine: unknown; history: unknown; tracker: unknown; bundle: { account: Record<string, unknown>; api: unknown } | null;
  autoBackup(kind: 'daily' | 'event'): Promise<void>;
  client(): { account: Record<string, unknown> };
};
const priv = (s: DesktopSyncService): Priv => s as unknown as Priv;

describe('DesktopSyncService (0235)', () => {
  let dir: string;
  let backups: string;
  let svcs: DesktopSyncService[];
  let clock: number;
  let created: string[];
  let failBackup: boolean;

  function make(over: Partial<DesktopSyncDeps> = {}): DesktopSyncService {
    const svc = new DesktopSyncService({
      getUserDb: async () => { throw new Error('no db'); },
      secretDir: join(dir, 'secrets'),
      safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString(), getSelectedStorageBackend: () => 'gnome_libsecret' },
      fetch: (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch,
      moduleResolver: { toPortable: () => null, toLocal: () => null },
      notesDir: () => join(dir, 'notes'),
      bnStateFile: join(dir, 'sync', 'bn-state.json'),
      settings: createSyncSettingsStore(join(dir, 'sync', 'accounts.json')),
      networkAllowed: () => true,
      scheduler: { every: () => () => undefined, onOnline: () => () => undefined },
      saveTextFile: async () => null,
      deviceName: () => 'Test',
      log: { info() {}, warn() {}, error() {} },
      backupsDir: backups,
      createBackup: async (dest) => {
        if (failBackup) throw new Error('disk full: secret-detail');
        created.push(dest);
        writeFileSync(dest, 'zip');
      },
      now: () => clock,
      dailyBackupCheckMs: 0,
      ...over,
    });
    svcs.push(svc);
    return svc;
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kth-acc235-'));
    backups = join(dir, 'backups', 'auto');
    svcs = []; created = []; failBackup = false;
    clock = Date.parse('2026-11-01T00:00:00Z');
  });
  afterEach(() => { for (const s of svcs) s.close(); rmSync(dir, { recursive: true, force: true }); });

  describe('automatic backups', () => {
    it('keeps 7 daily and 5 event backups, newest first, and never touches foreign files', async () => {
      const svc = make();
      writeFileSync(join(dir, 'x'), '');
      mkdirSync(backups, { recursive: true });
      writeFileSync(join(backups, 'keep-me.txt'), 'x');
      for (let i = 0; i < 10; i++) { clock += 1000; await priv(svc).autoBackup('daily'); }
      for (let i = 0; i < 8; i++) { clock += 1000; await priv(svc).autoBackup('event'); }
      const names = readdirSync(backups);
      expect(names.filter((n) => n.includes('-daily-'))).toHaveLength(KEEP_DAILY_BACKUPS);
      expect(names.filter((n) => n.includes('-event-'))).toHaveLength(KEEP_EVENT_BACKUPS);
      expect(names).toContain('keep-me.txt');
      // The oldest daily ones are the ones gone.
      const dailies = names.filter((n) => n.includes('-daily-')).sort();
      expect(dailies[0]).toBe(created.filter((c) => c.includes('-daily-')).sort().slice(-KEEP_DAILY_BACKUPS)[0]!.split('/').pop());
    });

    it('a failed backup leaves nothing behind, throws a fixed message and sets the warning', async () => {
      const svc = make();
      priv(svc).engine = { stop() {} }; // signed in
      failBackup = true;
      await expect(priv(svc).autoBackup('event')).rejects.toThrow(/^backup failed$/);
      await svc.runDailyBackupIfDue();
      expect(svc.status.getSnapshot().warning).toEqual({ code: 'backup_failed', message: 'backup failed' });
      expect(existsSync(backups) ? readdirSync(backups) : []).toEqual([]);
      failBackup = false;
      await svc.runDailyBackupIfDue();
      expect(svc.status.getSnapshot().warning).toBeUndefined();
      expect(readdirSync(backups)).toHaveLength(1);
    });

    it('the daily backup runs only when the newest one is over 24 hours old', async () => {
      const svc = make();
      priv(svc).engine = { stop() {} };
      await svc.runDailyBackupIfDue();
      expect(created).toHaveLength(1);
      await svc.runDailyBackupIfDue(); // file mtime is real "now"; the injected clock is far in the past of it
      expect(created).toHaveLength(1);
      clock = Date.now() + 25 * 3600_000;
      await svc.runDailyBackupIfDue();
      expect(created).toHaveLength(2);
    });

    it('opens the backups folder through the host and creates it first', async () => {
      const openPath = vi.fn(async () => '');
      const svc = make({ openPath });
      await svc.openBackupsFolder();
      expect(openPath).toHaveBeenCalledWith(backups);
      expect(existsSync(backups)).toBe(true);
      const failing = make({ openPath: async () => 'nope' });
      await expect(failing.openBackupsFolder()).rejects.toMatchObject({ failure: 'not_found' });
    });
  });

  describe('Sync my writing', () => {
    it('turning off needs the password and passes only the derived auth key to the engine', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      const account = priv(svc).client().account;
      account.currentAuthKeyFor = vi.fn(async () => 'AUTHKEY');
      const purgeRecords = vi.fn(async (..._a: unknown[]) => ({ purged: 0, purgeGen: 0 }));
      (priv(svc).bundle!.api as Record<string, unknown>).purgeRecords = purgeRecords;
      const set = vi.fn(async (..._a: unknown[]) => ({}));
      let on = true;
      priv(svc).engine = { stop() {}, getSyncWriting: () => on, setSyncWriting: async (v: boolean, o?: unknown) => { on = v; return set(v, o); } };
      await expect(svc.setSyncWriting({ enabled: false })).rejects.toMatchObject({ failure: 'password_required' });
      expect(await svc.setSyncWriting({ enabled: false, password: 'pw' })).toEqual({ enabled: false });
      expect(account.currentAuthKeyFor).toHaveBeenCalledWith('pw');
      expect(purgeRecords).toHaveBeenCalledWith({ ids: [], currentAuthKey: 'AUTHKEY' });   // checked before the engine records "off"
      expect(set).toHaveBeenCalledWith(false, { currentAuthKey: 'AUTHKEY' });
      expect(await svc.setSyncWriting({ enabled: true })).toEqual({ enabled: true });
      expect(set).toHaveBeenLastCalledWith(true, undefined);
      expect(await svc.getSyncWriting()).toEqual({ enabled: true });
    });

    it('a wrong password is refused before the engine records "off" (review 1 #2)', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      const account = priv(svc).client().account;
      account.currentAuthKeyFor = vi.fn(async () => 'WRONGKEY');
      (priv(svc).bundle!.api as Record<string, unknown>).purgeRecords = vi.fn(async () => { throw new Sync.SyncHttpError(403, { error: 'forbidden' }); });
      const set = vi.fn(async () => ({}));
      priv(svc).engine = { stop() {}, getSyncWriting: () => true, setSyncWriting: set };
      await expect(svc.setSyncWriting({ enabled: false, password: 'nope' })).rejects.toMatchObject({ code: 'invalid_credentials' });
      expect(set).not.toHaveBeenCalled();
    });

    it('an expired session (401) is not_signed_in, not a wrong password (review 2 #8)', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      priv(svc).client().account.currentAuthKeyFor = vi.fn(async () => 'KEY');
      (priv(svc).bundle!.api as Record<string, unknown>).purgeRecords = vi.fn(async () => { throw new Sync.SyncHttpError(401, { error: 'unauthorized' }); });
      const set = vi.fn(async () => ({}));
      priv(svc).engine = { stop() {}, getSyncWriting: () => true, setSyncWriting: set };
      await expect(svc.setSyncWriting({ enabled: false, password: 'pw' })).rejects.toMatchObject({ code: 'not_signed_in' });
      expect(set).not.toHaveBeenCalled();
    });

    it('without an engine (signed out) it refuses', async () => {
      const svc = make();
      await expect(svc.setSyncWriting({ enabled: true })).rejects.toMatchObject({ failure: 'unauthorized' });
      expect(await svc.getSyncWriting()).toEqual({ enabled: false });
    });
  });

  describe('brake and identity pass-through', () => {
    it('forwards the brake actions to the engine', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      const e = { stop() {}, confirmDeletes: vi.fn(async () => ({})), keepMine: vi.fn(async () => ({})), keepDeleted: vi.fn(async () => ({ restored: 0, notRestored: [] })), notifyLocalChange: vi.fn() };
      priv(svc).engine = e;
      await svc.confirmDeletes({ direction: 'receive' });
      await svc.confirmDeletes({ direction: 'send' });
      await svc.keepMine();
      await svc.keepDeleted();
      expect(e.confirmDeletes.mock.calls).toEqual([['receive'], ['send']]);
      expect(e.keepMine).toHaveBeenCalledTimes(1);
      expect(e.keepDeleted).toHaveBeenCalledTimes(1);
    });

    it('forwards identity, mode and reset calls to the AccountClient', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      const a = priv(svc).client().account;
      for (const m of ['addOrChangeEmail', 'removeEmail', 'setUsername', 'deleteHistory']) a[m] = vi.fn(async () => undefined);
      a.profile = vi.fn(async () => ({ email: 'a@b.co', username: 'neo', pendingRev: 3 }));
      a.mode = vi.fn(async () => ({ mode: 'private', escrowStale: false }));
      a.setMode = vi.fn(async () => ({ recoveryCode: 'RC' }));
      a.resetMode = vi.fn(async () => 'recoverable');
      a.restoreWithEmailLink = vi.fn(async () => ({ recoveryCode: 'RC2' }));
      a.startOver = vi.fn(async () => ({ recoveryCode: 'RC3' }));
      await svc.addOrChangeEmail({ email: 'x@y.co', password: 'pw' });
      await svc.removeEmail({ password: 'pw' });
      await svc.setUsername({ username: 'neo', password: 'pw' });
      await svc.deleteHistory({ password: 'pw' });
      expect(a.addOrChangeEmail).toHaveBeenCalledWith('x@y.co', 'pw');
      expect(a.setUsername).toHaveBeenCalledWith('neo', 'pw');
      // The profile reaches the renderer without its internal revision counter.
      expect(await svc.profile()).toEqual({ email: 'a@b.co', username: 'neo' });
      expect(await svc.mode()).toEqual({ mode: 'private', escrowStale: false });
      expect(await svc.setMode({ mode: 'private', password: 'pw', clearHistory: true })).toEqual({ recoveryCode: 'RC' });
      expect(a.setMode).toHaveBeenCalledWith('private', 'pw', { purgeHistory: true });
      expect(await svc.resetMode({ token: ' tok ' })).toEqual({ mode: 'recoverable' });
      expect(a.resetMode).toHaveBeenCalledWith('tok');
      expect(await svc.restoreWithEmailLink({ token: 't', newPassword: 'n', signIn: true })).toEqual({ recoveryCode: 'RC2' });
      expect(a.restoreWithEmailLink).toHaveBeenCalledWith('t', 'n', { signIn: true });
      expect(await svc.startOver({ token: 't', password: 'n', email: ' e@f.gh ' })).toEqual({ recoveryCode: 'RC3' });
      expect(a.startOver).toHaveBeenCalledWith('t', 'n', 'e@f.gh');
    });
  });

  describe('review 1 #4, #7, #8', () => {
    it('beforeKeyChange stops the engine and waits for a running sync to end', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      const stop = vi.fn();
      priv(svc).engine = { stop };
      const status = (svc as unknown as { status: { set(p: object): void } }).status;
      status.set({ state: 'syncing' });
      const deps = (priv(svc).client().account as unknown as { d: { beforeKeyChange?: () => Promise<void> } }).d;
      expect(deps.beforeKeyChange).toBeTypeOf('function');
      let done = false;
      const p = deps.beforeKeyChange!().then(() => { done = true; });
      await new Promise((r) => setTimeout(r, 10));
      expect(stop).toHaveBeenCalled();
      expect(done).toBe(false);
      status.set({ state: 'idle' });
      await p;
      expect(done).toBe(true);
    });

    it('the recovery-notice dismissal is kept in the settings file and survives a new store', async () => {
      const file = join(dir, 'sync', 'accounts.json');
      const svc = make();
      expect((await svc.info()).settings.recoveryDismissedAt).toBeNull();
      await svc.dismissRecoveryNotice({ at: '2026-01-01T00:00:00Z' });
      expect((await svc.info()).settings.recoveryDismissedAt).toBe('2026-01-01T00:00:00Z');
      expect(createSyncSettingsStore(file).get().recoveryDismissedAt).toBe('2026-01-01T00:00:00Z');
      await expect(svc.dismissRecoveryNotice({ at: '' })).rejects.toMatchObject({ failure: 'bad_request' });
    });

    it('resendEmailVerification forwards to the AccountClient; mode carries escrowStored', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      const a = priv(svc).client().account;
      a.resendEmailVerification = vi.fn(async () => undefined);
      a.mode = vi.fn(async () => ({ mode: 'private', escrowStale: false, escrowStored: true }));
      await svc.resendEmailVerification();
      expect(a.resendEmailVerification).toHaveBeenCalledTimes(1);
      expect(await svc.mode()).toEqual({ mode: 'private', escrowStale: false, escrowStored: true });
    });
  });

  describe('history', () => {
    it('strips record plaintext from the lists and maps ids and counts for the renderer', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      const pt = { t: 'user_note', d: { content: 'SECRET BODY' } };
      const h = {
        deleted: vi.fn(async () => ({ items: [{ id: 'r1', type: 'user_note', deletedAt: 5, summary: 'Hello', device: 'D', pt, batch: 'b' }], more: true, before: 4, unreadable: 1 })),
        versions: vi.fn(async () => [{ id: '7', seq: 7, at: 9, device: undefined, deleted: false, text: 'v', current: true, pt }]),
        activity: vi.fn(async () => ({ batches: [{ id: 'b1', at: 1, device: 'D', system: false, undoDeletes: 2, items: [{ id: 'r1', type: 'user_note', typeLabel: 'user_note', summary: 'S', op: 'add', unverified: false }] }], more: false, unreadable: 0 })),
        restore: vi.fn(async () => ({ restored: ['r1'], deleted: [], skipped: [{ id: 'r2', reason: 'changed-later' }] })),
        restoreVersion: vi.fn(async () => ({ restored: ['r1'], deleted: [], skipped: [] })),
        undo: vi.fn(async () => ({ restored: [], deleted: ['r1'], skipped: [], needsConfirm: 12 })),
      };
      priv(svc).history = h;
      const trash = await svc.historyDeleted({});
      expect(JSON.stringify(trash)).not.toContain('SECRET BODY');
      expect(trash).toMatchObject({ more: true, before: 4, unreadable: 1, items: [{ id: 'r1', summary: 'Hello', deletedAt: 5 }] });
      const v = await svc.historyVersions({ id: 'r1' });
      expect(JSON.stringify(v)).not.toContain('SECRET BODY');
      expect(v.versions[0]).toEqual({ id: '7', at: 9, deleted: false, text: 'v', current: true });
      expect((await svc.historyActivity({})).batches[0]).toMatchObject({ id: 'b1', undoDeletes: 2 });
      expect(await svc.historyRestore({ ids: ['r1', 'r2'], confirm: true })).toEqual({ restored: 1, deleted: 0, skipped: [{ id: 'r2', reason: 'changed-later' }] });
      expect(h.restore).toHaveBeenCalledWith(['r1', 'r2'], { withLinks: true, confirm: true });
      await svc.historyRestoreVersion({ id: 'r1', versionId: '7' });
      expect(h.restoreVersion).toHaveBeenCalledWith('r1', '7');
      expect(await svc.historyUndo({ batchId: 'b1', confirm: true })).toMatchObject({ deleted: 1, needsConfirm: 12 });
      expect(h.undo).toHaveBeenCalledWith('b1', { confirm: true, force: false });
    });

    it('resolves a note id to its record id through the tracker, or reports not found', async () => {
      const svc = make();
      await svc.setServerUrl('http://127.0.0.1:9');
      priv(svc).history = { versions: vi.fn(async () => []) };
      priv(svc).tracker = { lookupByLocal: (kind: string, key: string) => (kind === 'bn.file' && key === 'a.bn' ? { recordId: 'REC' } : undefined) };
      expect((await svc.historyVersions({ noteId: 'a.bn' })).id).toBe('REC');
      await expect(svc.historyVersions({ noteId: 'missing.bn' })).rejects.toMatchObject({ failure: 'not_found' });
    });

    it('without a signed-in account every history call refuses', async () => {
      const svc = make();
      await expect(svc.historyActivity({})).rejects.toMatchObject({ failure: 'unauthorized' });
    });
  });

  describe('failure tokens', () => {
    it('maps the new account and history errors', () => {
      const cases: Array<[unknown, string]> = [
        [new Sync.AccountError('conflict_username'), 'conflict_username'],
        [new Sync.AccountError('invalid_username'), 'invalid_username'],
        [new Sync.AccountError('invalid_email'), 'invalid_email'],
        [new Sync.AccountError('identifier_required'), 'identifier_required'],
        [new Sync.AccountError('escrow_unavailable'), 'escrow_unavailable'],
        [new Sync.AccountError('unsupported_auth'), 'unsupported_auth'],
        [new Sync.HistoryError('not_idle'), 'not_idle'],
        [new Sync.HistoryError('system_batch'), 'system_batch'],
        [new Sync.HistoryError('unknown_batch'), 'unknown_batch'],
        [new Sync.HistoryError('failed'), 'history_failed'],
        [new Sync.SyncHttpError(409, { error: 'conflict_username' } as never), 'conflict_username'],
      ];
      for (const [err, token] of cases) expect(toAccountsError(err).message).toBe(token);
    });
  });
});
