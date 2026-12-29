import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';

const openApp = vi.fn(() => Promise.resolve());
let active = 'study';
vi.mock('./appHost', () => ({
  appHost: { getSnapshot: () => ({ activeId: active, pendingId: null }), subscribe: () => () => undefined },
  openApp: (...a: unknown[]) => openApp(...(a as [])),
}));
vi.mock('./useReadable', () => ({ useReadable: (h: { getSnapshot: () => unknown }) => h.getSnapshot() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import { ReturnBar } from './ReturnBar';
import { getReturnNote, setReturnNote } from './returnTo';

afterEach(() => { cleanup(); sessionStorage.clear(); active = 'study'; openApp.mockClear(); });

describe('ReturnBar', () => {
  it('shows nothing without a note', () => {
    render(<ReturnBar />);
    expect(screen.queryByTestId('return-bar-back')).toBeNull();
  });

  it('names the way back; the button reopens the app at its route and uses the note up', () => {
    setReturnNote({ appId: 'explore', route: 'b/k/s/w/b', label: 'Back to Explore: Step' });
    render(<ReturnBar />);
    fireEvent.click(screen.getByTestId('return-bar-back'));
    expect(openApp).toHaveBeenCalledWith('explore', 'b/k/s/w/b');
    expect(getReturnNote()).toBeNull();
  });

  it('dismiss clears the note without leaving', () => {
    setReturnNote({ appId: 'explore', route: '', label: 'Back to Explore: X' });
    render(<ReturnBar />);
    fireEvent.click(screen.getByTestId('return-bar-dismiss'));
    expect(getReturnNote()).toBeNull();
    expect(openApp).not.toHaveBeenCalled();
    expect(screen.queryByTestId('return-bar-back')).toBeNull();
  });
});
