import { describe, expect, it } from 'vitest';
import type { ExploreRecordPort } from '../store';
import { badge as oldBadge, memoryPort, stepBadge } from './helpers';
import { harness, makeClock, playOut, playSection } from './controllerHarness';
import { exploreBadge } from './controllerHarness';
import { ExploreController } from '../controller';
import { ExploreProgressStore } from '../store';
import { fakeText } from './helpers';

const B = 'kth.test';

describe('testing switch', () => {
  it('needs a right key, is kept in the storage, skips the daily limit, tags every row and deletes them', async () => {
    let stored = false;
    const storage = { get: () => stored, set: (on: boolean) => { stored = on; } };
    const h = await harness({ extra: { testingStorage: storage } });
    const { ctl } = h;
    expect(ctl.testing).toBe(false);
    expect(await ctl.enableTesting('wrong')).toBe(false);
    expect(stored).toBe(false);
    await playSection(ctl, B, 'a');
    await playSection(ctl, B, 'b');
    const before = h.port.rows.size;
    expect(await ctl.enableTesting('open-sesame')).toBe(true);
    expect(stored).toBe(true);
    // The third section's check is not held now.
    for (const k of ['one', 'two']) { const r = await ctl.openStep(B, 'c', k); await playOut(r); await r.finish(); }
    const check = await ctl.openStep(B, 'c', 'check');
    await playOut(check);
    await check.finish();
    const test = [...h.port.rows.values()].filter((r) => (r.value as { test?: boolean }).test === true);
    expect(test.length).toBeGreaterThan(0);
    expect(test.some((r) => r.collection === 'test~steps')).toBe(true);
    expect(test.some((r) => r.collection === 'test~best')).toBe(true);
    expect([...h.port.rows.values()].filter((r) => r.collection === 'steps' && (r.value as { test?: boolean }).test !== true)).toHaveLength(6);
    // A fresh controller on the same storage starts with the switch on.
    expect((await harness({ port: h.port, clock: h.clock, extra: { testingStorage: storage } })).ctl.testing).toBe(true);
    expect(await ctl.deleteTestProgress()).toBe(test.length);
    expect(h.port.rows.size).toBe(before);
    expect(ctl.progress.steps.has(`${B}/c/one`)).toBe(false);
    ctl.disableTesting();
    expect(stored).toBe(false);
  });
});

describe('waiting values', () => {
  it('say what is open now and give the day, never a countdown', async () => {
    const def = stepBadge();
    def.sections = def.sections.slice(0, 2);
    const h = await harness({ def });
    await playSection(h.ctl, B, 'a');
    await playSection(h.ctl, B, 'b');
    const w = h.ctl.badgeModel(B)!.waiting!;
    expect(w).toMatchObject({ kind: 'reviewNotDue', n: 1 });
    expect((w as { opens: { atMs: number } }).opens.atMs).toBeGreaterThan(h.clock.t);
    expect(h.ctl.homeModel().continue).toBeNull();
    expect(h.ctl.homeModel().waiting).toMatchObject({ badge: B, waiting: { kind: 'reviewNotDue' } });
    h.clock.plusDays(1);
    for (const s of ['a', 'b']) { const r = await h.ctl.openSectionReview(B, s); await playOut(r); await r.finish(); }
    const st = await h.ctl.openStage(B, 1, 1);
    for (let q = st.current(); q; q = st.current()) { st.answer({ firstTry: st.currentSection() !== 'b' }); st.next(); }
    expect((await st.finish()).passed).toBe(false);
    expect(h.ctl.badgeModel(B)!.waiting).toMatchObject({ kind: 'stageNotPassed', stage: 1, weak: ['b'] });
    expect(h.ctl.homeModel().waiting).toMatchObject({ badge: B, waiting: { kind: 'stageNotPassed' } });
  });
});

describe('clear and start again', () => {
  async function played() {
    const h = await harness();
    await playSection(h.ctl, B, 'a');
    await h.port.put([{ collection: 'awards', key: `${B}/1`, value: { at: '2026-03-02T09:00:00Z', version: 2, sections: ['a'], score: 9, questions: 10, pass: 8 } }]);
    await h.ctl.refresh();
    return h;
  }
  it('without awards: the progress is gone on every device, the award stays, the badge is on Working on', async () => {
    const h = await played();
    const other = await h.another();
    expect(other.progress.steps.size).toBe(3);
    h.clock.plusMinutes(5);
    expect(h.ctl.badgeModel(B)!.clear).toMatchObject({ anything: true, hasAwards: true, finishedSteps: 3 });
    await h.ctl.clearBadge(B, { awards: false });
    expect(h.ctl.progress.steps.size).toBe(0);
    expect(h.ctl.progress.awards.has(`${B}/1`)).toBe(true);
    expect(h.ctl.progress.keptAwards?.has(`${B}/1`)).toBe(true);
    expect(h.ctl.homeModel().tiles.map((t) => [t.badge, t.state, t.goingAgain])).toEqual([[B, 'earned', true]]);
    expect(h.ctl.badgeModel(B)!.goingAgain).toBe(true);
    await other.load('en');
    expect(other.progress.steps.size).toBe(0);
    expect(other.progress.sections.size).toBe(0);
    // New work in the new round is kept.
    h.clock.plusMinutes(5);
    const r = await h.ctl.openStep(B, 'a', 'one'); await playOut(r); await r.finish();
    expect(h.ctl.progress.steps.has(`${B}/a/one`)).toBe(true);
    expect((await h.another()).progress.steps.size).toBe(1);
  });
  it('with awards: the award goes too; clearing twice is fine', async () => {
    const h = await played();
    h.clock.plusMinutes(5);
    await h.ctl.clearBadge(B, { awards: true });
    expect(h.ctl.progress.awards.size).toBe(0);
    expect(h.ctl.badgeModel(B)!.clear.anything).toBe(false);
    h.clock.plusMinutes(5);
    await h.ctl.clearBadge(B, { awards: false });
    expect((await h.another()).progress.steps.size).toBe(0);
  });
  it('a failed save changes nothing and throws', async () => {
    const h = await played();
    const failing: ExploreRecordPort = { ...h.port, list: h.port.list, put: async () => { throw new Error('offline'); }, remove: h.port.remove };
    const ctl = new ExploreController({
      loadBadges: async () => [exploreBadge(h.ctl.badges[0]!.def)], store: new ExploreProgressStore(failing, () => h.clock.iso()), text: fakeText(),
      bookName: String, readerBible: () => 'KJV', now: () => h.clock.iso(), tz: () => 0,
    });
    await ctl.load('en');
    const before = ctl.progress.steps.size;
    await expect(ctl.clearBadge(B, { awards: true })).rejects.toThrow('offline');
    expect(ctl.progress.steps.size).toBe(before);
    expect(h.port.rows.size).toBeGreaterThan(5);
    expect(h.port.rows.has(`awards\n${B}/1`)).toBe(true);
  });
});

describe('progress written by the older activity flow', () => {
  const shortRows = (port: ReturnType<typeof memoryPort>) => port.put([
    { collection: 'sections', key: `${B}/a`, value: { at: '2026-02-20T10:00:00Z', version: 1 } },
    { collection: 'activities', key: `${B}/a/order`, value: { at: '2026-02-20T10:00:00Z', version: 1 } },
    { collection: 'awards', key: `${B}/1`, value: { at: '2026-02-21T10:00:00Z', version: 1, sections: ['a'], score: 9, questions: 10, pass: 8 } },
  ]);
  const card = (h: Awaited<ReturnType<typeof harness>>, key: string) => {
    const model = h.ctl.badgeModel(B)!;
    return model.loose.concat(...model.groups.map((g) => g.sections)).find((s) => s.key === key)!;
  };

  it('a section row without a single step row is not a completion: not done, but the row is still stored; the award stays', async () => {
    const port = memoryPort();
    await shortRows(port);
    const h = await harness({ port, clock: makeClock() });
    expect(card(h, 'a')).toMatchObject({ state: 'notStarted', stepsDone: 0, review: { kind: 'none' } });
    expect(h.ctl.progress.sections.has(`${B}/a`)).toBe(false);
    expect(port.rows.has(`sections\n${B}/a`)).toBe(true); // ignored, never deleted
    expect(port.rows.has(`activities\n${B}/a/order`)).toBe(true);
    expect(h.ctl.progress.awards.has(`${B}/1`)).toBe(true);
    expect(h.ctl.dueReviews()).toEqual([]);
  });

  it('a row synced in later is ignored too; a section row with step rows stays', async () => {
    const port = memoryPort();
    const h = await harness({ port, clock: makeClock() });
    await shortRows(port);
    await h.ctl.refresh();
    expect(card(h, 'a').state).toBe('notStarted');
    await port.put([
      { collection: 'sections', key: `${B}/b`, value: { at: '2026-02-20T10:00:00Z', version: 1 } },
      { collection: 'steps', key: `${B}/b/one`, value: { at: '2026-02-20T10:00:00Z', version: 1, how: 'played' } },
    ]);
    await h.ctl.load();
    expect(card(h, 'b').state).not.toBe('notStarted');
    expect(h.ctl.progress.sections.has(`${B}/b`)).toBe(true);
    expect(port.rows.has(`sections\n${B}/b`)).toBe(true);
  });

  it('with the testing switch on, a testing row of a played section stays, and an old-style row is only ignored', async () => {
    const port = memoryPort();
    await port.put([
      { collection: 'test~sections', key: `${B}/a`, value: { at: '2026-02-20T10:00:00Z', version: 1, test: true } },
      { collection: 'test~steps', key: `${B}/a/one`, value: { at: '2026-02-20T10:00:00Z', version: 1, how: 'played', test: true } },
      { collection: 'sections', key: `${B}/b`, value: { at: '2026-02-20T10:00:00Z', version: 1 } },
    ]);
    await harness({ port, clock: makeClock(), extra: { testingStorage: { get: () => true, set: () => undefined } } });
    expect(port.rows.has(`test~sections\n${B}/a`)).toBe(true);
    expect(port.rows.has(`sections\n${B}/b`)).toBe(true); // stored, though not shown as done
  });
});

describe('a module without steps (older content)', () => {
  it('plays its activities as before; the models list it and the section model gives the old flow', async () => {
    const port = memoryPort();
    const clock = makeClock();
    const ctl = new ExploreController({
      loadBadges: async () => [exploreBadge(oldBadge())], store: new ExploreProgressStore(port, () => clock.iso()), text: fakeText(),
      bookName: String, readerBible: () => 'KJV', now: () => clock.iso(), tz: () => 0,
    });
    await ctl.load('en');
    expect(ctl.homeModel().tiles).toHaveLength(1);
    const m = ctl.badgeModel('kth.test')!;
    expect(m.stepped).toBe(false);
    expect(m.groups.flatMap((g) => g.sections)).toHaveLength(10);
    expect(m.stages).toEqual([]);
    const s = await ctl.sectionModel('kth.test', 's2');
    expect(s!.legacy!.activities).toHaveLength(2);
    expect(s!.stages).toEqual([]);
    expect((await ctl.finishActivity('kth.test', 's2', 'order')).sectionDone).toBe(false);
    expect((await ctl.finishActivity('kth.test', 's2', 'blanks')).sectionDone).toBe(true);
    expect(ctl.badgeModel('kth.test')!.groups[0]!.sections.find((x) => x.key === 's2')!.state).toBe('done');
    await expect(ctl.openStep('kth.test', 's3', 'one')).rejects.toThrow();
    expect(ctl.dueReviews()).toEqual([]);
  });
});
