/**
 * @vitest-environment jsdom
 *
 * Home (task 0287): Start card, list cards, paused lists, Options menu, first open, offer and reminders rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListSummary, PanelReply, PanelRequest, PassageView, PlanView, RequestMap, Rung, RungView } from '../src/core/types';
import type { PanelHost } from '../src/ui/host';
import type { Flow, NavAction } from '../src/ui/state';
import { WordMeasurer } from '../src/ui/measure';
import { learnedPercent, renderHome } from '../src/ui/homeView';
import { openAddVerseDialog } from '../src/ui/addVerseDialog';
import { resetRunState } from '../src/ui/runState';

vi.mock('../src/ui/addVerseDialog', () => ({ openAddVerseDialog: vi.fn() }));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 5, 10, 12, 0, 0).getTime();

function rung(r: Rung, over: Partial<RungView> = {}): RungView {
  return {
    rung: r, level: 0, dueAt: null, streak: 0, lastScore: null, applicable: true, resume: null,
    tiers: 2, tiersPassed: 0, bestScore: null, attempts: 0, nextTier: 0, ...over,
  } as RungView;
}

function pv(id: number, rungs: RungView[], reference = `Ref ${id}`, collectionId = 1): PassageView {
  return {
    passage: {
      id, collectionId, moduleId: 'kjv', startVerseId: id, endVerseId: id, reference,
      verseCount: 1, addedAt: id, answerMode: null, reciteOn: false,
    },
    rungs, dueCount: 0, bestLevel: 0, wellLearned: false,
  } as PassageView;
}

const fresh = (id: number, reference?: string) => pv(id, [rung('ordering'), rung('blanks'), rung('firstletters')], reference);
/** Learned earlier, due now, so it is a review. */
const due = (id: number, reference: string, r: Rung = 'blanks') =>
  pv(id, [rung(r, { attempts: 2, level: 2, dueAt: NOW - HOUR, lastPractisedAt: NOW - 5 * DAY, firstPractisedAt: NOW - 9 * DAY })], reference);
/** Practised today; next review in two days. */
const doneToday = (id: number, reference: string) =>
  pv(id, [rung('blanks', { attempts: 2, level: 2, dueAt: NOW + 2 * DAY, lastPractisedAt: NOW - HOUR, firstPractisedAt: NOW - 9 * DAY })], reference);

/** Learned (every activity satisfied); next review in five days. */
const learnedLater = (id: number, reference: string, collectionId = 1, dueAt = NOW + 5 * DAY) => ({
  ...pv(id, [rung('blanks', { attempts: 4, level: 5, dueAt, lastPractisedAt: NOW - 3 * DAY, firstPractisedAt: NOW - 30 * DAY })], reference, collectionId),
  wellLearned: true,
});

function plan(passages: PassageView[], over: Partial<PlanView> = {}): PlanView {
  const lists: ListSummary[] = [{ id: 1, name: 'Default', passageCount: passages.length, verseCount: passages.length }];
  return {
    collectionId: 1, collectionName: 'Default', lists, scope: 'all',
    sortOrder: 'bible', passages, totalDue: 0,
    speech: { state: 'unavailable', missingPermissions: [], engineLabel: '', onDevice: false, handsFree: false },
    reciteDueCount: 0, cardsWaiting: 0, defaultAnswerMode: 'firstLetter', ...over,
  } as PlanView;
}

class Host implements PanelHost {
  requests: PanelRequest[] = [];
  navigations: NavAction[] = [];
  announcements: string[] = [];
  flows: Flow[] = [];
  sessions: { passageId: number; rung?: Rung }[] = [];
  reloads = 0;
  failures: string[] = [];
  fail = (m: string) => { this.failures.push(m); };
  activeReference: string | null = null;
  handlers: Record<string, (r: any) => PanelReply<any>> = {};
  readonly measurer = new WordMeasurer(document);
  now() { return NOW; }
  request<R extends PanelRequest>(request: R): Promise<PanelReply<RequestMap[R['type']]>> {
    this.requests.push(request);
    const h = this.handlers[request.type];
    return Promise.resolve(h ? h(request) : { ok: true, data: {} });
  }
  go(a: NavAction) { this.navigations.push(a); }
  reload() { this.reloads += 1; }
  async startSession(passageId: number, rung?: Rung) { this.sessions.push({ passageId, rung }); }
  async startFlow(flow: Flow) { this.flows.push(flow); return true; }
  openInBible() {}
  announce(m: string) { this.announcements.push(m); }
}

let host: Host;
let container: HTMLElement;
beforeEach(() => { host = new Host(); container = document.createElement('div'); document.body.appendChild(container); });
afterEach(() => {
  container.remove();
  resetRunState();
  vi.mocked(openAddVerseDialog).mockClear();
  document.querySelectorAll('.sm-modal-backdrop').forEach((n) => n.remove());
});

const text = (n: Element) => (n.textContent ?? '').replace(/\s+/g, ' ').trim();
const buttons = (n: Element) => Array.from(n.querySelectorAll('button'));
const byLabel = (n: Element, label: string) => buttons(n).find((b) => text(b) === label);
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };


function mount(p: PlanView, extras = {}) {
  const root = renderHome(host, p, extras);
  container.appendChild(root);
  return root;
}

/** Default (2 verses: one review, one new), Romans (1 learned), Old (paused, 1 review). */
const lists3 = (): ListSummary[] => [
  { id: 1, name: 'Default', passageCount: 2, verseCount: 2 },
  { id: 2, name: 'Romans', passageCount: 1, verseCount: 1 },
  { id: 3, name: 'Old', passageCount: 1, verseCount: 1, pausedAt: NOW - DAY },
];
const inList = (p: PassageView, collectionId: number): PassageView => ({ ...p, passage: { ...p.passage, collectionId } });
const threeLists = (over: Partial<PlanView> = {}) =>
  plan(
    [due(1, 'Psalm 23'), fresh(2, 'John 3:16'), inList(learnedLater(3, 'Romans 8:28'), 2), inList(due(4, 'Acts 2:1'), 3)],
    { lists: lists3(), ...over },
  );

const twoLists = () =>
  plan([due(1, 'Psalm 23'), fresh(2, 'John 3:16'), inList(doneToday(3, 'Romans 8:28'), 2)], {
    lists: [
      { id: 1, name: 'Default', passageCount: 2, verseCount: 2 },
      { id: 2, name: 'Romans', passageCount: 1, verseCount: 1 },
      { id: 3, name: 'Empty one', passageCount: 0, verseCount: 0 },
    ],
  });

const cardsOf = (root: Element) => Array.from(root.querySelectorAll<HTMLLIElement>('li.sm-listcard[data-list-id]'));
const cardFor = (root: Element, name: string) => cardsOf(root).find((c) => text(c.querySelector('.sm-listcard-name')!) === name)!;
const options = (card: Element) => card.querySelector<HTMLButtonElement>('button.sm-options-btn')!;
const menuItems = (card: Element) => Array.from(card.querySelectorAll<HTMLButtonElement>('[role="menu"] button')).map(text);

describe('Home: Start card', () => {
  it('sits under the title and shows the counts line "N verses to review, M new"', () => {
    const root = mount(plan([due(1, 'Psalm 23'), due(2, 'Psalm 1'), fresh(3, 'John 3:16')]));
    const card = root.querySelector('.sm-start')!;
    expect(text(card.querySelector('.sm-start-title')!)).toBe('Start practicing');
    expect(text(card.querySelector('.sm-start-line')!)).toBe('2 verses to review, 1 new today');
    expect(text(card.querySelector('.sm-start-btn')!)).toBe('Start');
  });

  it('leaves paused lists out of the counts', () => {
    const root = mount(threeLists());
    // Default: 1 review + 1 new; Old (paused) has another review that must not count.
    expect(text(root.querySelector('.sm-start-line')!)).toBe('1 verse to review, 1 new today');
  });

  it('Start calls startFlow with a run flow', () => {
    const root = mount(plan([due(1, 'Psalm 23')]));
    root.querySelector<HTMLButtonElement>('.sm-start-btn')!.click();
    expect(host.flows).toHaveLength(1);
    expect(host.flows[0]).toMatchObject({ kind: 'run', done: [] });
    expect(host.flows[0]).not.toHaveProperty('list');
  });

  it('Start stays disabled while starting', async () => {
    let release!: () => void;
    host.startFlow = (flow: Flow) => { host.flows.push(flow); return new Promise<boolean>((r) => { release = () => r(true); }); };
    const root = mount(plan([due(1, 'Psalm 23')]));
    const start = root.querySelector<HTMLButtonElement>('.sm-start-btn')!;
    start.click();
    expect(start.disabled).toBe(true);
    release();
    await settle();
    expect(start.disabled).toBe(false);
  });

  it('in Custom, a paused list is listed marked "Paused" and unchecked by default', () => {
    const root = mount(threeLists());
    root.querySelector<HTMLButtonElement>('.sm-ind-mode')!.click();
    root.querySelector<HTMLInputElement>('input[data-mode="custom"]')!.click();
    const panel = root.querySelector('[role="dialog"]')!;
    const lists = Array.from(panel.querySelectorAll('fieldset')).find((f) => text(f.querySelector('legend')!) === 'Lists')!;
    const rows = Array.from(lists.querySelectorAll('label.sm-dd-check')).map((l) => [text(l), l.querySelector('input')!.checked]);
    expect(rows).toEqual([['Default', true], ['Romans', true], ['Old (Paused)', false]]);
  });
});

describe('Home: lists', () => {
  it('shows "Active lists" with a card per active list, then a dashed Add list card', () => {
    const root = mount(threeLists());
    const section = root.querySelector('.sm-home-lists:not(.sm-home-paused)')!;
    expect(text(section.querySelector('h2')!)).toBe('Active lists');
    expect(section.querySelector('ul')!.getAttribute('aria-label')).toBe('Active lists');
    expect(Array.from(section.querySelectorAll('li.sm-listcard[data-list-id]')).map((c) => text(c.querySelector('.sm-listcard-name')!))).toEqual(['Default', 'Romans']);
    const add = section.querySelector('li.sm-listgrid-add button.sm-listcard-add')!;
    expect(text(add)).toContain('Add list');
  });

  it('Paused lists is its own section, only when there are paused lists', () => {
    const root = mount(threeLists());
    const paused = root.querySelector('.sm-home-paused')!;
    expect(text(paused.querySelector('h2')!)).toBe('Paused lists');
    const cards = Array.from(paused.querySelectorAll('li.sm-listcard'));
    expect(cards.map((c) => text(c.querySelector('.sm-listcard-name')!))).toEqual(['Old']);
    expect(cards[0]!.classList.contains('sm-listcard-paused')).toBe(true);
    expect(text(cards[0]!.querySelector('.sm-listcard-tag')!)).toBe('Paused');
    expect(cards[0]!.querySelector('.sm-listcard-due')).toBeNull();
    container.innerHTML = '';
    expect(mount(twoLists()).querySelector('.sm-home-paused')).toBeNull();
  });

  it('a card shows the learned count and what is due', () => {
    const root = mount(threeLists());
    expect(text(cardFor(root, 'Default').querySelector('.sm-listcard-meta')!)).toBe('0 of 2 verses learned');
    expect(text(cardFor(root, 'Default').querySelector('.sm-listcard-due')!)).toBe('1 due');
    expect(text(cardFor(root, 'Romans').querySelector('.sm-listcard-meta')!)).toBe('1 of 1 verse learned');
    expect(cardFor(root, 'Romans').querySelector('.sm-listcard-due')).toBeNull();
  });

  it('an empty list says "No verses yet"', () => {
    const root = mount(twoLists());
    expect(text(cardFor(root, 'Empty one').querySelector('.sm-listcard-meta')!)).toBe('No verses yet');
  });

  it('the name button, and a click on the card body, open the list via goList', () => {
    const root = mount(threeLists());
    const card = cardFor(root, 'Romans');
    card.querySelector<HTMLButtonElement>('.sm-listcard-name')!.click();
    expect(host.navigations).toEqual([{ type: 'goList', id: 2 }]);
    host.navigations.length = 0;
    card.querySelector<HTMLElement>('.sm-listcard-meta')!.click();
    expect(host.navigations).toEqual([{ type: 'goList', id: 2 }]);
  });

  it('opening the Options menu does not open the list', () => {
    const root = mount(threeLists());
    options(cardFor(root, 'Romans')).click();
    expect(host.navigations).toEqual([]);
  });

  it('Add list offers a new empty list and the starter sets', () => {
    const root = mount(threeLists());
    root.querySelector<HTMLButtonElement>('button.sm-listcard-add')!.click();
    const items = Array.from(root.querySelectorAll<HTMLButtonElement>('li.sm-listgrid-add [role="menu"] button'));
    expect(items.map(text)).toEqual(['New empty list', 'Browse starter sets']);
    items[1]!.click();
    expect(host.navigations).toEqual([{ type: 'goStarters' }]);
  });
});

describe('Home: list ring', () => {
  const ring = (card: Element) => card.querySelector('.kth-progress-ring')!;

  it('learnedPercent rounds down and gives 100 only when every verse is learned', () => {
    expect(learnedPercent(0, 0)).toBe(0);
    expect(learnedPercent(1, 3)).toBe(33);
    expect(learnedPercent(2, 3)).toBe(66);
    expect(learnedPercent(199, 200)).toBe(99);
    expect(learnedPercent(995, 1000)).toBe(99);
    expect(learnedPercent(3, 3)).toBe(100);
  });

  it('draws the percent with the list name as its label, and a success tone at 100', () => {
    const root = mount(plan(
      [learnedLater(1, 'A'), learnedLater(2, 'B'), fresh(3, 'C'), inList(learnedLater(4, 'D'), 2)],
      { lists: [{ id: 1, name: 'Default', passageCount: 3, verseCount: 3 }, { id: 2, name: 'Romans', passageCount: 1, verseCount: 1 }] },
    ));
    const a = ring(cardFor(root, 'Default'));
    expect(a.getAttribute('aria-valuenow')).toBe('66');
    expect(a.getAttribute('aria-label')).toBe('Default: progress');
    expect(a.getAttribute('data-tone')).not.toBe('success');
    const b = ring(cardFor(root, 'Romans'));
    expect(b.getAttribute('aria-valuenow')).toBe('100');
    expect(b.getAttribute('data-tone')).toBe('success');
  });

  it('is 0 for an empty list', () => {
    expect(ring(cardFor(mount(twoLists()), 'Empty one')).getAttribute('aria-valuenow')).toBe('0');
  });
});

describe('Home: Options menu', () => {
  it('has Add verse, Change verse order, Rename, Pause and Delete for an active list', () => {
    const root = mount(threeLists());
    const card = cardFor(root, 'Default');
    expect(options(card).getAttribute('aria-label')).toBe('Options for Default');
    options(card).click();
    expect(menuItems(card)).toEqual(['Add verse', 'Change verse order', 'Rename', 'Pause', 'Delete']);
  });

  it('says Resume instead of Pause for a paused list', () => {
    const root = mount(threeLists());
    const card = cardFor(root, 'Old');
    options(card).click();
    expect(menuItems(card)).toEqual(['Add verse', 'Change verse order', 'Rename', 'Resume', 'Delete']);
  });

  const pick = (card: Element, label: string) => {
    options(card).click();
    Array.from(card.querySelectorAll<HTMLButtonElement>('[role="menu"] button')).find((b) => text(b) === label)!.click();
  };

  it('Add verse opens the add dialog for that list; adding reloads', () => {
    const root = mount(threeLists());
    pick(cardFor(root, 'Romans'), 'Add verse');
    const opts = vi.mocked(openAddVerseDialog).mock.calls[0]![1];
    expect(opts.listId).toBe(2);
    expect(opts.lists).toHaveLength(3);
    opts.onAdded({ id: 9, collectionId: 2 } as any);
    expect(host.reloads).toBe(1);
  });

  it('Change verse order opens a dialog with that list in order', () => {
    const root = mount(threeLists());
    pick(cardFor(root, 'Default'), 'Change verse order');
    const dialog = document.querySelector('.sm-modal')!;
    expect(text(dialog)).toContain('Verse order in Default');
    expect(Array.from(dialog.querySelectorAll('.sm-order-ref')).map(text)).toEqual(['Psalm 23', 'John 3:16']);
    expect(dialog.querySelector('.sm-order-ref')!.closest('.sm-list-order')).not.toBeNull();
  });

  it('Rename opens a dialog for that list', () => {
    const root = mount(threeLists());
    pick(cardFor(root, 'Default'), 'Rename');
    expect(document.querySelector('.sm-modal')).not.toBeNull();
  });

  it('Pause asks the core, announces and reloads', async () => {
    const root = mount(threeLists());
    pick(cardFor(root, 'Default'), 'Pause');
    await settle();
    expect(host.requests).toContainEqual({ type: 'setListPaused', id: 1, paused: true });
    expect(host.announcements.join(' ')).toContain('Paused Default.');
    expect(host.reloads).toBe(1);
  });

  it('Resume asks the core to resume', async () => {
    const root = mount(threeLists());
    pick(cardFor(root, 'Old'), 'Resume');
    await settle();
    expect(host.requests).toContainEqual({ type: 'setListPaused', id: 3, paused: false });
    expect(host.announcements.join(' ')).toContain('Resumed Old.');
  });

  it('a failed pause is reported and does not reload', async () => {
    host.handlers.setListPaused = () => ({ ok: false, error: 'nope' });
    const root = mount(threeLists());
    pick(cardFor(root, 'Default'), 'Pause');
    await settle();
    expect(host.failures).toEqual(['nope']);
    expect(host.reloads).toBe(0);
  });

  it('Delete asks to confirm before anything is deleted', async () => {
    const root = mount(threeLists());
    pick(cardFor(root, 'Romans'), 'Delete');
    await settle();
    expect(host.requests.some((r) => r.type === 'deleteList')).toBe(false);
    expect(document.querySelector('.sm-modal') !== null || host.failures.length > 0 || host.announcements.length > 0).toBe(true);
  });
});

describe('Home: verses', () => {
  it('ends with the All verses table', () => {
    const root = mount(threeLists());
    const verses = root.querySelector('.sm-verses')!;
    expect(text(verses.querySelector('h2')!)).toBe('All verses');
    expect(verses.querySelector('#sm-verses-filter')).not.toBeNull();
    expect(root.lastElementChild).toBe(verses);
  });
});

describe('Home: first open', () => {
  it('shows the welcome, the add form, starter sets and the tip, and nothing else', () => {
    const root = mount(plan([]));
    expect(text(root.querySelector('h2')!)).toBe('Learn Scripture by heart');
    expect(root.querySelector('#sm-add-reference')).not.toBeNull();
        expect(root.querySelector('.sm-listgrid')).toBeNull();
    expect(root.querySelector('.sm-start')).toBeNull();
    expect(text(root)).toContain('right-click any verse');
    byLabel(root, 'Browse starter sets')!.click();
    expect(host.navigations).toEqual([{ type: 'goStarters' }]);
  });

  it('Add and start adds the verse and starts it', async () => {
    host.handlers.addPassage = () => ({ ok: true, data: { passage: { id: 42 }, existed: false } });
    const root = mount(plan([]));
    root.querySelector<HTMLInputElement>('#sm-add-reference')!.value = 'John 3:16';
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(host.requests).toEqual([{ type: 'addPassage', reference: 'John 3:16' }]);
    expect(host.sessions).toEqual([{ passageId: 42, rung: undefined }]);
  });
});

describe('Home: offer and reminders rows', () => {
  it('shows reminders and sends Review to the card view', () => {
    const root = mount(plan([due(1, 'Psalm 23')]), { reminders: { waiting: 2 } });
    expect(text(root)).toContain('2 reminders waiting');
    byLabel(root, 'Review')!.click();
    expect(host.navigations).toEqual([{ type: 'goCard' }]);
  });

  it('hides the reminders row at zero', () => {
    const root = mount(plan([due(1, 'Psalm 23')]), { reminders: { waiting: 0 } });
    expect(root.querySelector('.sm-home-reminders')).toBeNull();
  });

  it('offers Practice now for a verse just added', () => {
    const root = mount(plan([due(1, 'Psalm 23')]), { justAdded: { passageId: 9, reference: 'John 3:16' } });
    expect(text(root.querySelector('.sm-home-offer')!)).toContain('Added John 3:16 to Memory.');
    byLabel(root, 'Practice now')!.click();
    expect(host.sessions).toEqual([{ passageId: 9, rung: undefined }]);
  });

  it.each([
    ['revived', 'Restored John 3:16 to Memory.'],
    ['exists', 'John 3:16 is already in Memory.'],
  ] as const)('words the offer for outcome %s', (outcome, expected) => {
    const root = mount(plan([due(1, 'Psalm 23')]), { justAdded: { passageId: 9, reference: 'John 3:16', outcome } });
    expect(text(root.querySelector('.sm-home-offer')!)).toContain(expected);
  });
});
