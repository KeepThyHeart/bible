import { describe, expect, it } from 'vitest';
import { createFakeOpfs } from './__testing__/fakeOpfs';
import { backupFileName, createAutoBackupStore, DAILY_AFTER_MS, parseBackupName } from './autoBackups';

const bytes = (n: number) => new Uint8Array([n]);

function setup(start = 1_700_000_000_000) {
  const opfs = createFakeOpfs();
  let t = start;
  const store = createAutoBackupStore({ root: async () => opfs, now: () => t });
  return { opfs, store, advance: (ms: number) => { t += ms; } };
}

describe('automatic backups in OPFS kth-backups', () => {
  it('names carry only a kind and a time', () => {
    expect(backupFileName('daily', 5)).toBe('kth-daily-0000000000005.zip');
    expect(parseBackupName('kth-event-1700000000000.zip')).toEqual({ kind: 'event', at: 1700000000000 });
    expect(parseBackupName('notes.zip')).toBeNull();
  });

  it('keeps 7 daily and 5 event backups and prunes the oldest', async () => {
    const { store, opfs, advance } = setup();
    for (let i = 0; i < 10; i++) { await store.write('daily', bytes(i)); advance(1000); }
    for (let i = 0; i < 8; i++) { await store.write('event', bytes(i)); advance(1000); }
    const list = await store.list();
    expect(list.filter((e) => e.kind === 'daily')).toHaveLength(7);
    expect(list.filter((e) => e.kind === 'event')).toHaveLength(5);
    expect(opfs.files().size).toBe(12);
    // the newest daily survived, the oldest three did not
    const dailyTimes = list.filter((e) => e.kind === 'daily').map((e) => e.at);
    expect(dailyTimes[0]).toBeGreaterThan(dailyTimes[6]);
    expect(Math.min(...dailyTimes)).toBe(1_700_000_000_000 + 3000);
  });

  it('maybeDaily writes only when the newest daily is over 24 h old', async () => {
    const { store, advance } = setup();
    expect(await store.maybeDaily(async () => bytes(1))).toBe(true);
    advance(DAILY_AFTER_MS - 1);
    expect(await store.maybeDaily(async () => bytes(2))).toBe(false);
    advance(2);
    expect(await store.maybeDaily(async () => bytes(3))).toBe(true);
    expect(await store.list()).toHaveLength(2);
  });

  it('a failed write throws and leaves no partial file', async () => {
    const { store, opfs } = setup();
    opfs.failWrites = true;
    await expect(store.write('event', bytes(1))).rejects.toThrow();
    expect(opfs.files().size).toBe(0);
  });

  it('read returns the bytes of a backup this store wrote, and refuses any other name', async () => {
    const { store } = setup();
    const e = await store.write('event', new Uint8Array([7, 8, 9]));
    expect([...(await store.read(e.name))]).toEqual([7, 8, 9]);
    for (const bad of ['../kth-event-1700000000000.zip', 'notes.zip', 'kth-event-1700000000000.zip/..', 'kth-event-1.zip', '', 'kth-daily-1700000000000.zip']) {
      await expect(store.read(bad), bad).rejects.toThrow();
    }
  });

  it('clear removes the directory, and a missing directory is fine', async () => {
    const { store, opfs } = setup();
    await store.clear();
    await store.write('event', bytes(1));
    expect(opfs.hasDir()).toBe(true);
    await store.clear();
    expect(opfs.hasDir()).toBe(false);
    expect(await store.list()).toEqual([]);
  });
});
