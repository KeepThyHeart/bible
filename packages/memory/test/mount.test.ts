// @vitest-environment jsdom
/**
 * `mountMemoryUi` / `requestVia`: the shell that replaced the extension's
 * panel.ts. Driven with a fake `MemoryApi` and a fake `subscribe`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MemoryApi, MemoryPush } from '../src/core/api';
import type { PlanView } from '../src/core/types';
import { mountMemoryUi, requestVia } from '../src/ui/mount';

// practiceView is edited in a separate change; mount only needs its constructor shape.
const practiceRef = vi.hoisted(() => ({ host: null as { go(a: unknown): void } | null }));
vi.mock('../src/ui/practiceView', () => ({
  PracticeView: class {
    root = document.createElement('div');
    constructor(host: { go(a: unknown): void }) { practiceRef.host = host; }
    mount(parent: HTMLElement) { parent.appendChild(this.root); }
    destroy() { this.root.remove(); }
  },
}));

// Home is tested on its own; here it only has to render a heading and show what it was given
// (`plan` is the Practice-focus plan it is handed).
const todayButtons = { id: false, passage: false };
const todayCalls: Array<{ plan: PlanView; extras: any }> = [];
vi.mock('../src/ui/todayView', () => ({
  renderToday: () => {
    const s = document.createElement('section');
    const h = document.createElement('h2');
    h.textContent = 'Practice';
    s.appendChild(h);
    return s;
  },
}));
vi.mock('../src/ui/homeView', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/ui/homeView')>()),
  optionsMenu: () => {
    const b = document.createElement('button');
    b.textContent = 'Options';
    return b;
  },
  renderHome: (host: { go(a: unknown): void }, plan: PlanView, extras: unknown) => {
    todayCalls.push({ plan, extras });
    const s = document.createElement('section');
    const h = document.createElement('h2');
    h.textContent = 'Home';
    s.appendChild(h);
    // One list card, as the real Home draws it: the name button opens the list page.
    const card = document.createElement('li');
    card.className = 'sm-listcard';
    card.setAttribute('data-list-id', '1');
    const name = document.createElement('button');
    name.className = 'sm-listcard-name';
    name.textContent = 'Default';
    name.addEventListener('click', () => host.go({ type: 'goList', id: 1 }));
    card.appendChild(name);
    s.appendChild(card);
    if (todayButtons.id) {
      const b = document.createElement('button');
      b.id = 'keep-me';
      s.appendChild(b);
    }
    if (todayButtons.passage) {
      const row = document.createElement('li');
      row.setAttribute('data-passage-id', '7');
      row.appendChild(document.createElement('button'));
      s.appendChild(row);
    }
    return s;
  },
}));

const plan = (name = 'Genesis'): PlanView =>
  ({
    cardsWaiting: 0,
    collectionId: 1,
    collectionName: name,
    lists: [{ id: 1, name: 'Default', passageCount: 0, verseCount: 0 }],
    scope: 'all',
    sortOrder: 'bible',
    passages: [],
    totalDue: 0,
    defaultAnswerMode: 'firstLetter',
    speech: { state: 'ready', missingPermissions: [], engineLabel: 'Whisper', onDevice: true, handsFree: true },
    reciteDueCount: 0,
  }) as unknown as PlanView;

function fakeBus() {
  const listeners = new Set<(p: MemoryPush) => void>();
  return {
    listeners,
    subscribe(l: (p: MemoryPush) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    emit(p: MemoryPush) {
      for (const l of [...listeners]) l(p);
    },
  };
}

function fakeApi(over: Record<string, unknown> = {}) {
  const api = {
    getReciteState: vi.fn(async () => null),
    consumeLaunchIntent: vi.fn(async () => ({ showCard: false })),
    getPlan: vi.fn(async () => plan()),
    getImportStatus: vi.fn(async () => null),
    getCardStack: vi.fn(async () => ({ cards: [], waitingCount: 0 })),
    navigateTo: vi.fn(async () => undefined),
    ...over,
  };
  return api as unknown as MemoryApi & typeof api;
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

let containers: HTMLElement[] = [];
function makeContainer(): HTMLElement {
  const c = document.createElement('div');
  document.body.appendChild(c);
  containers.push(c);
  return c;
}
afterEach(() => {
  todayCalls.length = 0;
  todayButtons.id = false;
  todayButtons.passage = false;
  containers.forEach((c) => c.remove());
  containers = [];
  vi.useRealTimers();
});

describe('requestVia', () => {
  it('calls api[type] with the request minus type, and wraps the result', async () => {
    const api = fakeApi({ getPassageView: vi.fn(async () => 'pv') });
    const r = await requestVia(api, { type: 'getPassageView', passageId: 4 });
    expect(r).toEqual({ ok: true, data: 'pv' });
    expect((api as any).getPassageView).toHaveBeenCalledWith({ passageId: 4 });
  });

  it('passes no argument for a request with no other fields', async () => {
    const api = fakeApi();
    await requestVia(api, { type: 'getPlan' });
    expect(api.getPlan).toHaveBeenCalledWith();
  });

  it('maps a rejection to { ok: false } and never rejects', async () => {
    const api = fakeApi({ getPlan: vi.fn(async () => { throw new Error('nope'); }) });
    await expect(requestVia(api, { type: 'getPlan' })).resolves.toEqual({ ok: false, error: 'nope' });
  });

  it('maps a missing method to { ok: false }', async () => {
    const r = await requestVia({} as MemoryApi, { type: 'getPlan' });
    expect(r.ok).toBe(false);
  });
});

describe('mountMemoryUi', () => {
  it('draws the shell at once and does not wait on a getReciteState that never answers', async () => {
    vi.useFakeTimers();
    const c = makeContainer();
    const api = fakeApi({ getReciteState: vi.fn(() => new Promise(() => undefined)) });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    expect(c.querySelector('.sm-main h1')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1600);
    for (let i = 0; i < 30; i++) await Promise.resolve();
    expect(c.querySelector('.sm-main h2')).not.toBeNull();
  });

  it('sends refreshSpeech after Home renders', async () => {
    vi.useFakeTimers();
    const c = makeContainer();
    const refreshSpeech = vi.fn(async () => ({}));
    const api = fakeApi({ refreshSpeech });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(1000);
    for (let i = 0; i < 30; i++) await Promise.resolve();
    expect(refreshSpeech.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('builds the shell markup and renders the plan', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    mountMemoryUi(c, { api: fakeApi(), subscribe: bus.subscribe });
    expect(c.classList.contains('sm-app')).toBe(true);
    expect(c.querySelector('div.sm-main')).not.toBeNull();
    const status = c.querySelector('.sm-status')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    await flush();
    expect(c.querySelector('.sm-main h1')).not.toBeNull();
    expect(c.querySelector('.sm-main h2')!.textContent).toBe('Home');
  });

  it('dispose unsubscribes and empties the container', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    const handle = mountMemoryUi(c, { api: fakeApi(), subscribe: bus.subscribe });
    await flush();
    expect(bus.listeners.size).toBe(1);
    handle.dispose();
    expect(bus.listeners.size).toBe(0);
    expect(c.childNodes.length).toBe(0);
    handle.dispose(); // idempotent
  });

  it('dispose clears the status timer and ignores late work', async () => {
    vi.useFakeTimers();
    const c = makeContainer();
    const bus = fakeBus();
    const handle = mountMemoryUi(c, { api: fakeApi(), subscribe: bus.subscribe });
    bus.emit({ type: 'notice', message: 'hi' });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    handle.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('two mounts are independent', async () => {
    const a = makeContainer();
    const b = makeContainer();
    const busA = fakeBus();
    const busB = fakeBus();
    const apiA = fakeApi({ getPlan: vi.fn(async () => plan('Alpha')) });
    const apiB = fakeApi({ getPlan: vi.fn(async () => plan('Beta')) });
    const ha = mountMemoryUi(a, { api: apiA, subscribe: busA.subscribe });
    mountMemoryUi(b, { api: apiB, subscribe: busB.subscribe });
    await flush();

    busA.emit({ type: 'notice', message: 'only A' });
    expect(a.querySelector('.sm-status')!.textContent).toBe('only A');
    expect(b.querySelector('.sm-status')!.textContent).toBe('');

    ha.dispose();
    expect(a.childNodes.length).toBe(0);
    expect(b.querySelector('.sm-main h1')).not.toBeNull();
    expect(busB.listeners.size).toBe(1);
  });

  it('shows a notice push in the status line, then clears it', async () => {
    vi.useFakeTimers();
    const c = makeContainer();
    const bus = fakeBus();
    mountMemoryUi(c, { api: fakeApi(), subscribe: bus.subscribe });
    bus.emit({ type: 'notice', message: 'Nothing is due.' });
    const status = c.querySelector('.sm-status')!;
    expect(status.textContent).toBe('Nothing is due.');
    vi.advanceTimersByTime(6001);
    expect(status.textContent).toBe('');
  });

  it('ignores a status push', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    mountMemoryUi(c, { api: fakeApi(), subscribe: bus.subscribe });
    await flush();
    bus.emit({ type: 'status', status: { due: 2, waiting: 1 } });
    expect(c.querySelector('.sm-status')!.textContent).toBe('');
  });

  it('initialView card opens the card stack first', async () => {
    const c = makeContainer();
    const api = fakeApi();
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe, initialView: 'card' });
    await flush();
    expect(api.getCardStack).toHaveBeenCalled();
    expect(api.getPlan).not.toHaveBeenCalled();
  });

  it('showCards and a showCard push open the card stack', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    const api = fakeApi();
    const handle = mountMemoryUi(c, { api, subscribe: bus.subscribe });
    await flush();
    handle.showCards();
    await flush();
    expect(api.getCardStack).toHaveBeenCalledTimes(1);
    bus.emit({ type: 'planChanged' });
    handle.dispose();
  });

  it('a showCard push goes to the card stack', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    const api = fakeApi();
    mountMemoryUi(c, { api, subscribe: bus.subscribe });
    await flush();
    bus.emit({ type: 'showCard', key: null });
    await flush();
    expect(api.getCardStack).toHaveBeenCalledTimes(1);
  });

  it('a launch intent for a card opens the card stack', async () => {
    const c = makeContainer();
    const api = fakeApi({ consumeLaunchIntent: vi.fn(async () => ({ showCard: true })) });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    expect(api.getCardStack).toHaveBeenCalledTimes(1);
  });

  it('setActiveReference retargets an empty add field inside this container only', async () => {
    const a = makeContainer();
    const b = makeContainer();
    const ha = mountMemoryUi(a, { api: fakeApi(), subscribe: fakeBus().subscribe });
    mountMemoryUi(b, { api: fakeApi(), subscribe: fakeBus().subscribe });
    await flush();
    for (const c of [a, b]) {
      const input = document.createElement('input');
      input.id = 'sm-add-reference';
      c.appendChild(input);
    }
    ha.setActiveReference('John 3:16');
    expect((a.querySelector('[id="sm-add-reference"]') as HTMLInputElement).placeholder).toBe('John 3:16');
    expect((b.querySelector('[id="sm-add-reference"]') as HTMLInputElement).placeholder).toBe('');
  });

  it('a failing plan request shows an error banner rather than throwing', async () => {
    const c = makeContainer();
    const api = fakeApi({ getPlan: vi.fn(async () => { throw new Error('boom'); }) });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    expect(c.textContent).toContain('boom');
  });
});

describe('mountMemoryUi same-screen refresh', () => {
  it('restores focus to the element with the same id after a reload', async () => {
    todayButtons.id = true;
    const c = makeContainer();
    const bus = fakeBus();
    mountMemoryUi(c, { api: fakeApi(), subscribe: bus.subscribe });
    await flush();
    c.querySelector<HTMLElement>('#keep-me')!.focus();
    bus.emit({ type: 'planChanged' } as MemoryPush);
    await flush();
    expect(document.activeElement?.id).toBe('keep-me');
  });

  it('restores focus within a row with the same data-passage-id', async () => {
    todayButtons.passage = true;
    const c = makeContainer();
    const bus = fakeBus();
    mountMemoryUi(c, { api: fakeApi(), subscribe: bus.subscribe });
    await flush();
    c.querySelector<HTMLElement>('[data-passage-id="7"] button')!.focus();
    bus.emit({ type: 'planChanged' } as MemoryPush);
    await flush();
    expect(document.activeElement?.closest('[data-passage-id]')?.getAttribute('data-passage-id')).toBe('7');
  });

  it('falls back to the screen heading when the focused element is gone', async () => {
    todayButtons.id = true;
    const c = makeContainer();
    const bus = fakeBus();
    mountMemoryUi(c, { api: fakeApi(), subscribe: bus.subscribe });
    await flush();
    c.querySelector<HTMLElement>('#keep-me')!.focus();
    todayButtons.id = false;
    bus.emit({ type: 'planChanged' } as MemoryPush);
    await flush();
    expect(document.activeElement).toBe(c.querySelector('h1'));
  });
});

describe('mountMemoryUi home extras', () => {
  it('asks for no analytics', async () => {
    const c = makeContainer();
    const getAnalytics = vi.fn(async () => ({ streakDays: 12 }));
    const api = fakeApi({ getAnalytics });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    const last = todayCalls[todayCalls.length - 1]!;
    expect(last.extras.startedToday).toBeUndefined();
    expect(getAnalytics).not.toHaveBeenCalled();
  });

  it('shows the error when the first load fails, with the shell already drawn', async () => {
    const c = makeContainer();
    const api = fakeApi({ getPlan: vi.fn(async () => { throw new Error('offline'); }) });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    expect(c.textContent).toContain('offline');
    expect(todayCalls).toHaveLength(0);
  });

  it('draws the shell busy before the first load lands, then the screen', async () => {
    const c = makeContainer();
    let release!: (p: PlanView) => void;
    const api = fakeApi({ getPlan: vi.fn(() => new Promise<PlanView>((r) => { release = r; })) });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    expect(c.querySelector('.sm-shell-panel')!.getAttribute('aria-busy')).toBe('true');
    release(plan());
    await flush();
    expect(c.querySelector('.sm-shell-panel')!.hasAttribute('aria-busy')).toBe(false);
    expect(c.querySelector('.sm-shell-panel h2')!.textContent).toBe('Home');
  });

  it('opening a list and going back after the first load sends no request', async () => {
    const c = makeContainer();
    const api = fakeApi();
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    const calls = api.getPlan.mock.calls.length;
    c.querySelector<HTMLElement>('.sm-listcard-name')!.click();
    await flush();
    c.querySelector<HTMLElement>('.sm-shell-back')!.click();
    await flush();
    expect(api.getPlan.mock.calls.length).toBe(calls);
  });

  it('the Settings dialog opens from the cache: no plan request, no Lists section', async () => {
    const c = makeContainer();
    const api = fakeApi({
      getSettings: vi.fn(async () => ({ defaultAnswerMode: 'firstLetter' })),
      getPushSettings: vi.fn(async () => { throw new Error('x'); }),
    });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    const calls = api.getPlan.mock.calls.length;
    c.querySelector<HTMLElement>('.sm-shell-settings')!.click();
    await flush();
    const dialog = c.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('.sm-settings-dialog')).not.toBeNull();
    expect(dialog.querySelector('.sm-lists')).toBeNull();
    expect(api.getPlan.mock.calls.length).toBe(calls);
  });

  it('cardsWaitingChanged patches the cached count without a request', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    const api = fakeApi();
    mountMemoryUi(c, { api, subscribe: bus.subscribe });
    await flush();
    const calls = api.getPlan.mock.calls.length;
    bus.emit({ type: 'cardsWaitingChanged', count: 4 } as MemoryPush);
    await flush();
    expect(todayCalls[todayCalls.length - 1]!.extras.reminders).toEqual({ waiting: 4 });
    expect(api.getPlan.mock.calls.length).toBe(calls);
  });

  it('a plan push while on Settings does not rebuild it', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    let version = 1;
    const api = fakeApi({
      getPlan: vi.fn(async () => ({ ...plan(), epoch: 'e', version })),
      getSettings: vi.fn(async () => ({ defaultAnswerMode: 'firstLetter' })),
      getPushSettings: vi.fn(async () => { throw new Error('x'); }),
      getImportStatus: vi.fn(async () => null),
    });
    mountMemoryUi(c, { api, subscribe: bus.subscribe });
    await flush();
    c.querySelector<HTMLElement>('.sm-shell-settings')!.click();
    await flush();
    const box = c.querySelector<HTMLInputElement>('[role="dialog"] .sm-settings-dialog input[type="checkbox"]')!;
    expect(box).not.toBeNull();
    box.setAttribute('data-keep', '1');
    version = 2;
    bus.emit({ type: 'planChanged', epoch: 'e', version: 2 } as MemoryPush);
    await flush();
    expect(c.querySelector('input[data-keep="1"]')).toBe(box);
  });

  it('a planChanged push with a newer version refreshes the cache once', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    const api = fakeApi({ getPlan: vi.fn(async () => ({ ...plan(), epoch: 'e', version: 1 })) });
    mountMemoryUi(c, { api, subscribe: bus.subscribe });
    await flush();
    const calls = api.getPlan.mock.calls.length;
    bus.emit({ type: 'planChanged', epoch: 'e', version: 1 } as MemoryPush);
    await flush();
    expect(api.getPlan.mock.calls.length).toBe(calls);
    bus.emit({ type: 'planChanged', epoch: 'e', version: 2 } as MemoryPush);
    await flush();
    expect(api.getPlan.mock.calls.length).toBe(calls + 1);
  });
});

describe('mountMemoryUi shell', () => {
  it('wraps Home in the shared app page: one h1, a Settings button, no tablist', async () => {
    const c = makeContainer();
    mountMemoryUi(c, { api: fakeApi(), subscribe: fakeBus().subscribe });
    await flush();
    expect(c.querySelector('.kth-app-page .kth-app-page__column')).not.toBeNull();
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    expect(c.querySelector('h1')!.textContent).toBe('Memory');
    expect(c.querySelector('.kth-app-page__header .sm-shell-settings')!.textContent).toBe('Settings');
    expect(c.querySelector('[role="tablist"], [role="tab"], [role="tabpanel"]')).toBeNull();
    expect(c.querySelector('.sm-shell-panel h2')).not.toBeNull();
  });

  it('puts the host title and actions in the title row', async () => {
    const c = makeContainer();
    const onClick = vi.fn();
    mountMemoryUi(c, { api: fakeApi(), subscribe: fakeBus().subscribe, title: 'Scripture Memory', actions: [{ label: 'Back to Study', onClick }] });
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Scripture Memory');
    [...c.querySelectorAll<HTMLElement>('.kth-app-page__actions button')].find((b) => b.textContent === 'Back to Study')!.click();
    expect(onClick).toHaveBeenCalled();
  });

  it('clicking Settings is not a navigation; a session from a list page returns to that page', async () => {
    const c = makeContainer();
    const endSession = vi.fn(async () => ({}));
    const startSession = vi.fn(async () => ({ sessionId: 's1', passageId: 4, rung: 'blanks' }));
    const api = fakeApi({ startSession, endSession, getSettings: vi.fn(async () => ({ defaultAnswerMode: 'firstLetter' })), getPushSettings: vi.fn(async () => { throw new Error('x'); }) });
    const handle = mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    c.querySelector<HTMLElement>('.sm-listcard-name')!.click();
    await flush();
    handle.practice(4);
    await flush();
    expect(c.querySelector('.sm-shell-panel .sm-practice-holder')).not.toBeNull();
    c.querySelector<HTMLElement>('.sm-shell-settings')!.click();
    await flush();
    expect(endSession).not.toHaveBeenCalled();
    expect(c.querySelector('.sm-practice-holder')).not.toBeNull();
    c.querySelector<HTMLElement>('[role="dialog"]')?.remove();
    // Finishing the session returns to the list page it started from.
    practiceRef.host!.go({ type: 'sessionEnded' });
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Default');
    expect(endSession).not.toHaveBeenCalled();
  });

  it('leaving practice by any other navigation ends the core session and refreshes', async () => {
    const c = makeContainer();
    const endSession = vi.fn(async () => ({}));
    const startSession = vi.fn(async () => ({ sessionId: 's1', passageId: 4, rung: 'blanks' }));
    const api = fakeApi({ startSession, endSession });
    const handle = mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    handle.practice(4);
    await flush();
    const plans = api.getPlan.mock.calls.length;
    practiceRef.host!.go({ type: 'goHome' });
    await flush();
    expect(endSession).toHaveBeenCalledWith({ sessionId: 's1' });
    expect(c.querySelector('.sm-practice-holder')).toBeNull();
    expect(api.getPlan.mock.calls.length).toBeGreaterThan(plans);
  });

  it('hands Home the plan, the reminder count and the just-added verse', async () => {
    const c = makeContainer();
    const api = fakeApi({ getPlan: vi.fn(async () => ({ ...plan(), cardsWaiting: 3 })) });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe, justAdded: { passageId: 5, reference: 'John 3:16' } });
    await flush();
    const last = todayCalls[todayCalls.length - 1]!;
    expect(last.extras.reminders).toEqual({ waiting: 3 });
    expect(last.extras.justAdded).toEqual({ passageId: 5, reference: 'John 3:16' });
  });

  it('moves focus to the h1 on a new screen', async () => {
    const c = makeContainer();
    mountMemoryUi(c, { api: fakeApi(), subscribe: fakeBus().subscribe });
    await flush();
    expect(document.activeElement).toBe(c.querySelector('h1'));
    c.querySelector<HTMLElement>('.sm-listcard-name')!.click();
    await flush();
    expect(document.activeElement).toBe(c.querySelector('h1'));
  });

  it('settings reads the cached all-lists plan (no plan request)', async () => {
    const c = makeContainer();
    const api = fakeApi({
      getSettings: vi.fn(async () => ({ defaultAnswerMode: 'firstLetter' })),
      getPushSettings: vi.fn(async () => { throw new Error('x'); }),
    });
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    api.getPlan.mockClear();
    c.querySelector<HTMLElement>('.sm-shell-settings')!.click();
    await flush();
    expect(api.getPlan.mock.calls).toEqual([]);
    expect(c.querySelector('[role="dialog"] .sm-settings-dialog')).not.toBeNull();
  });

  it('a list card opens its page; Back to all lists returns Home with focus on the card', async () => {
    const c = makeContainer();
    mountMemoryUi(c, { api: fakeApi(), subscribe: fakeBus().subscribe });
    await flush();
    c.querySelector<HTMLElement>('.sm-listcard-name')!.click();
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Default');
    expect(c.querySelector('nav.sm-shell-crumbs')).not.toBeNull();
    const back = c.querySelector<HTMLElement>('.sm-shell-back')!;
    expect(back.textContent).toContain('Back to all lists');
    back.click();
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Memory');
    expect(document.activeElement).toBe(c.querySelector('[data-list-id="1"] .sm-listcard-name'));
  });

  it('Escape on a list page returns Home, but not while a menu panel is open', async () => {
    const c = makeContainer();
    mountMemoryUi(c, { api: fakeApi(), subscribe: fakeBus().subscribe });
    await flush();
    c.querySelector<HTMLElement>('.sm-listcard-name')!.click();
    await flush();
    const panel = document.createElement('div');
    panel.className = 'sm-dd-panel';
    c.appendChild(panel);
    c.querySelector('.sm-shell-panel')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Default');
    panel.remove();
    c.querySelector('.sm-shell-panel')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Memory');
  });

  it('a plan without the open list sends its page back to Home', async () => {
    const c = makeContainer();
    const bus = fakeBus();
    let version = 1;
    let gone = false;
    const api = fakeApi({
      getPlan: vi.fn(async () => ({ ...plan(), epoch: 'e', version, ...(gone ? { lists: [{ id: 2, name: 'Other', passageCount: 0, verseCount: 0 }] } : {}) })),
    });
    mountMemoryUi(c, { api, subscribe: bus.subscribe });
    await flush();
    c.querySelector<HTMLElement>('.sm-listcard-name')!.click();
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Default');
    gone = true;
    version = 2;
    bus.emit({ type: 'planChanged', epoch: 'e', version: 2 } as MemoryPush);
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Memory');
    expect(c.querySelector('nav.sm-shell-crumbs')).toBeNull();
  });

  it('has no chip when focus is all lists', async () => {
    const c = makeContainer();
    mountMemoryUi(c, { api: fakeApi(), subscribe: fakeBus().subscribe });
    await flush();
    expect(c.querySelector('.sm-shell-chip')).toBeNull();
  });

  it("accepts initialView 'plan' as Home", async () => {
    const c = makeContainer();
    const api = fakeApi();
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe, initialView: 'plan' });
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Memory');
    expect(c.querySelector('.sm-shell-panel h2')!.textContent).toBe('Home');
  });

  it('offerPractice redraws Home with the offer row data', async () => {
    const c = makeContainer();
    const handle = mountMemoryUi(c, { api: fakeApi(), subscribe: fakeBus().subscribe });
    await flush();
    handle.offerPractice({ passageId: 9, reference: 'Psalm 23' });
    await flush();
    expect(todayCalls[todayCalls.length - 1]!.extras.justAdded).toEqual({ passageId: 9, reference: 'Psalm 23' });
  });

  it('practice(id) starts that verse', async () => {
    const c = makeContainer();
    const startSession = vi.fn(async () => { throw new Error('no session'); });
    const api = fakeApi({ startSession });
    const handle = mountMemoryUi(c, { api, subscribe: fakeBus().subscribe });
    await flush();
    handle.practice(12);
    await flush();
    expect(startSession).toHaveBeenCalledWith({ passageId: 12 });
    expect(c.querySelector('.sm-status')!.textContent).toBe('no session');
  });

  it('initialPractice starts the verse at mount', async () => {
    const c = makeContainer();
    const startSession = vi.fn(async () => { throw new Error('no session'); });
    mountMemoryUi(c, { api: fakeApi({ startSession }), subscribe: fakeBus().subscribe, initialPractice: 4 });
    await flush();
    expect(startSession).toHaveBeenCalledWith({ passageId: 4 });
    // The start failed, so Home still appears.
    expect(c.querySelector('.sm-shell-settings')).not.toBeNull();
  });

  it('re-renders Home when the local day changes (focus event), not before', async () => {
    let t = new Date(2026, 10, 10, 12, 0, 0).getTime();
    const c = makeContainer();
    const api = fakeApi();
    mountMemoryUi(c, { api, subscribe: fakeBus().subscribe, now: () => t });
    await flush();
    const calls = api.getPlan.mock.calls.length;
    // Focus revalidates the cache (one throttled request) but the day has not changed.
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(api.getPlan.mock.calls.length).toBe(calls + 1);
    const draws = todayCalls.length;
    t = new Date(2026, 10, 11, 0, 5, 0).getTime();
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(todayCalls.length).toBeGreaterThan(draws);
  });

  it('re-renders at midnight on the timer, and dispose clears it', async () => {
    vi.useFakeTimers();
    let t = new Date(2026, 10, 10, 23, 59, 0).getTime();
    const c = makeContainer();
    const api = fakeApi();
    const handle = mountMemoryUi(c, { api, subscribe: fakeBus().subscribe, now: () => t });
    await vi.advanceTimersByTimeAsync(10);
    const draws = todayCalls.length;
    t = new Date(2026, 10, 11, 0, 0, 1).getTime();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(todayCalls.length).toBeGreaterThan(draws);
    handle.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('ui css scoping', () => {
  const uiDir = resolve(__dirname, '../src/ui');
  // addDialog.css is the one deliberately unscoped sheet: the dialog also opens from the reader, outside
  // `.sm-app`, so it carries its own tokens under `.sm-add-dialog*` (checked below).
  const files = [
    'memory.css',
    ...readdirSync(resolve(uiDir, 'styles'))
      .filter((f) => f.endsWith('.css') && f !== 'addDialog.css')
      .map((f) => `styles/${f}`),
  ];
  const css = files.map((f) => readFileSync(resolve(uiDir, f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

  /** Selector lists of every style rule, descending into @media blocks. */
  function selectors(text: string): string[] {
    const out: string[] = [];
    let i = 0;
    let prelude = '';
    const stack: string[] = [];
    while (i < text.length) {
      const ch = text[i]!;
      if (ch === '{') {
        const p = prelude.trim();
        if (p.startsWith('@')) stack.push(p);
        else {
          out.push(p);
          stack.push('rule');
        }
        prelude = '';
      } else if (ch === '}') {
        stack.pop();
        prelude = '';
      } else if (ch === ';' && stack[stack.length - 1] === 'rule') {
        prelude = '';
      } else if (stack[stack.length - 1] !== 'rule') {
        prelude += ch;
      }
      i++;
    }
    return out;
  }

  it('has no unscoped selector', () => {
    const all = selectors(css).flatMap((list) => list.split(','));
    expect(all.length).toBeGreaterThan(300);
    expect(files).toContain('styles/shell.css');
    const bad = all.map((s) => s.trim()).filter((s) => !s.startsWith('.sm-app'));
    expect(bad).toEqual([]);
  });

  it('the add dialog sheet stays under its own .sm-add-dialog prefix', () => {
    const text = readFileSync(resolve(uiDir, 'styles/addDialog.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const all = selectors(text).flatMap((list) => list.split(',')).map((x) => x.trim());
    expect(all.length).toBeGreaterThan(10);
    // A theme prefix (:root:not([data-theme='light']) / :root[data-theme='dark']) may precede the dialog class.
    const scoped = (x: string) => x.startsWith('.sm-add-dialog') || /^:root(:not\(\[data-theme='light'\]\)|\[data-theme='dark'\]) \.sm-add-dialog/.test(x);
    expect(all.filter((x) => !scoped(x))).toEqual([]);
  });

  it('does not restyle html, body or :root', () => {
    expect(css).not.toMatch(/(^|[\s,}])(html|body|:root)\s*[,{]/);
  });
});
