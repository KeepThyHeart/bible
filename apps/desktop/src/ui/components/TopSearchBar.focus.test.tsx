import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { focusAfterSearch, cancelFocusAfterSearch } from './TopSearchBar';

describe('focusAfterSearch with a verse target', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 0; });
    document.body.innerHTML = `
      <div data-panel-id="p1" data-tour-pane="bible">
        <h2 id="heading" tabindex="-1" data-pane-focus>John 3</h2>
        <div id="v16" data-verse-id="43003016"></div>
      </div>`;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('focuses the verse row with preventScroll, not the chapter heading', () => {
    const row = document.getElementById('v16')!;
    const spy = vi.spyOn(row, 'focus');
    focusAfterSearch('bible', 43003016);
    expect(spy).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(row);
    expect(document.activeElement).not.toBe(document.getElementById('heading'));
  });

  it('falls back to the pane focus target without a verse', () => {
    focusAfterSearch('bible');
    expect(document.activeElement).toBe(document.getElementById('heading'));
  });
});

describe('focusAfterSearch retry chain', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div data-tour-pane="bible"><h2 id="heading" tabindex="-1" data-pane-focus>John 3</h2></div>';
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('keeps no timer running after cancel, and survives the document going away', () => {
    focusAfterSearch('results');
    vi.advanceTimersByTime(100);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    cancelFocusAfterSearch();
    expect(vi.getTimerCount()).toBe(0);

    focusAfterSearch('results');
    vi.advanceTimersByTime(50);
    vi.stubGlobal('document', undefined);
    expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
  });

  it('a newer call replaces the older chain, which does not steal focus later', () => {
    focusAfterSearch('results');
    vi.advanceTimersByTime(100);
    focusAfterSearch('bible');
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(document.getElementById('heading'));
    (document.activeElement as HTMLElement).blur();
    // Results pane opens late: the old 'results' chain must not focus it.
    document.body.insertAdjacentHTML('beforeend', '<div data-tour-pane="search"><h2 id="res" tabindex="-1" data-pane-focus>R</h2></div>');
    vi.advanceTimersByTime(5000);
    expect(document.activeElement).not.toBe(document.getElementById('res'));
  });
});
