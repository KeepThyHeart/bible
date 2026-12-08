import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LobbyMessage } from '../../../lib/transport/lobbyChannel';

const h = vi.hoisted(() => ({
  store: { session: null as null | { joinCode: string }, subscribe: vi.fn() },
  ensure: vi.fn(),
  listeners: new Set<(m: LobbyMessage) => void>(),
  posted: [] as LobbyMessage[],
  storeListeners: new Set<() => void>(),
}));

vi.mock('../../../stores/presentStore', () => ({ presentStore: h.store }));
vi.mock('../ensureSession', () => ({ ensureControllerSession: h.ensure }));
vi.mock('../../../lib/transport/lobbyChannel', () => ({
  openLobby: () => ({
    post: (m: LobbyMessage) => { h.posted.push(m); },
    subscribe: (fn: (m: LobbyMessage) => void) => { h.listeners.add(fn); return () => h.listeners.delete(fn); },
    close: () => {},
  }),
}));

import { watchSameBrowser } from '../sameBrowser';

const deliver = (m: LobbyMessage) => { for (const fn of [...h.listeners]) fn(m); };

beforeEach(() => {
  h.listeners.clear();
  h.storeListeners.clear();
  h.posted.length = 0;
  h.store.session = null;
  h.ensure.mockReset().mockResolvedValue({ phase: 'idle', error: null });
  h.store.subscribe.mockReset().mockImplementation((fn: () => void) => { h.storeListeners.add(fn); return () => h.storeListeners.delete(fn); });
});

describe('watchSameBrowser', () => {
  it('answers a waiting screen with controller-here while it holds a session', () => {
    h.store.session = { joinCode: 'ABCD2345' };
    const stop = watchSameBrowser(() => {});
    h.posted.length = 0;
    deliver({ type: 'screen-waiting', screenId: 's1', pairCode: 'ABC123' });
    deliver({ type: 'who-is-there' });
    expect(h.posted).toEqual([
      { type: 'controller-here', joinCode: 'ABCD2345' },
      { type: 'controller-here', joinCode: 'ABCD2345' },
    ]);
    expect(h.ensure).not.toHaveBeenCalled();
    stop();
  });

  it('starts the session when a screen waits and none is held, then announces it', () => {
    const stop = watchSameBrowser(() => {});
    deliver({ type: 'screen-waiting', screenId: 's1' });
    expect(h.ensure).toHaveBeenCalledTimes(1);
    expect(h.posted).toEqual([]);
    h.store.session = { joinCode: 'NEW12345' };
    h.storeListeners.forEach(fn => fn());
    expect(h.posted).toEqual([{ type: 'controller-here', joinCode: 'NEW12345' }]);
    stop();
  });
});
