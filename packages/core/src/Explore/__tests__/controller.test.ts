import { describe, expect, it } from 'vitest';
import { versesInChapter, vid } from '../../ReadingPlans/versification';
import type { ExploreBadge } from '../content';
import { ExploreController } from '../controller';
import type { ExploreTextPort } from '../generators';
import { ExploreProgressStore } from '../store';
import { badge, memoryPort, section, seq, T } from './helpers';
import { mulberry32 } from '../../Exercises/rng';

const text: ExploreTextPort = {
  async getChapter(_t, book, chapter) {
    return Array.from({ length: versesInChapter(book, chapter) }, (_, i) => ({
      id: vid(book, chapter, i + 1), book, chapter, verse: i + 1,
      text: `In ${chapter} ${i + 1} the people walked toward mountain${i + 1} and spoke about river${chapter} gently`,
    }));
  },
};

function def(): ExploreBadge {
  const sections = Array.from({ length: 10 }, (_, i) => section(`s${i + 1}`, {
    sortOrder: i + 1, group: i < 5 ? 'g1' : 'g2', required: i === 0,
    ranges: [{ start: vid(1, i + 1, 1), end: vid(1, i + 1, 999) }],
    keyVerses: [{ start: vid(1, i + 1, 3), end: vid(1, i + 1, 3) }],
    points: [1, 2, 3, 4].map((n) => ({ key: `p${n}`, range: { start: vid(1, i + 1, n), end: vid(1, i + 1, n) } })),
    activities: [{ key: 'order', kind: 'order' }, { key: 'blanks', kind: 'blanks' }, { key: 'odd', kind: 'odd' }],
  }));
  return { def: badge({ sections, questions: 6, pass: 5 }), books: [1], sortOrder: 0, artKey: 'x', emblems: [], requires: [], moduleUuid: 'u', strings: { badge: {}, groups: {}, sections: {}, points: {}, levels: {}, steps: {}, people: {} } };
}

async function make() {
  const port = memoryPort();
  let n = 0;
  const ctl = new ExploreController({
    loadBadges: async () => [def()], store: new ExploreProgressStore(port), text, bookName: (b) => `B${b}`,
    readerBible: () => 'KJV', rng: () => mulberry32(5), now: () => T(++n),
  });
  await ctl.load('en');
  return { ctl, port };
}

describe('ExploreController', () => {
  it('loads, follows the reader Bible until a choice is stored', async () => {
    const { ctl, port } = await make();
    expect(ctl.state).toBe('ready');
    expect(ctl.translation()).toBe('KJV');
    await ctl.setBible('ASV');
    expect(ctl.translation()).toBe('ASV');
    await ctl.setBible(undefined);
    expect(ctl.translation()).toBe('KJV');
    expect(port.rows.get('settings\ncurrent')!.value).toEqual({});
  });
  it('reports a load error', async () => {
    const ctl = new ExploreController({ loadBadges: async () => { throw new Error('boom'); }, store: new ExploreProgressStore(memoryPort()), text, bookName: String, readerBible: () => 'KJV' });
    await ctl.load();
    expect([ctl.state, ctl.error]).toEqual(['error', 'boom']);
  });
  it('work on, stop, finishing an activity puts it on, each written at once', async () => {
    const { ctl, port } = await make();
    expect(ctl.home().lists.available).toHaveLength(1);
    await ctl.workOn('kth.test');
    expect(ctl.home().lists.workingOn).toHaveLength(1);
    await ctl.stop('kth.test');
    expect(ctl.home().lists.workingOn).toHaveLength(0);
    expect(port.rows.get('badges\nkth.test')!.value).toMatchObject({ on: false });
    await ctl.finishActivity('kth.test', 's1', 'order');
    expect(ctl.home().lists.workingOn).toHaveLength(1);
    expect(port.rows.has('activities\nkth.test/s1/order')).toBe(true);
  });
  it('the last activity finishes the section; the flow resumes at the first open one', async () => {
    const { ctl, port } = await make();
    await ctl.finishActivity('kth.test', 's2', 'order');
    expect(ctl.sectionFlow('kth.test', 's2')).toMatchObject({ firstOpen: 1, finished: ['order'] });
    await ctl.finishActivity('kth.test', 's2', 'blanks');
    expect((await ctl.finishActivity('kth.test', 's2', 'odd')).sectionDone).toBe(true);
    expect(port.rows.has('sections\nkth.test/s2')).toBe(true);
    expect(ctl.sectionFlow('kth.test', 's2')!.firstOpen).toBe(3);
  });
  it('a warm-up needs another finished elective and stores nothing', async () => {
    const { ctl, port } = await make();
    expect(await ctl.warmUp('kth.test', 's3')).toBeNull();
    for (const a of ['order', 'blanks', 'odd']) await ctl.finishActivity('kth.test', 's2', a);
    const before = port.rows.size;
    const w = await ctl.warmUp('kth.test', 's3');
    expect(w?.section.key).toBe('s2');
    expect(port.rows.size).toBe(before);
  });
  it('final review: fail stores nothing, pass stores the award and takes the badge off Working on', async () => {
    const { ctl, port } = await make();
    for (const s of ['s1', 's2', 's3', 's6', 's7']) for (const a of ['order', 'blanks', 'odd']) await ctl.finishActivity('kth.test', s, a);
    expect(ctl.reviewReady('kth.test')).toBe(1);
    expect(ctl.home().lists.workingOn).toHaveLength(1);
    const bad = ctl.startReview('kth.test', 1)!;
    expect(bad.total).toBe(6);
    for (let i = 0; i < bad.total; i++) { expect((await bad.question(i)).ok).toBe(true); bad.answer(i, false); }
    expect(bad.finished).toBe(true);
    const failed = await bad.finish();
    expect(failed.award).toBeNull();
    expect(failed.result.missedSections.length).toBeGreaterThan(0);
    expect(port.rows.has('awards\nkth.test/1')).toBe(false);
    const good = ctl.startReview('kth.test', 1)!;
    for (let i = 0; i < good.total; i++) { await good.question(i); good.answer(i, true); }
    const passed = await good.finish();
    expect(passed.award).toMatchObject({ score: 6, questions: 6, pass: 5 });
    expect(port.rows.has('awards\nkth.test/1')).toBe(true);
    expect(ctl.home().lists.workingOn).toHaveLength(0);
    expect(ctl.home().lists.earned).toHaveLength(1);
    expect(ctl.reviewReady('kth.test')).toBeNull(); // level 2 needs more sections
  });
  it('only the first answer to a question counts', async () => {
    const { ctl } = await make();
    for (const s of ['s1', 's2', 's3', 's6', 's7']) for (const a of ['order', 'blanks', 'odd']) await ctl.finishActivity('kth.test', s, a);
    const r = ctl.startReview('kth.test', 1)!;
    r.answer(0, false); r.answer(0, true);
    expect(r.firstTry[0]).toBe(false);
  });
  it('refuses a review for a level that is not the next ready one', async () => {
    const { ctl } = await make();
    for (const s of ['s1', 's2', 's3']) for (const a of ['order', 'blanks', 'odd']) await ctl.finishActivity('kth.test', s, a);
    expect(ctl.startReview('kth.test', 1)).toBeNull(); // not ready yet
    expect(ctl.startReview('kth.test', 3)).toBeNull(); // levels are earned in order
    for (const s of ['s6', 's7']) for (const a of ['order', 'blanks', 'odd']) await ctl.finishActivity('kth.test', s, a);
    expect(ctl.startReview('kth.test', 1)).not.toBeNull();
    expect(ctl.startReview('kth.test', 2)).toBeNull();
  });
  it('repeating a finished activity puts a badge with levels left back on Working on', async () => {
    const { ctl } = await make();
    await ctl.finishActivity('kth.test', 's1', 'order');
    await ctl.stop('kth.test');
    expect(ctl.home().lists.workingOn).toHaveLength(0);
    await ctl.finishActivity('kth.test', 's1', 'order');
    expect(ctl.home().lists.workingOn).toHaveLength(1);
  });
  it('completeSection finishes a section without storing the skipped activity', async () => {
    const { ctl, port } = await make();
    await ctl.finishActivity('kth.test', 's2', 'order');
    await ctl.finishActivity('kth.test', 's2', 'blanks');
    expect(ctl.sectionState('kth.test', def().def.sections[1]!).state).toBe('inProgress');
    await ctl.completeSection('kth.test', 's2');
    expect(ctl.sectionState('kth.test', def().def.sections[1]!).state).toBe('done');
    expect(port.rows.has('sections\nkth.test/s2')).toBe(true);
    expect(port.rows.has('activities\nkth.test/s2/odd')).toBe(false);
  });
  it('a failed fetch is reported as a temporary error, not as a missing passage', async () => {
    const ctl = new ExploreController({
      loadBadges: async () => [def()], store: new ExploreProgressStore(memoryPort()), bookName: String, readerBible: () => 'KJV',
      text: { getChapter: async () => { throw new Error('network'); } },
    });
    await ctl.load('en');
    const r = await ctl.makeItem('kth.test', 's1', 'order');
    expect(r).toEqual({ ok: false, reason: 'error' });
  });
});
void seq;
