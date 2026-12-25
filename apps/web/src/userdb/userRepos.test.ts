// @vitest-environment node
/** U1: readingPlans, prayer and journal repos (CRUD through the handler), and a sync round-trip between two browsers. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@bible/sync-server', async () => await import('../../../../packages/sync-server/src/index'));
vi.mock('@bible/core', async () => {
  const b = await import('@bible/core/browser');
  return { Crypto: b.Crypto, Sync: b.Sync };
});

import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { createUserDbHandler } from './handler';
import { finishOpen } from './openUserDb';
import type { UserDbEvent, UserRepoName } from './protocol';
import type { PrayerJournalDto } from './prayerJournalRepo';
import {
  createBrowser, freshEmail, loadSqlite, signUpVerified, startWorker, startWorld, PASSWORD, type Sqlite3, type World, type Worker,
} from './sync/__testing__/syncWorld';

let sqlite3: Sqlite3;
beforeAll(async () => { sqlite3 = await loadSqlite(); }, 60_000);

const plan = (key: string, name: string) => ({
  key, version: 1, name, source: 'user', days: [{ readings: [{ start: 43003001, end: 43003036 }] }, { readings: [{ start: 43004001, end: 43004054 }] }],
});
const enrollment = (id: string) => ({
  id, planKey: 'user:p1', planVersion: 1, planName: 'My plan', startDate: '2026-12-01', pacing: 'flexible',
  readingDays: [0, 1, 2, 3, 4, 5, 6], status: 'active', createdAt: '2026-12-01T00:00:00.000Z',
});
const completion = { enrollmentId: 'e1', day: 1, reading: 0, at: '2026-12-02T08:00:00.000Z', via: 'manual' as const };

function local() {
  const db = new (sqlite3 as unknown as Awaited<ReturnType<typeof sqlite3InitModule>>).oo1.DB(':memory:');
  const events: UserDbEvent[] = [];
  const handler = createUserDbHandler({ open: async () => finishOpen(db, ':memory:'), emit: (e) => events.push(e) });
  const call = <T>(repo: UserRepoName, method: string, ...args: unknown[]) => handler.handle({ op: 'call', repo, method, args }) as Promise<T>;
  return { call, events };
}

describe('readingPlans repo', () => {
  it('plans, enrollments and completions: CRUD; writes raise changed, reads do not', async () => {
    const { call, events } = local();
    expect(await call('readingPlans', 'listPlans')).toEqual([]);
    await call('readingPlans', 'putPlan', plan('user:p1', 'My plan'));
    await call('readingPlans', 'putPlan', plan('user:p2', 'Other'));
    expect((await call<Array<{ key: string }>>('readingPlans', 'listPlans')).map((p) => p.key).sort()).toEqual(['user:p1', 'user:p2']);
    expect(await call<{ name: string }>('readingPlans', 'getPlan', 'user:p1')).toMatchObject({ name: 'My plan' });
    await call('readingPlans', 'removePlan', 'user:p2');
    expect(await call('readingPlans', 'getPlan', 'user:p2')).toBeNull();

    await call('readingPlans', 'putEnrollment', enrollment('e1'));
    expect(await call<unknown[]>('readingPlans', 'listEnrollments')).toHaveLength(1);
    await call('readingPlans', 'setCompletions', [{ completion, done: true }]);
    expect(await call<unknown[]>('readingPlans', 'listCompletions', 'e1')).toEqual([completion]);
    await call('readingPlans', 'setCompletions', [{ completion, done: false }]);
    expect(await call<unknown[]>('readingPlans', 'listCompletions')).toEqual([]);
    await call('readingPlans', 'setCompletions', [{ completion, done: true }]);
    await call('readingPlans', 'removeEnrollment', 'e1');
    expect(await call<unknown[]>('readingPlans', 'listEnrollments')).toEqual([]);
    expect(await call<unknown[]>('readingPlans', 'listCompletions')).toEqual([]);

    const changed = events.filter((e) => e.event === 'changed');
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((e) => e.event === 'changed' && e.tables.includes('user_data_item'))).toBe(true);
  }, 60_000);
});

describe.each(['prayer', 'journal'] as const)('%s repo', (kind) => {
  it('CRUD over user_note rows of its own type only', async () => {
    const { call, events } = local();
    const other = kind === 'prayer' ? 'journal' : 'prayer';
    expect(await call(kind, 'list')).toEqual([]);
    const a = await call<PrayerJournalDto>(kind, 'save', { title: ' First ', content: '<p>one</p>', tags: ['x'] });
    expect(a).toMatchObject({ title: 'First', content: '<p>one</p>', tags: ['x'] });
    expect(a.id).toBeGreaterThan(0);
    if (kind === 'journal') expect(a.entryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const b = await call<PrayerJournalDto>(kind, 'save', { content: 'two', entryDate: '2026-01-02' });
    expect(b.title).toBeNull();
    const o = await call<PrayerJournalDto>(other, 'save', { content: 'elsewhere' });

    expect((await call<PrayerJournalDto[]>(kind, 'list')).map((x) => x.content).sort()).toEqual(['<p>one</p>', 'two']);
    expect(await call(kind, 'get', o.id)).toBeNull(); // another kind's row is not visible
    expect(await call(kind, 'delete', o.id)).toBe(false);

    const upd = await call<PrayerJournalDto>(kind, 'save', { id: a.id, title: 'Renamed', content: 'changed' });
    expect(upd).toMatchObject({ id: a.id, title: 'Renamed', content: 'changed' });
    expect(await call<PrayerJournalDto>(kind, 'get', a.id)).toMatchObject({ content: 'changed' });
    await expect(call(kind, 'save', { id: o.id, content: 'x' })).rejects.toBeTruthy();

    expect(await call(kind, 'delete', a.id)).toBe(true);
    expect(await call(kind, 'get', a.id)).toBeNull();
    expect(await call<PrayerJournalDto[]>(kind, 'list')).toHaveLength(1);
    expect(await call<PrayerJournalDto[]>(other, 'list')).toHaveLength(1);
    expect(events.some((e) => e.event === 'changed' && e.tables.includes('user_note'))).toBe(true);
  }, 60_000);
});

describe('sync round-trip', () => {
  let world: World | null = null;
  afterEach(async () => { await world?.close(); world = null; });

  it('reading plans, prayers and journal entries made on A appear on B, and edits/deletes come back', async () => {
    world = await startWorld(sqlite3);
    const a: Worker = startWorker(sqlite3, createBrowser(world, 'A'));
    const b: Worker = startWorker(sqlite3, createBrowser(world, 'B'));
    const email = freshEmail();
    await signUpVerified(world, a, email);

    const callOn = (w: Worker) => <T>(repo: UserRepoName, method: string, ...args: unknown[]) =>
      w.request({ op: 'call', repo, method, args }) as Promise<T>;
    const A = callOn(a);
    const B = callOn(b);

    await A('readingPlans', 'putPlan', plan('user:p1', 'My plan'));
    await A('readingPlans', 'putEnrollment', enrollment('e1'));
    await A('readingPlans', 'setCompletions', [{ completion, done: true }]);
    const prayer = await A<PrayerJournalDto>('prayer', 'save', { title: 'Morning', content: 'Lord, thank you' });
    const journal = await A<PrayerJournalDto>('journal', 'save', { title: 'Day 1', content: 'wrote it down', entryDate: '2026-12-01' });
    await a.sync('syncNow');

    await b.configure();
    expect(await b.account('signIn', email, PASSWORD)).toBeNull();
    await b.sync('syncNow');

    expect((await B<Array<{ key: string }>>('readingPlans', 'listPlans')).map((p) => p.key)).toEqual(['user:p1']);
    expect(await B<unknown[]>('readingPlans', 'listEnrollments')).toHaveLength(1);
    expect(await B('readingPlans', 'listCompletions', 'e1')).toEqual([completion]);
    const bPrayers = await B<PrayerJournalDto[]>('prayer', 'list');
    expect(bPrayers.map((p) => p.content)).toEqual(['Lord, thank you']);
    const bJournal = await B<PrayerJournalDto[]>('journal', 'list');
    expect(bJournal).toHaveLength(1);
    expect(bJournal[0]).toMatchObject({ title: 'Day 1', entryDate: '2026-12-01' });

    // edits and deletes travel back
    await B('prayer', 'save', { id: bPrayers[0]!.id, title: 'Morning', content: 'edited on B' });
    await B('journal', 'delete', bJournal[0]!.id);
    await B('readingPlans', 'setCompletions', [{ completion, done: false }]);
    await b.sync('syncNow');
    await a.sync('syncNow');
    expect((await A<PrayerJournalDto>('prayer', 'get', prayer.id))?.content).toBe('edited on B');
    expect(await A('journal', 'get', journal.id)).toBeNull();
    expect(await A('readingPlans', 'listCompletions')).toEqual([]);
  }, 120_000);
});
