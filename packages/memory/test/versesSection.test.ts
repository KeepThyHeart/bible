/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListSummary, PanelReply, PanelRequest, PassageView, PlanView, RequestMap, Rung, RungView } from '../src/core/types';
import type { PanelHost } from '../src/ui/host';
import type { Flow, NavAction } from '../src/ui/state';
import { WordMeasurer } from '../src/ui/measure';
import { orderVerses, renderVersesSection, textMatcher } from '../src/ui/versesSection';
import { openAddVerseDialog } from '../src/ui/addVerseDialog';
import { setReciteEnabledForTests } from '../src/core/features';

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

function pv(id: number, collectionId: number, reference: string, rungs: RungView[]): PassageView {
  return {
    passage: { id, collectionId, moduleId: 'kjv', startVerseId: id * 10, endVerseId: id * 10, reference, verseCount: 1, addedAt: id, answerMode: null, reciteOn: false },
    rungs, dueCount: 0, bestLevel: 0, wellLearned: false,
  } as PassageView;
}

const fresh = (id: number, c: number, ref: string) => pv(id, c, ref, [rung('ordering'), rung('blanks'), rung('firstletters')]);
const learning = (id: number, c: number, ref: string) =>
  pv(id, c, ref, [rung('blanks', { attempts: 2, level: 2, dueAt: NOW - HOUR, lastPractisedAt: NOW - 5 * DAY, firstPractisedAt: NOW - 9 * DAY })]);

const LISTS: ListSummary[] = [
  { id: 1, name: 'Default', passageCount: 2, verseCount: 2 },
  { id: 2, name: 'Romans Road', passageCount: 1, verseCount: 1 },
];
const PASSAGES = [learning(1, 1, 'Psalm 23'), fresh(2, 1, 'John 3:16'), fresh(3, 2, 'Romans 3:23')];

function plan(over: Partial<PlanView> = {}, passages = PASSAGES, lists = LISTS): PlanView {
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
  sessions: number[] = [];
  referenceFilter: PanelHost['referenceFilter'] = undefined;
  failures: string[] = [];
  patched: PassageView[] = [];
  data: any = { patchPassage: (p: PassageView) => { this.patched.push(p); }, applyPlan: (_p: PlanView) => {} };
  fail(m: string) { this.failures.push(m); }
  bible: number[] = [];
  reloads = 0;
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
  async startSession(passageId: number) { this.sessions.push(passageId); }
  async startFlow(_f: Flow) { return true; }
  openInBible(id: number) { this.bible.push(id); }
  announce(m: string) { this.announcements.push(m); }
}

let host: Host;
let container: HTMLElement;
beforeEach(() => { host = new Host(); container = document.createElement('div'); document.body.appendChild(container); });
afterEach(() => { resetMemory(); setReciteEnabledForTests(null); vi.mocked(openAddVerseDialog).mockClear(); container.remove(); document.querySelectorAll('.sm-modal-backdrop').forEach((n) => n.remove()); });

const text = (n: Element) => (n.textContent ?? '').replace(/\s+/g, ' ').trim();
const buttons = (n: ParentNode) => Array.from(n.querySelectorAll('button'));
const byLabel = (n: ParentNode, label: string) => buttons(n).find((b) => text(b) === label);
const settle0 = 0;
void settle0;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

const mounted: HTMLElement[] = [];
function mount(over: Partial<PlanView> = {}, opts: { listId?: number; highlight?: number } = {}, passages = PASSAGES, lists = LISTS) {
  const root = renderVersesSection(host, plan(over, passages, lists), opts);
  container.appendChild(root);
  mounted.push(root);
  return root;
}
/** Clears the typed filter and picker that the section keeps for the session. */
function resetMemory() {
  for (const root of mounted.splice(0)) {
    const f = root.querySelector<HTMLInputElement>('#sm-verses-filter');
    if (f && f.value !== '') { f.value = ''; f.dispatchEvent(new Event('input')); }
    const sel = root.querySelector<HTMLSelectElement>('select.sm-list-picker');
    if (sel && sel.value !== 'all') { sel.value = 'all'; sel.dispatchEvent(new Event('change')); }
  }
}
const rows = (root: Element) => Array.from(root.querySelectorAll('.sm-verse-row'));
const rowFor = (root: Element, ref: string) => rows(root).find((r) => text(r.querySelector('.sm-verse-ref')!) === ref)!;
function openMenu(scope: Element, label: string) {
  const trigger = scope.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;
  trigger.click();
  // The real menu replaces the stand-in trigger on first press.
  return scope.querySelector(`button[aria-label="${label}"]`)!.parentElement!.querySelector('[role="menu"]')!;
}
const menuItem = (menu: Element, label: string) => buttons(menu).find((b) => text(b) === label)!;

describe('rows', () => {
  it('shows reference, translation, status and next review', () => {
    const root = mount();
    const psalm = rowFor(root, 'Psalm 23');
    expect(text(psalm)).toContain('KJV'.toLowerCase());
    expect(text(psalm)).toContain('Due today');
    expect(text(rowFor(root, 'John 3:16'))).toContain('Not started');
  });

  it('names the list on each row only when showing all lists', () => {
    expect(text(rowFor(mount(), 'Romans 3:23'))).toContain('Romans Road');
    container.innerHTML = '';
    expect(text(rowFor(mount({}, { listId: 2 }), 'Romans 3:23'))).not.toContain('Romans Road');
  });

  it('opens the verse page from the reference and from the menu', () => {
    const root = mount();
    (rowFor(root, 'Psalm 23').querySelector('.sm-verse-ref') as HTMLElement).click();
    expect(host.navigations).toContainEqual({ type: 'goVerse', passageId: 1 });
    host.navigations.length = 0;
    menuItem(openMenu(rowFor(root, 'Psalm 23'), 'Actions for Psalm 23'), 'Open verse').click();
    expect(host.navigations).toEqual([{ type: 'goVerse', passageId: 1 }]);
  });

  it('menu: Practice now, Show in Bible, Move to the other list, Remove', () => {
    const root = mount();
    const menu = openMenu(rowFor(root, 'John 3:16'), 'Actions for John 3:16');
    expect(buttons(menu).map(text)).toEqual(['Practice now', 'Open verse', 'Show in Bible', 'Move to Romans Road', 'Remove']);
    menuItem(menu, 'Practice now').click();
    expect(host.sessions).toEqual([2]);
    menuItem(menu, 'Show in Bible').click();
    expect(host.bible).toEqual([20]);
  });

  it('menu is keyboard operable: Escape closes and returns focus to the trigger', () => {
    const root = mount();
    const row = rowFor(root, 'John 3:16');
    const menu = openMenu(row, 'Actions for John 3:16');
    const trigger = row.querySelector<HTMLElement>('button[aria-label="Actions for John 3:16"]')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('moves a verse to another list', async () => {
    const root = mount();
    menuItem(openMenu(rowFor(root, 'John 3:16'), 'Actions for John 3:16'), 'Move to Romans Road').click();
    await settle();
    expect(host.requests).toContainEqual({ type: 'movePassage', passageId: 2, collectionId: 2 });
    expect(host.reloads).toBe(1);
  });

  it('has no move items with a single list', () => {
    const one = [LISTS[0]!];
    const root = mount({}, {}, [PASSAGES[0]!], one);
    const menu = openMenu(rowFor(root, 'Psalm 23'), 'Actions for Psalm 23');
    expect(buttons(menu).map(text)).toEqual(['Practice now', 'Open verse', 'Show in Bible', 'Remove']);
  });
});

describe('remove', () => {
  it('a new verse: short confirm, no history copy; Cancel removes nothing', async () => {
    const root = mount();
    menuItem(openMenu(rowFor(root, 'John 3:16'), 'Actions for John 3:16'), 'Remove').click();
    const dialog = document.querySelector('.sm-modal')!;
    expect(text(dialog)).toContain('Remove John 3:16?');
    expect(text(dialog)).toContain('It will be taken off your list.');
    expect(text(dialog)).not.toContain('7 days');
    byLabel(dialog, 'Cancel')!.click();
    await settle();
    expect(host.requests.some((r) => r.type === 'removePassage')).toBe(false);
  });

  it('a verse with history: the 7-day restore copy, then removes, announces and reloads', async () => {
    const root = mount();
    menuItem(openMenu(rowFor(root, 'Psalm 23'), 'Actions for Psalm 23'), 'Remove').click();
    const dialog = document.querySelector('.sm-modal')!;
    expect(text(dialog)).toContain('7 days');
    byLabel(dialog, 'Remove')!.click();
    await settle();
    expect(host.requests).toContainEqual({ type: 'removePassage', passageId: 1 });
    expect(host.navigations).toContainEqual({ type: 'passageRemoved', passageId: 1 });
    expect(host.announcements.join(' ')).toContain('Add it again within 7 days');
    expect(host.reloads).toBe(1);
    expect(document.querySelector('.sm-modal')).toBeNull();
  });
});



const refs = (root: Element) => rows(root).map((r) => text(r.querySelector('.sm-verse-ref')!));
const blocksOf = (row: Element) => Array.from(row.querySelectorAll<HTMLButtonElement>('.sm-block-btn'));
const squaresOf = (row: Element) => Array.from(row.querySelectorAll<HTMLElement>('.sm-act-sq'));
const square = (row: Element, rung: string) => row.querySelector<HTMLElement>(`.sm-act-sq[data-rung="${rung}"]`)!;
const headers = (root: Element) => Array.from(root.querySelectorAll('thead th')).map((th) => th.getAttribute('data-rung') ?? text(th));

describe('List picker', () => {
  it('is a native select on Home with All lists and each list with counts', () => {
    const root = mount();
    const select = root.querySelector('select.sm-list-picker') as HTMLSelectElement;
    expect(select.getAttribute('aria-label')).toBe('List');
    expect(Array.from(select.options).map((o) => text(o))).toEqual(['All lists', 'Default (2)', 'Romans Road (1)']);
    expect(select.value).toBe('all');
  });

  it('narrows the rows to one list and back, without any request or navigation', () => {
    const root = mount();
    const select = root.querySelector('select') as HTMLSelectElement;
    select.value = '2';
    select.dispatchEvent(new Event('change'));
    expect(refs(root)).toEqual(['Romans 3:23']);
    expect(headers(root)).not.toContain('List');
    select.value = 'all';
    select.dispatchEvent(new Event('change'));
    expect(rows(root)).toHaveLength(3);
    expect(host.requests).toEqual([]);
    expect(host.navigations).toEqual([]);
  });

  it('is absent with a single list and on a list page', () => {
    expect(mount({}, {}, [PASSAGES[0]!], [LISTS[0]!]).querySelector('select')).toBeNull();
    container.innerHTML = '';
    expect(mount({}, { listId: 2 }).querySelector('select')).toBeNull();
  });

  it('shows every list even when a focus is set', () => {
    expect(rows(mount({ scope: 2 }))).toHaveLength(3);
  });

  it('picker and filter combine', () => {
    const root = mount();
    const select = root.querySelector('select') as HTMLSelectElement;
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    typeFilter(root, 'o');
    expect(refs(root)).toEqual(['John 3:16']);
    typeFilter(root, 'romans');
    expect(rows(root)).toHaveLength(0);
    expect(text(root.querySelector('.sm-verses-none')!)).toContain('No verses match "romans".');
  });
});

function typeFilter(root: Element, value: string): HTMLInputElement {
  const input = root.querySelector<HTMLInputElement>('#sm-verses-filter')!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input;
}
const star = (row: Element) => row.querySelector<HTMLButtonElement>('button.sm-star')!;

describe('order', () => {
  it('sorts by need: due now first, then new', () => {
    expect(refs(mount())).toEqual(['Psalm 23', 'John 3:16', 'Romans 3:23']);
    container.innerHTML = '';
    expect(refs(mount({}, {}, [PASSAGES[1]!, PASSAGES[0]!, PASSAGES[2]!]))[0]).toBe('Psalm 23');
  });

  it('starred verses come first; each group is in by-need order', () => {
    const starredAt = (p: PassageView, at: number): PassageView => ({ ...p, passage: { ...p.passage, starredAt: at } });
    const out = orderVerses([PASSAGES[0]!, starredAt(PASSAGES[1]!, 100), starredAt(PASSAGES[2]!, 200)], NOW);
    const refsOut = out.map((x) => x.passage.reference);
    expect(refsOut.slice(0, 2).sort()).toEqual(['John 3:16', 'Romans 3:23']);
    expect(refsOut[2]).toBe('Psalm 23');
    const root = mount({}, {}, [PASSAGES[0]!, starredAt(PASSAGES[2]!, 5)]);
    expect(refs(root)).toEqual(['Romans 3:23', 'Psalm 23']);
  });
});

describe('star', () => {
  it('shows aria-pressed for the state', () => {
    const root = mount({}, {}, [PASSAGES[0]!, { ...PASSAGES[1]!, passage: { ...PASSAGES[1]!.passage, starredAt: 7 } }]);
    expect(star(rowFor(root, 'John 3:16')).getAttribute('aria-pressed')).toBe('true');
    expect(star(rowFor(root, 'Psalm 23')).getAttribute('aria-pressed')).toBe('false');
    expect(star(rowFor(root, 'Psalm 23')).getAttribute('aria-label')).toBe('Star Psalm 23');
  });

  it('toggles at once (patches the cache) and requests setPassageStarred', async () => {
    const root = mount();
    star(rowFor(root, 'Psalm 23')).click();
    expect(host.patched).toHaveLength(1);
    expect(host.patched[0]!.passage.starredAt).toBe(NOW);
    expect(host.requests).toEqual([{ type: 'setPassageStarred', passageId: 1, starred: true }]);
    await settle();
    expect(host.failures).toEqual([]);
  });

  it('unstars a starred verse', () => {
    const root = mount({}, {}, [{ ...PASSAGES[0]!, passage: { ...PASSAGES[0]!.passage, starredAt: 7 } }]);
    star(rowFor(root, 'Psalm 23')).click();
    expect(host.patched[0]!.passage.starredAt).toBeNull();
    expect(host.requests).toEqual([{ type: 'setPassageStarred', passageId: 1, starred: false }]);
  });

  it('puts the old verse back and reports when the request fails', async () => {
    host.handlers['setPassageStarred'] = () => ({ ok: false, error: 'nope' });
    const root = mount();
    star(rowFor(root, 'Psalm 23')).click();
    await settle();
    expect(host.patched).toHaveLength(2);
    expect(host.patched[1]).toBe(PASSAGES[0]);
    expect(host.failures).toEqual(['nope']);
  });
});

describe('filter', () => {
  it('without a host filter matches the reference text, ignoring case', () => {
    const root = mount();
    typeFilter(root, 'JOHN');
    expect(refs(root)).toEqual(['John 3:16']);
    typeFilter(root, '');
    expect(rows(root)).toHaveLength(3);
  });

  it('uses host.referenceFilter when there is one', () => {
    host.referenceFilter = (t: string) => (range) => t === 'ps' && range.startVerseId === 10; // Psalm 23 is id 1
    const root = mount();
    typeFilter(root, 'ps');
    expect(refs(root)).toEqual(['Psalm 23']);
    typeFilter(root, 'john');
    expect(rows(root)).toHaveLength(0);
  });

  it('textMatcher accepts everything for blank text', () => {
    expect(textMatcher(host, '   ')(PASSAGES[0]!)).toBe(true);
    expect(textMatcher(host, 'psalm')(PASSAGES[1]!)).toBe(false);
  });

  it('keeps the input element and its focus and caret while the table body is redrawn', () => {
    const root = mount();
    const input = root.querySelector<HTMLInputElement>('#sm-verses-filter')!;
    input.focus();
    input.value = 'jo';
    input.setSelectionRange(2, 2);
    const table = root.querySelector('table');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(root.querySelector('#sm-verses-filter')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(2);
    expect(root.querySelector('table')).not.toBe(table);
    expect(refs(root)).toEqual(['John 3:16']);
    input.value = 'joh';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(root.querySelector('#sm-verses-filter')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it('no match: a message and a + Add it button that opens the dialog with the typed text', () => {
    const root = mount();
    typeFilter(root, 'Jude 1');
    const none = root.querySelector('.sm-verses-none') as HTMLElement;
    expect(none.hidden).toBe(false);
    expect(text(none)).toContain('No verses match "Jude 1".');
    expect(root.querySelector('table')).toBeNull();
    expect((root.querySelector('.sm-block-legend') as HTMLElement).hidden).toBe(true);
    byLabel(none, '+ Add it')!.click();
    const opts = vi.mocked(openAddVerseDialog).mock.calls[0]![1] as any;
    expect(opts.reference).toBe('Jude 1');
  });
});

describe('table and squares', () => {
  it('is one kth-table with a header row: star, reference, list, one column per activity, next review, actions', () => {
    const root = mount();
    const table = root.querySelector('.kth-table-wrap > table.kth-table')!;
    expect(table).not.toBeNull();
    expect(headers(root)).toEqual(['Starred', 'Reference', 'List', 'ordering', 'blanks', 'firstletters', 'recite', 'Next review', 'Actions']);
    const blanks = root.querySelector('thead th[data-rung="blanks"]')!;
    expect(blanks.getAttribute('title')).toBe('Fill in the blanks');
    expect(text(blanks.querySelector('[aria-hidden="true"]')!)).toBe('Bl');
    expect(text(blanks.querySelector('.sm-sr-only')!)).toBe('Fill in the blanks');
    for (const r of rows(root)) expect(r.tagName).toBe('TR');
  });

  it('drops the List column for one list, and keeps every row on the same columns', () => {
    const root = mount({}, { listId: 2 });
    expect(headers(root)).not.toContain('List');
    expect(root.querySelector('.sm-verses-col-list')).toBeNull();
    container.innerHTML = '';
    const all = mount();
    for (const r of rows(all)) expect(squaresOf(r).map((q) => q.dataset.rung)).toEqual(['ordering', 'blanks', 'firstletters', 'recite']);
  });

  it('shows the list and next review in their own cells', () => {
    const row = rowFor(mount(), 'Psalm 23');
    expect(text(row.querySelector('.sm-verses-col-next')!)).toBe('Due today');
    expect(text(row.querySelector('.sm-verses-col-list')!)).toBe('Default');
    expect(row.querySelector('.sm-status')).toBeNull();
  });

  it('keeps each row to one line: nowrap cells, full reference and list name in titles, one actions button', () => {
    const row = rowFor(mount(), 'Psalm 23');
    const ref = row.querySelector<HTMLElement>('button.sm-verse-ref')!;
    expect(ref.title).toBe('Psalm 23');
    expect(ref.getAttribute('aria-label')).toBe('Open Psalm 23');
    expect(row.querySelector('.sm-verses-col-ref')!.hasAttribute('data-nowrap')).toBe(true);
    const list = row.querySelector('.sm-verses-col-list')!;
    expect(list.hasAttribute('data-nowrap')).toBe(true);
    expect(list.querySelector<HTMLElement>('.sm-verses-list-name')!.title).toBe('Default');
    expect(row.querySelector('.sm-verses-col-next')!.hasAttribute('data-nowrap')).toBe(true);
    const acts = row.querySelector('.sm-verses-col-acts')!;
    expect(acts.querySelectorAll('button')).toHaveLength(1);
    expect(acts.querySelector('button')!.getAttribute('aria-haspopup')).toBe('menu');
  });

  it('one tab stop per row; a square is named by its summary', () => {
    const row = rowFor(mount(), 'Psalm 23');
    expect(row.classList.contains('sm-blocks')).toBe(true);
    const blocks = blocksOf(row);
    expect(blocks.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    const blanks = square(row, 'blanks');
    expect(blanks.dataset.state).toBe('practicing');
    expect(text(blanks.querySelector('.sm-sr-only')!)).toBe('Fill in the blanks: 0 of 2 stages passed');
    expect(text(blanks.querySelector('.sm-block-glyph')!)).toBe('0/2');
  });

  it('draws a not-needed square (not a button) for a missing or inapplicable activity', () => {
    const row = rowFor(mount(), 'Psalm 23');
    const ordering = square(row, 'ordering');
    expect(ordering.dataset.state).toBe('notApplicable');
    expect(ordering.tagName).toBe('SPAN');
    expect(ordering.getAttribute('aria-label')).toContain('not needed');
    expect(blocksOf(row).some((b) => b.dataset.rung === 'ordering')).toBe(false);
    ordering.click();
    expect(host.sessions).toEqual([]);
  });

  it('a complete square shows a check and practises again', () => {
    const done = pv(5, 1, 'Done 1:1', [rung('blanks', { level: 4, attempts: 3, tiersPassed: 2 })]);
    const row = rowFor(mount({}, {}, [done], [LISTS[0]!]), 'Done 1:1');
    const blanks = square(row, 'blanks');
    expect(blanks.dataset.state).toBe('complete');
    expect(text(blanks.querySelector('.sm-block-glyph')!)).toBe('\u2713');
    blanks.click();
    expect(host.sessions).toEqual([5]);
  });

  it('has a legend with the four states', () => {
    const legend = mount().querySelector('.sm-block-legend')!;
    expect(Array.from(legend.querySelectorAll('li')).map((li) => text(li).replace(/[\u2013\u2713]|1\/3/g, '').trim())).toEqual([
      'Not started', 'Not needed', 'In progress', 'Finished',
    ]);
  });

  it('arrow keys, Home and End move between the blocks with a roving tab stop', () => {
    const blocks = blocksOf(rowFor(mount(), 'John 3:16'));
    const bar = blocks[0]!.closest('.sm-blocks')!;
    blocks[0]!.focus();
    blocks[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(blocks[1]);
    expect(blocks[1]!.tabIndex).toBe(0);
    expect(blocks[0]!.tabIndex).toBe(-1);
    blocks[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(blocks[blocks.length - 1]);
    blocks[blocks.length - 1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(blocks[0]);
    expect(bar.querySelectorAll('.sm-block-btn[tabindex="0"]')).toHaveLength(1);
  });

  it('clicking a block starts that activity', () => {
    const blocks = blocksOf(rowFor(mount(), 'John 3:16'));
    const calls: Array<[number, unknown]> = [];
    host.startSession = async (id: number, rung?: Rung) => { calls.push([id, rung]); };
    blocks.find((b) => b.dataset.rung === 'blanks')!.click();
    expect(calls).toEqual([[2, 'blanks']]);
  });

  it('hides the recite block while the speech probe is unknown', () => {
    const recite = pv(9, 1, 'Recite 1:1', [rung('blanks'), rung('recite')]);
    const speech = { state: 'unavailable', missingPermissions: [], engineLabel: '', onDevice: false, handsFree: false, unknown: true };
    const row = rowFor(mount({ speech } as never, {}, [recite], [LISTS[0]!]), 'Recite 1:1');
    expect(blocksOf(row).some((b) => b.dataset.rung === 'recite')).toBe(false);
    expect(headers(container)).not.toContain('recite');
    const row2 = rowFor(mount({}, {}, [recite], [LISTS[0]!]), 'Recite 1:1');
    expect(blocksOf(row2).some((b) => b.dataset.rung === 'recite')).toBe(true);
  });

  it('clicking the recite block starts a recite run', async () => {
    setReciteEnabledForTests(true);
    host.handlers['startRecite'] = () => ({ ok: true, data: { reciteId: 'r1', mode: 'tap' } });
    const recite = pv(9, 1, 'Recite 1:1', [rung('blanks'), rung('recite')]);
    const row = rowFor(mount({}, {}, [recite], [LISTS[0]!]), 'Recite 1:1');
    blocksOf(row).find((b) => b.dataset.rung === 'recite')!.click();
    await settle();
    expect(host.requests).toContainEqual({ type: 'startRecite', source: { kind: 'passage', passageId: 9 }, mode: 'tap' });
    expect(host.navigations).toContainEqual({ type: 'reciteStarted', reciteId: 'r1', mode: 'tap' });
    expect(host.sessions).toEqual([]);
  });

});

describe('adding and headings', () => {
  it('+ Add verse on Home opens the dialog with the picked list and goes Home highlighted', () => {
    const root = mount();
    const select = root.querySelector('select') as HTMLSelectElement;
    select.value = '2';
    select.dispatchEvent(new Event('change'));
    byLabel(root, '+ Add verse')!.click();
    const opts = vi.mocked(openAddVerseDialog).mock.calls[0]![1];
    expect(opts.listId).toBe(2);
    opts.onAdded({ id: 4, collectionId: 1 } as any);
    expect(host.navigations).toContainEqual({ type: 'goHome', highlight: 4 });
  });

  it('on a list page it adds to that list and goes back to the list highlighted', () => {
    const root = mount({}, { listId: 2 });
    byLabel(root, '+ Add verse')!.click();
    const opts = vi.mocked(openAddVerseDialog).mock.calls[0]![1];
    expect(opts.listId).toBe(2);
    opts.onAdded({ id: 4, collectionId: 2 } as any);
    expect(host.navigations).toContainEqual({ type: 'goList', id: 2, highlight: 4 });
  });

  it('headings and empty states differ for Home and a list page', () => {
    expect(text(mount().querySelector('h2')!)).toBe('All verses');
    container.innerHTML = '';
    expect(text(mount({}, { listId: 2 }).querySelector('h2')!)).toBe('Verses in this list');
    container.innerHTML = '';
    const empty = mount({}, {}, [], [LISTS[0]!]);
    expect(text(empty)).toContain('No verses yet.');
    expect(empty.querySelector('table')).toBeNull();
    container.innerHTML = '';
    const emptyList = mount({}, { listId: 2 }, [PASSAGES[0]!], LISTS);
    expect(text(emptyList)).toContain('No verses in this list yet.');
  });

  it('highlights a just-added verse with Practice now', () => {
    const row = rowFor(mount({}, { highlight: 2 }), 'John 3:16');
    expect(row.classList.contains('sm-verse-row-new')).toBe(true);
    expect(byLabel(row.querySelector('td:last-child')!, 'Practice now')).toBeDefined();
  });
});

describe('long lists', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => fresh(100 + i, 1, `Verse ${i + 1}:1`));

  it('paints the first rows at once and the rest in later frames, with row count and index', async () => {
    const root = mount({}, {}, many(300));
    const first = rows(root).length;
    expect(first).toBeLessThan(300);
    expect(root.querySelector('table')!.getAttribute('aria-rowcount')).toBe('301');
    expect(rows(root)[0]!.getAttribute('aria-rowindex')).toBe('2');
    for (let i = 0; i < 40 && rows(root).length < 300; i++) await new Promise((r) => setTimeout(r, 20));
    expect(rows(root).length).toBe(300);
    expect(rows(root)[299]!.getAttribute('aria-rowindex')).toBe('301');
  });

  it('shows a highlighted row far down in the first paint', () => {
    const root = mount({}, { highlight: 290 }, many(300));
    expect(root.querySelector('[data-passage-id="290"]')).not.toBeNull();
  });

  it('stops filling a list that was replaced', async () => {
    const root = mount({}, {}, many(300));
    const before = rows(root).length;
    await new Promise((r) => setTimeout(r, 40)); // let the first frame see it attached
    root.remove();
    await new Promise((r) => setTimeout(r, 300));
    expect(rows(root).length).toBeLessThan(300);
    expect(rows(root).length).toBeGreaterThanOrEqual(before);
  });

  it('delegated block clicks start the session', () => {
    const root = mount();
    (rowFor(root, 'John 3:16').querySelector('.sm-block-btn') as HTMLElement).click();
    expect(host.sessions.length + host.navigations.length).toBeGreaterThan(0);
  });
});
