import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render } from '@testing-library/react';
import { useVerseLabelWidth, VERSE_LABEL_WIDTH_VAR } from './useVerseLabelWidth';
import type { VerseLabelMode } from '../stores/usePreferencesStore';

/** jsdom has no layout, so each label reports the width in its data attribute. */
function Labels({ mode, widths }: { mode: VerseLabelMode; widths: number[] }) {
  const ref = React.useRef<HTMLDivElement>(null);
  useVerseLabelWidth(ref, mode);
  return (
    <div ref={ref} data-testid="root">
      {widths.map((w, i) => (
        <span
          key={i}
          data-verse-label=""
          ref={(el) => {
            if (el) el.getBoundingClientRect = () => ({ width: widths[i] ?? w } as DOMRect);
          }}
        />
      ))}
    </div>
  );
}

describe('useVerseLabelWidth', () => {
  it('publishes the widest label, rounded up, for the reference styles', () => {
    const { getByTestId, rerender } = render(<Labels mode="bookChapterVerse" widths={[41.2, 52.4, 47]} />);
    expect(getByTestId('root').style.getPropertyValue(VERSE_LABEL_WIDTH_VAR)).toBe('53px');
    rerender(<Labels mode="chapterVerse" widths={[20, 30.1]} />);
    expect(getByTestId('root').style.getPropertyValue(VERSE_LABEL_WIDTH_VAR)).toBe('31px');
  });

  it('leaves plain verse numbers alone', () => {
    const { getByTestId } = render(<Labels mode="number" widths={[20, 30]} />);
    expect(getByTestId('root').style.getPropertyValue(VERSE_LABEL_WIDTH_VAR)).toBe('');
  });
});

describe('useVerseLabelWidth without a render', () => {
  const callbacks = new Set<() => void>();
  class FakeResizeObserver {
    constructor(private readonly callback: () => void) {}
    observe() { callbacks.add(this.callback); }
    disconnect() { callbacks.delete(this.callback); }
  }
  const resize = () => callbacks.forEach((callback) => callback());

  beforeEach(() => vi.stubGlobal('ResizeObserver', FakeResizeObserver));
  afterEach(() => {
    callbacks.clear();
    vi.unstubAllGlobals();
  });

  // One array, mutated in place: the labels change size while React renders nothing.
  it('measures a pane that was restored hidden once it is shown', () => {
    const widths = [0, 0];
    const { getByTestId } = render(<Labels mode="bookChapterVerse" widths={widths} />);
    const root = getByTestId('root');
    expect(root.style.getPropertyValue(VERSE_LABEL_WIDTH_VAR)).toBe('');
    widths.splice(0, 2, 61, 72.5);
    resize();
    expect(root.style.getPropertyValue(VERSE_LABEL_WIDTH_VAR)).toBe('73px');
  });

  it('follows a text size that changed while the pane was hidden', () => {
    const widths = [51];
    const { getByTestId } = render(<Labels mode="bookChapterVerse" widths={widths} />);
    widths[0] = 80;
    resize();
    expect(getByTestId('root').style.getPropertyValue(VERSE_LABEL_WIDTH_VAR)).toBe('80px');
  });

  it('stops observing when the pane goes away', () => {
    const { unmount } = render(<Labels mode="chapterVerse" widths={[20]} />);
    unmount();
    expect(callbacks.size).toBe(0);
  });
});
