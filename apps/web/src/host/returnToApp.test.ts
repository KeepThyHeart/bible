import { afterEach, describe, expect, it, vi } from 'vitest';

const openApp = vi.fn(() => Promise.resolve());
vi.mock('./appHost', () => ({ openApp: (...a: unknown[]) => openApp(...(a as [])) }));

import { getReturnNote, setReturnNote } from './returnTo';
import { leaveEntryForReader, returnToApp } from './returnToApp';

const note = (entry?: { mark: string; length: number }) => ({ appId: 'explore', route: 'b/k/s/a', label: 'Back', ...(entry ? { entry } : {}) });
const mark = () => (history.state as { returnMark?: string } | null)?.returnMark;
afterEach(() => { vi.restoreAllMocks(); openApp.mockClear(); sessionStorage.clear(); });

describe('returnToApp', () => {
  it('goes back to the entry the person left, over everything the reader added, and keeps what the entry said', async () => {
    history.pushState({ exploreFrom: 'b/k' }, '', '#/@explore/b/k/s/a');
    const entry = leaveEntryForReader()!;
    history.replaceState(null, '', '#/KJV/1/1');
    history.pushState({ mobileBack: true }, '', '#/KJV/1/1');
    history.pushState(null, '', '#/KJV/1/2');
    setReturnNote(note(entry));
    await returnToApp(getReturnNote()!);
    expect(location.hash).toBe('#/@explore/b/k/s/a');
    expect(mark()).toBe(entry.mark);
    expect((history.state as { exploreFrom?: string }).exploreFrom).toBe('b/k');
    expect(openApp).not.toHaveBeenCalled();
    expect(getReturnNote()).toBeNull();
  });

  it('opens the app on top when the note names no entry, when the entry is not there, and when the history is full', async () => {
    await returnToApp(note());
    expect(openApp).toHaveBeenCalledTimes(1);
    history.pushState(null, '', '#/KJV/1/1');
    history.pushState(null, '', '#/KJV/1/2');
    await returnToApp(note({ mark: 'other', length: history.length }));
    expect(openApp).toHaveBeenCalledTimes(2);
    vi.spyOn(history, 'length', 'get').mockReturnValue(50);
    const go = vi.spyOn(history, 'go');
    await returnToApp(note({ mark: 'x', length: 49 }));
    expect(go).not.toHaveBeenCalled();
    expect(openApp).toHaveBeenCalledTimes(3);
  });
});
