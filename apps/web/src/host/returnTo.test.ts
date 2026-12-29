import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearReturnNote, getReturnNote, setReturnNote, subscribeReturnNote } from './returnTo';

describe('returnTo', () => {
  beforeEach(() => sessionStorage.clear());

  it('keeps a note, tells listeners, and clears it', () => {
    const seen = vi.fn();
    const off = subscribeReturnNote(seen);
    expect(getReturnNote()).toBeNull();
    setReturnNote({ appId: 'explore', route: 'b/x/s/y', label: 'Back to Explore: Y' });
    expect(getReturnNote()).toEqual({ appId: 'explore', route: 'b/x/s/y', label: 'Back to Explore: Y' });
    clearReturnNote();
    expect(getReturnNote()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(2);
    off();
    setReturnNote({ appId: 'explore', route: '', label: 'a' });
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('keeps the passage the person was sent to', () => {
    setReturnNote({ appId: 'explore', route: 'x', label: 'l', at: { book: 43, chapter: 1 } });
    expect(getReturnNote()?.at).toEqual({ book: 43, chapter: 1 });
  });

  it('ignores a damaged note', () => {
    sessionStorage.setItem('kth.returnTo', '{"appId":3}');
    expect(getReturnNote()).toBeNull();
    sessionStorage.setItem('kth.returnTo', 'not json');
    expect(getReturnNote()).toBeNull();
  });
});
