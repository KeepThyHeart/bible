/**
 * @vitest-environment jsdom
 *
 * The Start practicing card: counts, Auto/Custom indicator and panel, minutes menu, Start, minutes done.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ListSummary, PanelReply, PanelRequest, PlanView, RequestMap } from '../src/core/types';
import type { PracticeSettings } from '../src/core/practiceSettings';
import type { PanelHost } from '../src/ui/host';
import type { Flow, NavAction } from '../src/ui/state';
import { WordMeasurer } from '../src/ui/measure';
import { PracticeClock } from '../src/ui/practiceClock';
import { addChunk, resetRunState, runScope } from '../src/ui/runState';
import { runCounts, runQueue } from '../src/core/today';
import { modeLabel, renderStartCard } from '../src/ui/startCard';
import { DAY, HOUR, makePassageView, makePlan, makeRung, NOW } from './helpers/planFactory';

const LISTS: ListSummary[] = [
  { id: 1, name: 'Default', passageCount: 2, verseCount: 2 },
  { id: 2, name: 'Psalms', passageCount: 1, verseCount: 1 },
];
const review = (id: number, c = 1) =>
  makePassageView({
    id, collectionId: c, reference: `Review ${id}`,
    rungs: [makeRung('blanks', { attempts: 2, level: 2, dueAt: NOW - HOUR, lastPractisedAt: NOW - 5 * DAY, firstPractisedAt: NOW - 9 * DAY })],
  });
const fresh = (id: number, c = 1) => makePassageView({ id, collectionId: c, reference: `New ${id}` });

const custom = (over: Partial<PracticeSettings> = {}): PracticeSettings => ({
  minutes: 10, mode: 'custom', verses: 'both', activities: ['ordering', 'refmatch', 'blanks', 'firstletters', 'refprovide'], lists: null, ...over,
});
const plan = (practice?: PracticeSettings, passages = [review(1), fresh(2), review(3, 2)]): PlanView =>
  makePlan({ lists: LISTS, passages, ...(practice ? { practice } : {}) }) as PlanView;

class Host implements PanelHost {
  requests: PanelRequest[] = [];
  flows: Flow[] = [];
  failures: string[] = [];
  announcements: string[] = [];
  handlers: Record<string, (r: any) => PanelReply<any>> = {};
  activeReference: string | null = null;
  readonly measurer = new WordMeasurer(document);
  now() { return NOW; }
  request<R extends PanelRequest>(request: R): Promise<PanelReply<RequestMap[R['type']]>> {
    this.requests.push(request);
    const h = this.handlers[request.type];
    return Promise.resolve(h ? h(request) : { ok: true, data: {} });
  }
  go(_a: NavAction) {}
  reload() {}
  async startSession() {}
  async startFlow(f: Flow) { this.flows.push(f); return true; }
  openInBible() {}
  announce(m: string) { this.announcements.push(m); }
  // An arrow: startCard.ts calls `(host.fail ?? host.announce)(...)` unbound (the other views use .call(host)).
  fail = (m: string) => { this.failures.push(m); };
}

let host: Host;
let container: HTMLElement;
beforeEach(() => { host = new Host(); container = document.createElement('div'); document.body.appendChild(container); });
afterEach(() => { resetRunState(); container.remove(); });

const text = (n: Element) => (n.textContent ?? '').replace(/\s+/g, ' ').trim();
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function mount(p: PlanView, list?: ListSummary) {
  const root = renderStartCard(host, p, list ? { list } : {});
  container.appendChild(root);
  return root;
}
const startBtn = (root: Element) => root.querySelector<HTMLButtonElement>('.sm-start-btn')!;
const line = (root: Element) => text(root.querySelector('.sm-start-line')!);
const modeBtn = (root: Element) => root.querySelector<HTMLButtonElement>('.sm-ind-mode')!;
const lenBtn = (root: Element) => root.querySelector<HTMLButtonElement>('.sm-ind:not(.sm-ind-mode)')!;
const panel = (root: Element) => root.querySelector<HTMLElement>('[role="dialog"]')!;
const check = (scope: Element, label: string) =>
  Array.from(scope.querySelectorAll<HTMLLabelElement>('label.sm-dd-check')).find((l) => text(l) === label || text(l).startsWith(label))!.querySelector('input')!;
const lastSaved = () => host.requests.filter((r) => r.type === 'setPracticeSettings').at(-1) as { settings: PracticeSettings };

describe('counts and Start', () => {
  it('shows the heading, the counts line and an enabled Start', () => {
    const root = mount(plan());
    expect(text(root.querySelector('.sm-start-title')!)).toBe('Start practicing');
    expect(line(root)).toBe('2 verses to review, 1 new today');
    expect(text(startBtn(root))).toBe('Start');
    expect(startBtn(root).disabled).toBe(false);
  });

  it('says so when there is nothing to practice, with Start disabled', () => {
    const root = mount(plan(undefined, []));
    expect(line(root)).toBe('Nothing to practice right now.');
    expect(startBtn(root).disabled).toBe(true);
  });

  it('Start calls startFlow with a run flow carrying the saved settings and a clock of that length', () => {
    const settings = custom({ minutes: 20, verses: 'review' });
    const root = mount(plan(settings));
    startBtn(root).click();
    expect(host.flows).toHaveLength(1);
    const flow = host.flows[0]!;
    expect(flow.kind).toBe('run');
    if (flow.kind !== 'run') return;
    expect(flow.settings).toEqual(settings);
    expect(flow.done).toEqual([]);
    expect(flow.list).toBeUndefined();
    expect(flow.clock).toBeInstanceOf(PracticeClock);
    expect(flow.clock.budgetMs).toBe(20 * 60_000);
  });

  it('on a list page the run carries the list id', async () => {
    const root = mount(plan(), LISTS[1]);
    expect(line(root)).toBe('1 verse to review');
    startBtn(root).click();
    expect(host.flows[0]).toMatchObject({ kind: 'run', list: 2 });
    expect(startBtn(root).disabled).toBe(true); // while starting
    await settle();
    expect(startBtn(root).disabled).toBe(false);
  });
});

describe('Auto / Custom indicator', () => {
  it('reads Auto by default', () => {
    const root = mount(plan());
    expect(text(modeBtn(root))).toBe('Auto');
    expect(modeBtn(root).getAttribute('aria-label')).toBe('What to practice: Auto');
  });

  it('modeLabel spells out what Custom narrows', () => {
    const base = custom();
    expect(modeLabel(base, LISTS, false, false)).toBe('Custom');
    expect(modeLabel(custom({ verses: 'review' }), LISTS, false, false)).toBe('Custom: Review only');
    expect(modeLabel(custom({ verses: 'new' }), LISTS, false, false)).toBe('Custom: New verses only');
    expect(modeLabel(custom({ verses: 'review', activities: ['firstletters'], lists: ['Psalms'] }), LISTS, false, false)).toBe('Custom: Review only, First letters, Psalms');
    expect(modeLabel(custom({ activities: ['blanks', 'firstletters'], lists: ['Psalms', 'Default'] }), LISTS, false, false)).toBe('Custom: 2 activities'); // both active lists is the default
    const three: ListSummary[] = [...LISTS, { id: 3, name: 'Third', passageCount: 0, verseCount: 0 }];
    expect(modeLabel(custom({ activities: ['blanks', 'firstletters'], lists: ['Psalms', 'Default'] }), three, false, false)).toBe('Custom: 2 activities, 2 lists');
    expect(modeLabel(custom({ lists: ['Psalms'] }), LISTS, true, false)).toBe('Custom'); // a list page names no lists
  });

  it('shows a saved Custom choice on the card', () => {
    const root = mount(plan(custom({ verses: 'review', activities: ['blanks'], lists: ['Psalms'] })));
    expect(text(modeBtn(root))).toBe('Custom: Review only, Fill in the blanks, Psalms');
    expect(line(root)).toBe('1 verse to review');
  });

  it('the panel switches to Custom, saves it, and shows Verses, Activities and Lists', async () => {
    const root = mount(plan());
    modeBtn(root).click();
    expect(panel(root).getAttribute('aria-label')).toBe('What to practice');
    expect(panel(root).querySelector('fieldset')).toBeNull();
    panel(root).querySelector<HTMLInputElement>('input[data-mode="custom"]')!.click();
    await settle();
    expect(lastSaved().settings.mode).toBe('custom');
    const legends = Array.from(panel(root).querySelectorAll('legend')).map(text);
    expect(legends).toEqual(['Verses', 'Activities', 'Lists']);
    expect(text(modeBtn(root))).toBe('Custom');
  });

  it('a list page panel has no Lists group', () => {
    const root = mount(plan(custom()), LISTS[0]);
    modeBtn(root).click();
    expect(Array.from(panel(root).querySelectorAll('legend')).map(text)).toEqual(['Verses', 'Activities']);
  });

  it('unchecking a list saves the remaining names; a paused list is marked Paused', () => {
    const lists: ListSummary[] = [...LISTS, { id: 3, name: 'Old', passageCount: 0, verseCount: 0, pausedAt: 5 }];
    const root = mount({ ...plan(custom()), lists });
    modeBtn(root).click();
    expect(check(panel(root), 'Old').checked).toBe(false);
    expect(Array.from(panel(root).querySelectorAll('label.sm-dd-check')).some((l) => text(l) === 'Old (Paused)')).toBe(true);
    check(panel(root), 'Psalms').click();
    expect(lastSaved().settings.lists).toEqual(['Default']);
    expect(text(modeBtn(root))).toBe('Custom: Default');
  });

  it('choosing Review only saves it and narrows the counts', () => {
    const root = mount(plan(custom()));
    modeBtn(root).click();
    Array.from(panel(root).querySelectorAll<HTMLLabelElement>('label.sm-dd-check')).find((l) => text(l) === 'Review only')!.querySelector('input')!.click();
    expect(lastSaved().settings.verses).toBe('review');
    expect(line(root)).toBe('2 verses to review');
  });
});

describe('Start is blocked', () => {
  it('with no activity checked', () => {
    const root = mount(plan(custom({ activities: [] })));
    expect(line(root)).toBe('Choose at least one activity.');
    expect(startBtn(root).disabled).toBe(true);
  });

  it('with no list checked', () => {
    const root = mount(plan(custom({ lists: [] })));
    expect(line(root)).toBe('Choose at least one list.');
    expect(startBtn(root).disabled).toBe(true);
  });

  it('unchecking the last activity in the panel blocks Start at once, and checking one frees it', () => {
    const root = mount(plan(custom({ activities: ['blanks'] })));
    expect(startBtn(root).disabled).toBe(false);
    modeBtn(root).click();
    check(panel(root), 'Fill in the blanks').click();
    expect(line(root)).toBe('Choose at least one activity.');
    expect(startBtn(root).disabled).toBe(true);
    check(panel(root), 'Fill in the blanks').click();
    expect(startBtn(root).disabled).toBe(false);
  });

  it('Auto is never blocked', () => {
    expect(startBtn(mount(plan({ ...custom(), mode: 'auto', activities: [] }))).disabled).toBe(false);
  });
});

describe('minutes menu', () => {
  it('shows the saved minutes and offers 5, 10, 15, 20 and 30', () => {
    const root = mount(plan(custom({ minutes: 15 })));
    expect(text(lenBtn(root))).toBe('15 minutes');
    lenBtn(root).click();
    const items = Array.from(root.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
    expect(items.map(text)).toEqual(['5 minutes', '10 minutes', '15 minutes', '20 minutes', '30 minutes']);
    expect(items.filter((i) => i.getAttribute('aria-checked') === 'true').map(text)).toEqual(['15 minutes']);
  });

  it('choosing one saves the settings and updates the card', async () => {
    const root = mount(plan());
    lenBtn(root).click();
    Array.from(root.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find((i) => text(i) === '30 minutes')!.click();
    expect(host.requests).toEqual([{ type: 'setPracticeSettings', settings: expect.objectContaining({ minutes: 30, mode: 'auto' }) }]);
    expect(text(lenBtn(root))).toBe('30 minutes');
    startBtn(root).click();
    expect(host.flows[0]).toMatchObject({ settings: { minutes: 30 } });
    expect((host.flows[0] as { clock: PracticeClock }).clock.budgetMs).toBe(30 * 60_000);
    await settle();
    expect(host.failures).toEqual([]);
  });

  it('puts the old choice back and reports when saving fails', async () => {
    host.handlers.setPracticeSettings = () => ({ ok: false, error: 'nope' });
    const p = plan();
    const root = mount(p);
    lenBtn(root).click();
    Array.from(root.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find((i) => text(i) === '5 minutes')!.click();
    expect(text(lenBtn(root))).toBe('5 minutes');
    await settle();
    expect(host.failures).toEqual(['nope']);
    expect(text(lenBtn(root))).toBe('10 minutes');
    expect(p.practice?.minutes).toBe(10);
  });
});

describe('minutes done', () => {
  function chunk(minutes: number, scope = runScope()) {
    const clock = new PracticeClock(10 * 60_000);
    clock.resume(0);
    return addChunk(scope, clock, minutes * 60_000);
  }

  it('after a chunk the heading counts the minutes and the buttons are Practice more and Done for today', () => {
    expect(chunk(7)).toBe(7);
    const root = mount(plan());
    expect(text(root.querySelector('.sm-start-title')!)).toBe('7 minutes done');
    expect(line(root)).toBe('Keep going, or stop here for today.');
    expect(text(startBtn(root))).toBe('Practice more');
    const done = root.querySelector<HTMLButtonElement>('.sm-start-done')!;
    expect(done.hidden).toBe(false);
    expect(text(done)).toBe('Done for today');
  });

  it('after a chunk with nothing left, the line says so instead of "Keep going"', () => {
    chunk(3);
    const root = mount(plan(undefined, []));
    expect(line(root)).toBe('That is everything for now. Nothing more is due.');
    expect(startBtn(root).disabled).toBe(true);
  });

  it('chunks add up and a single minute is singular', () => {
    chunk(1);
    expect(text(mount(plan()).querySelector('.sm-start-title')!)).toBe('1 minute done');
    container.innerHTML = '';
    chunk(4);
    expect(text(mount(plan()).querySelector('.sm-start-title')!)).toBe('5 minutes done');
  });

  it('Practice more starts another run', () => {
    chunk(3);
    const root = mount(plan());
    startBtn(root).click();
    expect(host.flows[0]!.kind).toBe('run');
  });

  it('Done for today puts the card back to normal', () => {
    chunk(3);
    const root = mount(plan());
    root.querySelector<HTMLButtonElement>('.sm-start-done')!.click();
    expect(text(root.querySelector('.sm-start-title')!)).toBe('Start practicing');
    expect(text(startBtn(root))).toBe('Start');
    expect(root.querySelector<HTMLButtonElement>('.sm-start-done')!.hidden).toBe(true);
  });

  it('is kept per scope: a list page does not show Home minutes', () => {
    chunk(3);
    chunk(9, runScope(2));
    expect(text(mount(plan(), LISTS[1]).querySelector('.sm-start-title')!)).toBe('9 minutes done');
    container.innerHTML = '';
    expect(text(mount(plan(), LISTS[0]).querySelector('.sm-start-title')!)).toBe('Start practicing');
  });

  it('shows no Done for today button before any chunk', () => {
    expect(mount(plan()).querySelector<HTMLButtonElement>('.sm-start-done')!.hidden).toBe(true);
  });
});

describe('Auto never dead-ends while something is left to practice', () => {
  const learning = (id: number, c = 1, firstAgo = 3 * DAY) =>
    makePassageView({
      id, collectionId: c, reference: `Learning ${id}`,
      rungs: [makeRung('blanks', { attempts: 1, level: 1, dueAt: NOW + 2 * DAY, lastPractisedAt: NOW - firstAgo, firstPractisedAt: NOW - firstAgo })],
    });
  const known = (id: number, c = 1) =>
    makePassageView({
      id, collectionId: c, reference: `Known ${id}`, wellLearned: true,
      rungs: [makeRung('blanks', { attempts: 9, level: 6, dueAt: NOW + 20 * DAY, lastPractisedAt: NOW - 5 * DAY, firstPractisedAt: NOW - 90 * DAY })],
    });
  const startedToday = (id: number, c = 1) => learning(id, c, 60_000);
  // The day's three new verses used up, one unstarted verse and one learning verse left.
  const capped = () => [startedToday(1), startedToday(2), startedToday(3), learning(4), fresh(5), known(6)];

  it('Home: nothing due and the cap used, Start stays enabled and reads "N verses to practice"', () => {
    const root = mount(plan(undefined, capped()));
    expect(line(root)).toBe('5 verses to practice');
    expect(startBtn(root).disabled).toBe(false);
  });

  it('a list page: same, for that list only', () => {
    const root = mount(plan(undefined, [...capped(), learning(7, 2)]), LISTS[0]);
    expect(line(root)).toBe('5 verses to practice');
    expect(startBtn(root).disabled).toBe(false);
  });

  it('only learned verses that are not due: "Nothing to practice right now", Start disabled', () => {
    const root = mount(plan(undefined, [known(1), known(2)]));
    expect(line(root)).toBe('Nothing to practice right now.');
    expect(startBtn(root).disabled).toBe(true);
  });

  it('Practice more after a chunk stays enabled while learning or unstarted verses remain', () => {
    const clock = new PracticeClock(10 * 60_000);
    clock.resume(0);
    addChunk(runScope(), clock, 4 * 60_000);
    const root = mount(plan(undefined, capped()));
    expect(line(root)).toBe('Keep going, or stop here for today.');
    expect(text(startBtn(root))).toBe('Practice more');
    expect(startBtn(root).disabled).toBe(false);
  });

  it('after a chunk with only learned verses left, "That is everything for now" and Practice more is disabled', () => {
    const clock = new PracticeClock(10 * 60_000);
    clock.resume(0);
    addChunk(runScope(), clock, 4 * 60_000);
    const root = mount(plan(undefined, [known(1)]));
    expect(line(root)).toBe('That is everything for now. Nothing more is due.');
    expect(startBtn(root).disabled).toBe(true);
  });

  it('runCounts and runQueue agree: the queue is the due and new verses plus `more`', () => {
    const p = plan(undefined, capped());
    const opts = { settings: custom({ mode: 'auto' }), startedToday: 3 };
    const c = runCounts(p.passages, NOW, opts);
    const q = runQueue(p.passages, NOW, opts);
    expect(c).toEqual({ review: 0, new: 0, more: 5 });
    expect(q.reduce((n, i) => n + i.verseCount, 0)).toBe(c.review + c.new + c.more);
  });
});
