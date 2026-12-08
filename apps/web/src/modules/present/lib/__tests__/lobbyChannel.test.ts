import { describe, expect, it, vi, afterEach } from 'vitest';
import { openLobby, type LobbyMessage } from '../transport/lobbyChannel';

describe('the lobby channel', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('delivers a message from one handle to another', async () => {
    const a = openLobby();
    const b = openLobby();
    try {
      const got = new Promise<LobbyMessage>(resolve => { b.subscribe(resolve); });
      a.post({ type: 'controller-here', joinCode: 'ABCD2345' });
      expect(await got).toEqual({ type: 'controller-here', joinCode: 'ABCD2345' });
    } finally {
      a.close();
      b.close();
    }
  });

  it('ignores messages of an unknown shape', async () => {
    const listeners: Array<(e: { data: unknown }) => void> = [];
    class Fake {
      addEventListener(_: string, fn: (e: { data: unknown }) => void) { listeners.push(fn); }
      removeEventListener() { /* unused */ }
      postMessage() { /* unused */ }
      close() { /* unused */ }
    }
    vi.stubGlobal('BroadcastChannel', Fake);
    const lobby = openLobby();
    const heard = vi.fn();
    lobby.subscribe(heard);
    listeners[0]({ data: { type: 'bogus' } });
    listeners[0]({ data: 'x' });
    listeners[0]({ data: { type: 'who-is-there' } });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('degrades to a no-op without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const lobby = openLobby();
    expect(() => {
      lobby.post({ type: 'who-is-there' });
      lobby.subscribe(() => {})();
      lobby.close();
    }).not.toThrow();
  });

  it('does not throw when posting after close', () => {
    const lobby = openLobby();
    lobby.close();
    expect(() => lobby.post({ type: 'who-is-there' })).not.toThrow();
  });
});
