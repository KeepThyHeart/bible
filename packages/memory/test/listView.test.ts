/**
 * @vitest-environment jsdom
 *
 * A list's page (task 0287): Start card for this list, ring and counts, verses section.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ListSummary, PanelReply, PanelRequest, PassageView, PlanView, RequestMap } from '../src/core/types';
import type { PanelHost } from '../src/ui/host';
import type { Flow, NavAction } from '../src/ui/state';
import { WordMeasurer } from '../src/ui/measure';
import { renderListPage } from '../src/ui/listView';
import { resetRunState } from '../src/ui/runState';
import { DAY, HOUR, makePassageView, makePlan, makeRung, NOW } from './helpers/planFactory';

const LISTS: ListSummary[] = [
  { id: 1, name: 'Default', passageCount: 1, verseCount: 1 },
  { id: 2, name: 'Romans', passageCount: 4, verseCount: 5 },
  { id: 3, name: 'Old', passageCount: 1, verseCount: 1, pausedAt: NOW - DAY },
];
const learned = (id: number, c: number, ref: string, verseCount = 1): PassageView => ({
  ...makePassageView({
    id, collectionId: c, reference: ref, verseCount,
    rungs: [makeRung('blanks', { attempts: 4, level: 5, dueAt: NOW + 5 * DAY, lastPractisedAt: NOW - 3 * DAY, firstPractisedAt: NOW - 30 * DAY })],
  }),
  wellLearned: true,
});
const learning = (id: number, c: number, ref: string) =>
  makePassageView({
    id, collectionId: c, reference: ref,
    rungs: [makeRung('blanks', { attempts: 2, level: 2, dueAt: NOW - HOUR, lastPractisedAt: NOW - 5 * DAY, firstPractisedAt: NOW - 9 * DAY })],
  });
const fresh = (id: number, c: number, ref: string) => makePassageView({ id, collectionId: c, reference: ref });

const PASSAGES = () => [
  fresh(1, 1, 'Psalm 23'),
  learned(2, 2, 'Romans 8:28-30', 3),
  learning(3, 2, 'Romans 3:23'),
  fresh(4, 2, 'Romans 5:8'),
  learned(5, 2, 'Romans 1:16'),
  learning(6, 3, 'Acts 2:1'),
];
const plan = (): PlanView => makePlan({ lists: LISTS, passages: PASSAGES() }) as PlanView;

class Host implements PanelHost {
  requests: PanelRequest[] = [];
  navigations: NavAction[] = [];
  flows: Flow[] = [];
  activeReference: string | null = null;
  readonly measurer = new WordMeasurer(document);
  now() { return NOW; }
  request<R extends PanelRequest>(request: R): Promise<PanelReply<RequestMap[R['type']]>> {
    this.requests.push(request);
    return Promise.resolve({ ok: true, data: {} } as PanelReply<RequestMap[R['type']]>);
  }
  go(a: NavAction) { this.navigations.push(a); }
  reload() {}
  async startSession() {}
  async startFlow(f: Flow) { this.flows.push(f); return true; }
  openInBible() {}
  announce() {}
}

let host: Host;
let container: HTMLElement;
beforeEach(() => { host = new Host(); container = document.createElement('div'); document.body.appendChild(container); });
afterEach(() => { resetRunState(); container.remove(); });

const text = (n: Element) => (n.textContent ?? '').replace(/\s+/g, ' ').trim();
function mount(listId: number, extras: { highlight?: number } = {}) {
  const p = plan();
  const root = renderListPage(host, p, p.lists.find((l) => l.id === listId)!, extras);
  container.appendChild(root);
  return root;
}

describe('list page', () => {
  it('has the Start card for just this list', () => {
    const root = mount(2);
    expect(text(root.querySelector('.sm-start-title')!)).toBe('Start practicing');
    expect(text(root.querySelector('.sm-start-line')!)).toBe('1 verse to review, 1 new today');
    root.querySelector<HTMLButtonElement>('.sm-start-btn')!.click();
    expect(host.flows[0]).toMatchObject({ kind: 'run', list: 2 });
  });

  it('shows a ring with the learned percent, rounded down, and no success tone before 100', () => {
    const ring = mount(2).querySelector('.kth-progress-ring')!;
    // 4 of 6 verses learned (3 + 1 of 6 verses: 3 learned in the range, 1 single) is 4/6 -> 66.
    expect(ring.getAttribute('aria-valuenow')).toBe('66');
    expect(ring.getAttribute('aria-label')).toBe('Romans: progress');
    expect(ring.getAttribute('data-tone')).not.toBe('success');
  });

  it('the counts split verses into learned, learning and not started', () => {
    const counts = Array.from(mount(2).querySelectorAll('.sm-listhero-counts li')).map(text);
    expect(counts).toEqual(['4learned', '1learning', '1not started']);
  });

  it('a list with nothing learned has 0 percent', () => {
    expect(mount(1).querySelector('.kth-progress-ring')!.getAttribute('aria-valuenow')).toBe('0');
  });

  it('has the verses section for the list only: no picker and no List column', () => {
    const root = mount(2);
    const verses = root.querySelector('.sm-verses')!;
    expect(text(verses.querySelector('h2')!)).toBe('Verses in this list');
    expect(verses.querySelector('select')).toBeNull();
    expect(verses.querySelector('.sm-verses-col-list')).toBeNull();
    const refs = Array.from(verses.querySelectorAll('.sm-verse-row .sm-verse-ref')).map(text).sort();
    expect(refs).toEqual(['Romans 1:16', 'Romans 3:23', 'Romans 5:8', 'Romans 8:28-30']);
  });

  it('passes the highlight on to the table', () => {
    expect(mount(2, { highlight: 4 }).querySelector('[data-passage-id="4"]')!.classList.contains('sm-verse-row-new')).toBe(true);
  });

  it('a paused list says so, and can still be practiced', () => {
    const root = mount(3);
    expect(text(root.querySelector('.sm-listpage-paused')!)).toContain('This list is paused.');
    expect(text(root.querySelector('.sm-start-line')!)).toBe('1 verse to review');
    expect((root.querySelector('.sm-start-btn') as HTMLButtonElement).disabled).toBe(false);
  });

  it('an active list has no paused note', () => {
    expect(mount(1).querySelector('.sm-listpage-paused')).toBeNull();
  });
});
