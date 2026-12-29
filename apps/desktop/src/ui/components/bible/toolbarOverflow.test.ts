import { describe, it, expect } from 'vitest';
import { computeToolbarOverflow, type ToolbarItemMeasure } from './toolbarOverflow';

const items: ToolbarItemMeasure[] = [
  { id: 'back', width: 70, priority: 2 },
  { id: 'history', width: 80, priority: 3 },
  { id: 'reference', width: 120, priority: 10, pinned: true },
  { id: 'version', width: 60, priority: 9, pinned: true },
  { id: 'parallel', width: 90, priority: 1 },
];
const MORE = 60;

describe('computeToolbarOverflow', () => {
  it('keeps everything when it fits', () => {
    const r = computeToolbarOverflow(items, 420, MORE);
    expect(r.overflow).toEqual([]);
    expect(r.visible).toEqual(['back', 'history', 'reference', 'version', 'parallel']);
  });

  it('keeps everything when the width is unknown', () => {
    expect(computeToolbarOverflow(items, 0, MORE).overflow).toEqual([]);
  });

  it('moves the least important item first and reserves room for More', () => {
    // total 420; need 420 - 90 + 60 = 390 <= 400
    const r = computeToolbarOverflow(items, 400, MORE);
    expect(r.overflow).toEqual(['parallel']);
  });

  it('moves several items, in priority order, until it fits', () => {
    // drop parallel(90), back(70): 420-160+60 = 320 <= 330
    const r = computeToolbarOverflow(items, 330, MORE);
    expect(r.overflow).toEqual(['back', 'parallel']);
    expect(r.visible).toEqual(['history', 'reference', 'version']);
  });

  it('never moves pinned items, even when nothing fits', () => {
    const r = computeToolbarOverflow(items, 50, MORE);
    expect(r.visible).toEqual(['reference', 'version']);
    expect(r.overflow).toEqual(['back', 'history', 'parallel']);
  });

  it('preserves display order in both lists', () => {
    const r = computeToolbarOverflow(items, 250, MORE);
    expect([...r.visible, ...r.overflow].sort()).toEqual(items.map(i => i.id).sort());
    expect(r.overflow).toEqual(['back', 'history', 'parallel']);
  });

  it('keeps late items until every ordinary one has gone, and moves a late level together', () => {
    const list: ToolbarItemMeasure[] = [
      { id: 'back', width: 40, priority: 3 },
      { id: 'parallel', width: 90, priority: 1 },
      { id: 'version', width: 60, priority: 0, pinned: true },
      { id: 'display', width: 100, priority: 6, late: true },
      { id: 'prev', width: 40, priority: 4, late: true },
      { id: 'next', width: 40, priority: 4, late: true },
    ];
    // total 370
    expect(computeToolbarOverflow(list, 370, 40).overflow).toEqual([]);
    expect(computeToolbarOverflow(list, 340, 40).overflow).toEqual(['parallel']);
    expect(computeToolbarOverflow(list, 280, 40).overflow).toEqual(['back', 'parallel']);
    expect(computeToolbarOverflow(list, 270, 40).overflow).toEqual(['back', 'parallel', 'prev', 'next']);
    expect(computeToolbarOverflow(list, 130, 40).visible).toEqual(['version']);
  });
});
