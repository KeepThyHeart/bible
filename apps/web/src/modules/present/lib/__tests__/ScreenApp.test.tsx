import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import type { LobbyMessage } from '../transport/lobbyChannel';

// The real viewer opens an event stream; the pairing page only needs to know which code it was given.
vi.mock('../ViewerApp', () => ({
  ViewerApp: (props: { joinCode?: string; onUnlink?(): void; onClosed?(): void }) => (
    <div data-testid="viewer" data-join={props.joinCode}>
      <button type="button" onClick={props.onUnlink}>unlink-from-menu</button>
      <button type="button" onClick={props.onClosed}>session-closed</button>
    </div>
  ),
}));

const lobbyListeners = new Set<(m: LobbyMessage) => void>();
const posted: LobbyMessage[] = [];
vi.mock('../transport/lobbyChannel', () => ({
  openLobby: () => ({
    post: (m: LobbyMessage) => { posted.push(m); },
    subscribe: (fn: (m: LobbyMessage) => void) => { lobbyListeners.add(fn); return () => lobbyListeners.delete(fn); },
    close: () => {},
  }),
}));

const requestScreenCode = vi.fn();
const readScreenCode = vi.fn();
vi.mock('../screenLink', async importOriginal => {
  const actual = await importOriginal<typeof import('../screenLink')>();
  return { ...actual, requestScreenCode: () => requestScreenCode(), readScreenCode: (c: string) => readScreenCode(c) };
});

import { ScreenApp } from '../ScreenApp';
import { SCREEN_LINK_KEY } from '../screenLink';

const emit = (m: LobbyMessage) => act(() => { for (const fn of [...lobbyListeners]) fn(m); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  lobbyListeners.clear();
  posted.length = 0;
  requestScreenCode.mockReset().mockResolvedValue({ pairCode: 'ABC123', expiresAt: '2099-01-01T00:00:00Z' });
  readScreenCode.mockReset().mockResolvedValue({ status: 'waiting' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 404 }));
  window.history.replaceState({}, '', '/present/screen');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ScreenApp', () => {
  it('follows a remembered link when the session still exists', async () => {
    localStorage.setItem(SCREEN_LINK_KEY, 'KEEP1234');
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ status: 200 });
    const { findByTestId } = render(<ScreenApp />);
    await advance(0);
    expect((await findByTestId('viewer')).getAttribute('data-join')).toBe('KEEP1234');
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/present/j/KEEP1234/state'));
  });

  it('clears a remembered link that is gone and shows the pairing setup', async () => {
    localStorage.setItem(SCREEN_LINK_KEY, 'GONE1234');
    const { container } = render(<ScreenApp />);
    await advance(0);
    await advance(LOBBY_WAIT + 50);
    await advance(10);
    expect(localStorage.getItem(SCREEN_LINK_KEY)).toBeNull();
    expect(container.textContent).toContain('Connect a controller');
    expect(container.textContent).toContain('ABC 123');
    expect(container.querySelector('.pv-setup-qr svg')).not.toBeNull();
  });

  it('links when the controller claims the pairing code', async () => {
    const { container, findByTestId } = render(<ScreenApp />);
    await advance(0);
    await advance(LOBBY_WAIT + 50);
    await advance(10);
    expect(container.textContent).toContain('ABC 123');
    readScreenCode.mockResolvedValue({ status: 'linked', joinCode: 'JOIN5678' });
    await advance(2100);
    expect((await findByTestId('viewer')).getAttribute('data-join')).toBe('JOIN5678');
    expect(localStorage.getItem(SCREEN_LINK_KEY)).toBe('JOIN5678');
    expect(posted).toContainEqual(expect.objectContaining({ type: 'screen-linked', joinCode: 'JOIN5678' }));
  });

  it('asks for a new code when the old one has expired', async () => {
    render(<ScreenApp />);
    await advance(0);
    await advance(LOBBY_WAIT + 50);
    await advance(10);
    readScreenCode.mockResolvedValueOnce(null);
    requestScreenCode.mockResolvedValue({ pairCode: 'ZZZ999', expiresAt: '2099-01-01T00:00:00Z' });
    await advance(2100);
    expect(requestScreenCode).toHaveBeenCalledTimes(2);
  });

  it('links automatically to a controller in this browser, with a notice that fades', async () => {
    const { container, findByTestId } = render(<ScreenApp />);
    await advance(10);
    expect(posted).toContainEqual({ type: 'who-is-there' });
    await emit({ type: 'controller-here', joinCode: 'LOCAL123' });
    expect((await findByTestId('viewer')).getAttribute('data-join')).toBe('LOCAL123');
    expect(container.textContent).toContain('Linked to the presenter in this browser.');
    await advance(6100);
    expect(container.textContent).not.toContain('Linked to the presenter in this browser.');
  });

  it('unlinking returns to setup and does not auto-link to the same code again', async () => {
    const { container, findByTestId, getByText } = render(<ScreenApp />);
    await advance(10);
    await emit({ type: 'controller-here', joinCode: 'LOCAL123' });
    await findByTestId('viewer');
    await act(async () => { fireEvent.click(getByText('unlink-from-menu')); });
    await advance(50);
    expect(localStorage.getItem(SCREEN_LINK_KEY)).toBeNull();
    expect(posted).toContainEqual(expect.objectContaining({ type: 'screen-unlinked', joinCode: 'LOCAL123' }));
    expect(container.textContent).toContain('Connect a controller');
    await emit({ type: 'controller-here', joinCode: 'LOCAL123' });
    expect(container.querySelector('[data-testid="viewer"]')).toBeNull();
    await emit({ type: 'controller-here', joinCode: 'OTHER456' });
    expect(container.querySelector('[data-testid="viewer"]')!.getAttribute('data-join')).toBe('OTHER456');
  });

  it('links straight to ?join=<code>', async () => {
    window.history.replaceState({}, '', '/present/screen?join=DIRECT12');
    const { findByTestId } = render(<ScreenApp />);
    await advance(0);
    expect((await findByTestId('viewer')).getAttribute('data-join')).toBe('DIRECT12');
  });

  it('goes back to setup 5 seconds after the session ends', async () => {
    window.history.replaceState({}, '', '/present/screen?join=DIRECT12');
    const { container, getByText } = render(<ScreenApp />);
    await advance(0);
    await act(async () => { fireEvent.click(getByText('session-closed')); });
    await advance(5100);
    expect(container.textContent).toContain('Connect a controller');
  });
});

const LOBBY_WAIT = 600;
