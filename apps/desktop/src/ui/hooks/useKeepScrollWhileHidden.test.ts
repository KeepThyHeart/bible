import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useKeepScrollWhileHidden, useKeepPaneScrollWhileHidden, type VisibilityApi } from './useKeepScrollWhileHidden';

function fakeApi() {
  let listener: ((e: { isVisible: boolean }) => void) | null = null;
  const api: VisibilityApi & { set(v: boolean): void } = {
    isVisible: true,
    onDidVisibilityChange: (cb) => {
      listener = cb;
      return { dispose: () => { listener = null; } };
    },
    set(v: boolean) {
      (api as { isVisible: boolean }).isVisible = v;
      listener?.({ isVisible: v });
    },
  };
  return api;
}

describe('useKeepScrollWhileHidden', () => {
  let el: HTMLDivElement;

  beforeEach(() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1; });
    el = document.createElement('div');
    document.body.appendChild(el);
  });
  afterEach(() => {
    el.remove();
    vi.restoreAllMocks();
  });

  function scrollTo(top: number) {
    el.scrollTop = top;
    el.dispatchEvent(new Event('scroll'));
  }

  it('puts the reader back where they were after the tab is hidden and shown', () => {
    const api = fakeApi();
    const ref = { current: el };
    renderHook(() => useKeepScrollWhileHidden(api, ref, 'John 3'));

    scrollTo(840);
    api.set(false);
    // Dockview detaches the content: it comes back at the top.
    el.remove();
    document.body.appendChild(el);
    el.scrollTop = 0;
    api.set(true);

    expect(el.scrollTop).toBe(840);
  });

  it('ignores the scroll reset while hidden', () => {
    const api = fakeApi();
    const ref = { current: el };
    renderHook(() => useKeepScrollWhileHidden(api, ref, 'John 3'));

    scrollTo(500);
    api.set(false);
    scrollTo(0);
    api.set(true);

    expect(el.scrollTop).toBe(500);
  });

  it('does not restore an offset into a passage that changed while hidden', () => {
    const api = fakeApi();
    const ref = { current: el };
    const onChanged = vi.fn();
    const { rerender } = renderHook(
      ({ k }) => useKeepScrollWhileHidden(api, ref, k, onChanged),
      { initialProps: { k: 'John 3' } },
    );

    scrollTo(500);
    api.set(false);
    rerender({ k: 'John 4' });
    el.scrollTop = 0;
    api.set(true);

    expect(el.scrollTop).toBe(0);
    expect(onChanged).toHaveBeenCalledWith(el);
  });

  it('does nothing without a dockview api (detached window)', () => {
    const ref = { current: el };
    expect(() => renderHook(() => useKeepScrollWhileHidden(undefined, ref, 'John 3'))).not.toThrow();
  });
});

describe('useKeepScrollWhileHidden with a nested scroller', () => {
  it('restores the inner scroller that was actually scrolled (Parallel view)', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1; });
    const outer = document.createElement('div');
    const inner = document.createElement('div');
    outer.appendChild(inner);
    document.body.appendChild(outer);
    let listener: ((e: { isVisible: boolean }) => void) | null = null;
    const api: VisibilityApi = { isVisible: true, onDidVisibilityChange: (cb) => { listener = cb; return { dispose() {} }; } };
    renderHook(() => useKeepScrollWhileHidden(api, { current: outer }, 'John 3'));

    inner.scrollTop = 300;
    inner.dispatchEvent(new Event('scroll'));
    listener!({ isVisible: false });
    inner.scrollTop = 0;
    listener!({ isVisible: true });

    expect(inner.scrollTop).toBe(300);
    outer.remove();
    vi.restoreAllMocks();
  });
});

describe('useKeepPaneScrollWhileHidden (Commentary, Dictionary, Books, ...)', () => {
  function setupPane() {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1; });
    const root = document.createElement('div');
    const scroller = document.createElement('div');
    scroller.textContent = 'Commentary on John 3:16';
    root.appendChild(scroller);
    document.body.appendChild(root);
    let listener: ((e: { isVisible: boolean }) => void) | null = null;
    const api: VisibilityApi = { isVisible: true, onDidVisibilityChange: (cb) => { listener = cb; return { dispose() {} }; } };
    const hook = renderHook(() => useKeepPaneScrollWhileHidden(api, { current: root }));
    const scrollTo = (top: number) => { scroller.scrollTop = top; scroller.dispatchEvent(new Event('scroll')); };
    const cleanup = () => { hook.unmount(); root.remove(); vi.restoreAllMocks(); };
    return { root, scroller, scrollTo, setVisible: (v: boolean) => listener!({ isVisible: v }), cleanup };
  }

  it('gives an unchanged pane its place back', () => {
    const p = setupPane();
    p.scrollTo(600);
    p.setVisible(false);
    p.scroller.scrollTop = 0;
    p.setVisible(true);
    expect(p.scroller.scrollTop).toBe(600);
    p.cleanup();
  });

  it('leaves a fresh view (new verse while hidden) at the top', () => {
    const p = setupPane();
    p.scrollTo(600);
    p.setVisible(false);
    p.scroller.textContent = 'Commentary on John 3:17';
    p.scroller.scrollTop = 0;
    p.setVisible(true);
    expect(p.scroller.scrollTop).toBe(0);
    p.cleanup();
  });

  it('a later switch after a fresh view does not bring back the old place', () => {
    const p = setupPane();
    p.scrollTo(600);
    p.setVisible(false);
    p.scroller.textContent = 'Commentary on John 3:17';
    p.scroller.scrollTop = 0;
    p.setVisible(true);
    p.setVisible(false);
    p.setVisible(true);
    expect(p.scroller.scrollTop).toBe(0);
    p.cleanup();
  });

  it('is off when not enabled', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1; });
    const root = document.createElement('div');
    document.body.appendChild(root);
    const subscribe = vi.fn(() => ({ dispose() {} }));
    renderHook(() => useKeepPaneScrollWhileHidden({ isVisible: true, onDidVisibilityChange: subscribe }, { current: root }, false));
    expect(subscribe).not.toHaveBeenCalled();
    root.remove();
    vi.restoreAllMocks();
  });
});
