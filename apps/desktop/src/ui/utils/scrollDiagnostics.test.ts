import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDLE_MS, INTERIM_MS, WATCH_MS, installScrollDiagnostics, type ScrollCounts } from './scrollDiagnostics';

const start = vi.fn();
const report = vi.fn<(counts: ScrollCounts, done: boolean) => void>();
let wake: () => void;
let dispose: () => void;

let onWheel: (e: Partial<WheelEvent>) => void;

/** Hands the listener an event as from the device: jsdom's own events are never `isTrusted`. */
function wheel(init: Partial<WheelEvent> = {}): void {
  onWheel({ isTrusted: true, ctrlKey: false, defaultPrevented: false, ...init });
}

beforeEach(() => {
  vi.useFakeTimers();
  start.mockClear();
  report.mockClear();
  const add = vi.spyOn(window, 'addEventListener');
  dispose = installScrollDiagnostics({ onWake: (h) => { wake = h; return () => undefined; }, start, report });
  onWheel = add.mock.calls.find(([type]) => type === 'wheel')![1] as unknown as typeof onWheel;
  add.mockRestore();
});
afterEach(() => {
  dispose();
  vi.useRealTimers();
});

describe('installScrollDiagnostics', () => {
  it('reports nothing in ordinary use', () => {
    wheel();
    vi.advanceTimersByTime(WATCH_MS * 2);
    expect(start).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('counts from the first input after a wake, however late that is', () => {
    wake();
    expect(start).toHaveBeenCalledWith('wake');
    vi.advanceTimersByTime(WATCH_MS * 10);
    expect(report).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(WATCH_MS);
    expect(report.mock.lastCall).toEqual([expect.objectContaining({ seconds: WATCH_MS / 1000, wheel: 0, ctrl: 0, blocked: 0 }), true]);
    report.mockClear();
    vi.advanceTimersByTime(WATCH_MS);
    expect(report).not.toHaveBeenCalled();
  });

  it('tells apart plain, Ctrl and blocked scrolling', () => {
    wake();
    wheel();
    wheel({ ctrlKey: true, defaultPrevented: true });
    wheel({ isTrusted: false, ctrlKey: true }); // a touchscreen pinch, sent on by the app itself
    vi.advanceTimersByTime(WATCH_MS);
    expect(report.mock.lastCall![0]).toMatchObject({ wheel: 2, ctrl: 1, blocked: 1 });
  });

  it('passes on the counts so far, in case the app is closed mid-watch', () => {
    wake();
    wheel();
    vi.advanceTimersByTime(INTERIM_MS);
    expect(report.mock.lastCall).toEqual([expect.objectContaining({ wheel: 1 }), false]);
  });

  it('treats a long idle like a wake', () => {
    vi.advanceTimersByTime(IDLE_MS);
    window.dispatchEvent(new Event('keydown'));
    expect(start).toHaveBeenCalledWith('idle');
  });
});
