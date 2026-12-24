import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useLayoutStore } from '../stores/useLayoutStore';
import { bibleTabNumber, bibleTabNumberFromKey, bibleTabShortcutHint } from '../utils/bibleTabShortcuts';
import { useBibleTabShortcuts } from './useBibleTabShortcuts';

/** Two Bible groups (b1, plan, new / b2) and a study group. */
function dock() {
  const setActive = vi.fn();
  const panels = [['b1', 'bible', 0], ['plan', 'bible', 0], ['new', 'newtab', 0], ['s1', 'study', 1], ['b2', 'bible', 2]] as const;
  const groups = [0, 1, 2].map((g) => ({ panels: panels.filter((p) => p[2] === g).map(([id]) => ({ id })) }));
  const all = panels.map(([id, contentType, g]) => ({ id, params: { contentType }, group: groups[g], api: { setActive: () => setActive(id) } }));
  return { setActive, api: { panels: all, getPanel: (id: string) => all.find((p) => p.id === id) } };
}
const key = (over: Partial<KeyboardEventInit> = {}) => new KeyboardEvent('keydown', { code: 'Digit2', key: '2', altKey: true, cancelable: true, ...over });

describe('Bible tab shortcuts', () => {
  let d: ReturnType<typeof dock>;
  beforeEach(() => {
    d = dock();
    useLayoutStore.setState({ dockviewApi: d.api as never, lastActiveBiblePanelId: null });
  });
  afterEach(() => { useLayoutStore.setState({ dockviewApi: null, lastActiveBiblePanelId: null }); document.body.innerHTML = ''; });

  it('numbers the tabs of the Bible group last read, else the first one', () => {
    expect(['b1', 'plan', 'new', 's1', 'b2'].map((id) => bibleTabNumber(d.api, null, id))).toEqual([1, 2, 3, undefined, undefined]);
    expect(['b1', 'b2'].map((id) => bibleTabNumber(d.api, 'b2', id))).toEqual([undefined, 1]);
    expect(bibleTabNumber(d.api, 'closed', 'b1')).toBe(1);
  });

  it('reads the digit row with Alt, or Cmd on macOS', () => {
    expect(bibleTabNumberFromKey(key(), false)).toBe(2);
    expect(bibleTabNumberFromKey(key({ key: 'é' }), false)).toBe(2); // French layout
    expect(bibleTabNumberFromKey(key({ code: 'Numpad2' }), false)).toBeUndefined(); // Alt codes
    expect(bibleTabNumberFromKey(key({ ctrlKey: true }), false)).toBeUndefined(); // AltGr
    expect(bibleTabNumberFromKey(key({ code: 'Digit0' }), false)).toBeUndefined();
    expect(bibleTabNumberFromKey(key(), true)).toBeUndefined();
    expect(bibleTabNumberFromKey(key({ altKey: false, metaKey: true }), true)).toBe(2);
    expect([bibleTabShortcutHint(2, false), bibleTabShortcutHint(2, true)]).toEqual(['Alt+2', 'Cmd+2']);
  });

  it('opens the tab, and leaves the key alone when there is no such tab, a dialog is open or the reader is hidden', () => {
    const { rerender } = renderHook(({ on }) => useBibleTabShortcuts(on), { initialProps: { on: true } });
    const e = key();
    window.dispatchEvent(e);
    expect(d.setActive).toHaveBeenCalledWith('plan');
    expect(e.defaultPrevented).toBe(true);
    d.setActive.mockClear();
    const none = key({ code: 'Digit9' });
    window.dispatchEvent(none);
    expect(none.defaultPrevented).toBe(false);
    document.body.innerHTML = '<div aria-modal="true"></div>';
    window.dispatchEvent(key());
    document.body.innerHTML = '';
    rerender({ on: false });
    window.dispatchEvent(key());
    expect(d.setActive).not.toHaveBeenCalled();
  });
});
