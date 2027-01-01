import { afterEach, describe, expect, it, vi } from 'vitest';

const openApp = vi.fn(() => Promise.resolve());
vi.mock('./appHost', () => ({ openApp: (...a: unknown[]) => openApp(...(a as [])) }));

import { getReturnNote, setReturnNote } from './returnTo';
import { leaveEntryForReader, returnToApp } from './returnToApp';

const ROUTE = 'b/k/s/a';
const note = (mark?: string) => ({ appId: 'explore', route: ROUTE, label: 'Back', ...(mark ? { mark } : {}) });
const here = () => (history.state as { returnMark?: string } | null)?.returnMark;
const back = () => new Promise<void>((ok) => { window.addEventListener('popstate', () => ok(), { once: true }); history.back(); });
/** Another page, the app's page, then the reader with three entries of its own. */
function trip(): string {
  history.pushState(null, '', '#/before');
  history.pushState({ exploreFrom: 'b/k' }, '', `#/@explore/${ROUTE}`);
  const mark = leaveEntryForReader()!;
  history.replaceState(null, '', '#/KJV/1/1');
  history.pushState({ mobileBack: true }, '', '#/KJV/1/1');
  history.pushState(null, '', '#/KJV/1/2');
  return mark;
}
afterEach(() => { vi.restoreAllMocks(); openApp.mockClear(); sessionStorage.clear(); });

describe('returnToApp', () => {
  it('goes back to the entry the person left, and only that step is seen by the rest of the app', async () => {
    const mark = trip();
    const seen: string[] = [];
    const spy = () => seen.push(location.hash);
    window.addEventListener('popstate', spy);
    setReturnNote(note(mark));
    await returnToApp(getReturnNote()!);
    window.removeEventListener('popstate', spy);
    expect(location.hash).toBe(`#/@explore/${ROUTE}`);
    expect(here()).toBe(mark);
    expect((history.state as { exploreFrom?: string }).exploreFrom).toBe('b/k');
    expect(seen).toEqual([`#/@explore/${ROUTE}`]);
    expect(openApp).not.toHaveBeenCalled();
    expect(getReturnNote()).toBeNull();
  });

  it('after a Back inside the reader it still stops at that entry and does not go past it', async () => {
    const mark = trip();
    await back();
    await returnToApp(note(mark));
    expect(location.hash).toBe(`#/@explore/${ROUTE}`);
    expect(openApp).not.toHaveBeenCalled();
  });

  it('works however long the history says it is', async () => {
    const mark = trip();
    vi.spyOn(history, 'length', 'get').mockReturnValue(50);
    await returnToApp(note(mark));
    expect(here()).toBe(mark);
  });

  it('opens the app on top when the note names no entry, and when another page of the app comes first', async () => {
    await returnToApp(note());
    expect(openApp).toHaveBeenCalledTimes(1);
    history.pushState(null, '', '#/@explore/b/other');
    history.pushState(null, '', '#/KJV/1/1');
    await returnToApp(note('gone'));
    expect(location.hash).toBe('#/@explore/b/other');
    expect(openApp).toHaveBeenCalledTimes(2);
  });
});
