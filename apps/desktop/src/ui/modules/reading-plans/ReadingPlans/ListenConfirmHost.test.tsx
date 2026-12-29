import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PendingListenStore, type AudioStore, type PendingListen } from '@bible/audio';
import { enT, enLocalizer } from '../../../testing/enCatalog';
import { installTestService, uninstallTestService } from './testSupport';
import ListenConfirmHost from './ListenConfirmHost';
import { startListening, loadConfirmation } from '../planListenSession';
import { ReadingPlans } from '@bible/core/browser';

vi.mock('../../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => enT(k, p), locale: 'en', localizer: enLocalizer }),
}));
vi.mock('../../../services/electronAPI', () => ({ bibleAPI: { getAllBooks: vi.fn().mockResolvedValue([]) } }));

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}

function fakeAudio(over: Partial<{ status: string; listSession: unknown }> = {}): AudioStore {
  return { status: 'idle', listSession: null, version: 0, subscribe: () => () => undefined, ...over } as unknown as AudioStore;
}

async function setup(readings: PendingListen['readings'] = [{ reading: 0, label: 'Matthew 1-3', heard: true }]) {
  const { service } = installTestService();
  const e = await service.startPlan('stock:gospels-30');
  const store = new PendingListenStore(memoryStorage());
  const record: PendingListen = { v: 1, enrollmentId: e.id, planName: e.planName, day: 1, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), readings };
  store.save(record);
  return { service, store, e };
}
afterEach(() => uninstallTestService());

describe('ListenConfirmHost', () => {
  it('asks, ticks nothing until Mark as done, then ticks with via audio and clears the record', async () => {
    const { service, store, e } = await setup();
    const spy = vi.spyOn(service, 'setReadingsDone');
    const user = userEvent.setup();
    render(<ListenConfirmHost service={service} store={store} audio={fakeAudio()} />);
    expect(await screen.findByTestId('listen-confirm')).toBeInTheDocument();
    expect(await service.completions(e.id)).toHaveLength(0);
    expect(spy).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Mark as done' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(e.id, 1, [0], 'audio'));
    await waitFor(() => expect(screen.queryByTestId('listen-confirm')).toBeNull());
    expect(store.load()).toBeNull();
    expect((await service.completions(e.id)).map((c) => c.via)).toEqual(['audio']);
  });

  it('Not now clears the record and ticks nothing', async () => {
    const { service, store, e } = await setup();
    const user = userEvent.setup();
    render(<ListenConfirmHost service={service} store={store} audio={fakeAudio()} />);
    await user.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(store.load()).toBeNull();
    expect(await service.completions(e.id)).toHaveLength(0);
  });

  it('a failed save shows the message and keeps the record', async () => {
    const { service, store } = await setup();
    vi.spyOn(service, 'setReadingsDone').mockRejectedValue(new Error('disk'));
    const user = userEvent.setup();
    render(<ListenConfirmHost service={service} store={store} audio={fakeAudio()} />);
    await user.click(await screen.findByRole('button', { name: 'Mark as done' }));
    expect(await screen.findByText('Could not mark the readings. Try again.')).toBeInTheDocument();
    expect(store.load()).not.toBeNull();
    expect(screen.getByTestId('listen-confirm')).toBeInTheDocument();
  });

  it('does not ask while the same session is still playing', async () => {
    const { service, store } = await setup();
    const audio = fakeAudio({ status: 'playing', listSession: { id: 's', heard: [0], ended: false, total: 2 } });
    render(<ListenConfirmHost service={service} store={store} audio={audio} />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('listen-confirm')).toBeNull();
    expect(store.load()).not.toBeNull();
  });

  it('shows nothing when nothing was heard to the end and the list did not finish', async () => {
    const { service, store, e } = await setup();
    store.save({ ...store.load()!, endedAt: undefined, readings: [{ reading: 0, label: 'Matthew 1-3', heard: false }] });
    render(<ListenConfirmHost service={service} store={store} audio={fakeAudio()} />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('listen-confirm')).toBeNull();
    expect(e.id).toBeTruthy();
  });
});

describe('loadConfirmation', () => {
  it('drops the record when the plan is gone, and drops readings already ticked', async () => {
    const { service, store, e } = await setup([
      { reading: 0, label: 'A', heard: true }, { reading: 1, label: 'B', heard: true },
    ]);
    const plan = await service.planFor(e);
    if (plan.days[0].readings.length > 1) {
      await service.setReadingDone(e.id, 1, 0, true);
      const c = await loadConfirmation(service, store);
      expect(c?.items.map((i) => i.reading)).toEqual([1]);
    }
    await service.removeEnrollment(e.id);
    expect(await loadConfirmation(service, store)).toBeNull();
    expect(store.load()).toBeNull();
  });
});

describe('startListening', () => {
  it('reports noTab without a Bible tab, starts through the controller otherwise', async () => {
    const { service } = installTestService();
    await service.startPlan('stock:gospels-30');
    const view = (await service.todayViews())[0];
    const start = vi.fn().mockResolvedValue('started');
    const fmt = (r: ReadingPlans.Reading) => String(r.start);
    expect(await startListening(view, fmt, { controller: { start }, tabId: () => null })).toBe('noTab');
    expect(start).not.toHaveBeenCalled();
    expect(await startListening(view, fmt, { controller: { start }, tabId: () => 'tab1' })).toBe('started');
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ tabId: 'tab1', view }));
    start.mockResolvedValue('nothing');
    expect(await startListening(view, fmt, { controller: { start }, tabId: () => 'tab1' })).toBe('nothing');
    start.mockResolvedValue('pending');
    expect(await startListening(view, fmt, { controller: { start }, tabId: () => 'tab1' })).toBe('pending');
  });
});
