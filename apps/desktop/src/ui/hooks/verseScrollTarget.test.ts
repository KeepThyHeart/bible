import { describe, it, expect } from 'vitest';
import { pickResizeAnchor, scrollTopForAnchor } from './verseScrollTarget';

const rows = [
  { id: 1, top: -40, bottom: 10 },
  { id: 2, top: 10, bottom: 60 },
  { id: 3, top: 60, bottom: 110 },
  { id: 4, top: 400, bottom: 450 },
];

describe('pickResizeAnchor', () => {
  it('prefers the selected verse when visible', () => {
    expect(pickResizeAnchor(rows, 0, 200, 3)).toEqual({ id: 3, offset: 60 });
  });
  it('falls back to the first visible verse', () => {
    expect(pickResizeAnchor(rows, 0, 200, 4)).toEqual({ id: 1, offset: -40 });
  });
  it('returns null when nothing is visible', () => {
    expect(pickResizeAnchor(rows, 1000, 1200, null)).toBeNull();
  });
});

describe('scrollTopForAnchor', () => {
  const base = { scrollTop: 500, containerTop: 0, containerHeight: 300, rowHeight: 50, keepInside: false };
  it('keeps the anchor at its old offset', () => {
    expect(scrollTopForAnchor({ ...base, rowTop: 120, offset: 60 })).toBe(560);
  });
  it('pulls a selected verse back inside a shorter pane', () => {
    expect(scrollTopForAnchor({ ...base, containerHeight: 100, rowTop: 200, offset: 250, keepInside: true })).toBe(650);
  });
  it('never goes below zero', () => {
    expect(scrollTopForAnchor({ ...base, scrollTop: 0, rowTop: 10, offset: 200 })).toBe(0);
  });
});
