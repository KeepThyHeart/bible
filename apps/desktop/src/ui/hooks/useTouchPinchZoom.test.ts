import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installTouchPinchZoom } from './useTouchPinchZoom';

describe('touchscreen pinch', () => {
  let el: HTMLElement;
  let uninstall: () => void;
  let now = 0;
  let deltas: number[];
  const original = document.elementFromPoint;

  beforeEach(() => {
    deltas = [];
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    el = document.createElement('div');
    document.body.append(el);
    document.elementFromPoint = () => el;
    uninstall = installTouchPinchZoom();
  });
  afterEach(() => {
    uninstall();
    el.remove();
    document.elementFromPoint = original;
    vi.restoreAllMocks();
  });

  /** A text area that zooms on Ctrl + wheel, like the real handlers. */
  const makeZoomable = () => el.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY !== 0) deltas.push(e.deltaY);
  });
  /** Dispatch a touch event with fingers at these x positions; returns whether it was cancelled. */
  const touch = (type: string, ...xs: number[]): boolean => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { touches: xs.map((x) => ({ clientX: x, clientY: 0, target: el })) });
    now += 100;
    return !el.dispatchEvent(e);
  };

  it('spreading grows and closing shrinks, one step per 5%', () => {
    makeZoomable();
    expect(touch('touchstart', 100, 200)).toBe(true);
    expect(deltas).toEqual([]);
    touch('touchmove', 100, 202);
    expect(deltas).toEqual([]);
    expect(touch('touchmove', 100, 206)).toBe(true);
    expect(deltas).toEqual([-100]);
    touch('touchmove', 100, 180);
    expect(deltas).toEqual([-100, 100]);
  });

  it('stops when a finger lifts', () => {
    makeZoomable();
    touch('touchstart', 100, 200);
    touch('touchend', 100);
    expect(touch('touchmove', 100, 300)).toBe(false);
    expect(deltas).toEqual([]);
  });

  it('leaves one finger, and two fingers where nothing zooms, to scroll', () => {
    expect(touch('touchstart', 100, 200)).toBe(false);
    expect(touch('touchmove', 100, 300)).toBe(false);
    makeZoomable();
    expect(touch('touchstart', 100)).toBe(false);
    expect(touch('touchmove', 300)).toBe(false);
    expect(deltas).toEqual([]);
  });
});
