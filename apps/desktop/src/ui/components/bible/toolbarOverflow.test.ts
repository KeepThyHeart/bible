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

  it('shrinks labels before moving anything into More', () => {
    const list: ToolbarItemMeasure[] = [
      { id: 'back', width: 70, priority: 2, compactWidth: 36 },
      { id: 'display', width: 100, priority: 6, late: true },
      { id: 'version', width: 60, priority: 0, pinned: true },
      { id: 'next', width: 70, priority: 4, late: true, compactWidth: 36 },
    ];
    // total 300 -> compact 232
    expect(computeToolbarOverflow(list, 300, MORE).overflow).toEqual([]);
    expect(computeToolbarOverflow(list, 300, MORE).compactIds).toEqual([]);
    const r = computeToolbarOverflow(list, 240, MORE);
    expect(r.overflow).toEqual([]);
    expect(r.compactIds).toEqual(['back', 'next']);
  });

  const labelled: ToolbarItemMeasure[] = [
    { id: 'back', width: 70, priority: 3, compactWidth: 40, labelRank: 3 },
    { id: 'bookmarks', width: 90, priority: 0, pinned: true, compactWidth: 56, labelRank: 5 },
    { id: 'version', width: 60, priority: 0, pinned: true },
    { id: 'settings', width: 80, priority: 0, pinned: true, compactWidth: 40, labelRank: 6 },
    { id: 'prev', width: 70, priority: 4, late: true, compactWidth: 40, labelRank: 1 },
    { id: 'next', width: 70, priority: 4, late: true, compactWidth: 40, labelRank: 1 },
  ];

  it('drops the least useful words first, one rank at a time', () => {
    // total 440. Previous/Next together: 380. Then Back: 350.
    let r = computeToolbarOverflow(labelled, 400, MORE);
    expect(r.compactIds).toEqual(['prev', 'next']);
    expect(r.overflow).toEqual([]);
    r = computeToolbarOverflow(labelled, 360, MORE);
    expect(r.compactIds).toEqual(['back', 'prev', 'next']);
    expect(r.overflow).toEqual([]);
  });

  it('keeps words on the most useful items when only some must shrink', () => {
    const r = computeToolbarOverflow(labelled, 380, MORE);
    expect(r.compactIds).not.toContain('bookmarks');
    expect(r.compactIds).not.toContain('settings');
  });

  it('gives words back to remaining items after moving others into More', () => {
    // All compact = 40+56+60+40+40+40 = 276; too wide for 250 -> prev, next, back leave
    // (back is ordinary and goes first). Left: bookmarks, version, settings.
    const r = computeToolbarOverflow(labelled, 250, MORE);
    expect(r.overflow).toEqual(['back', 'prev', 'next']);
    // Remaining 156 + More 60 = 216; settings word (+40) fits -> 256 > 250? no. Bookmarks (+34) fits.
    expect(r.compactIds).toContain('settings');
    expect(r.compactIds).not.toContain('bookmarks');
  });

  it('keeps display mode and audio until last', () => {
    const list: ToolbarItemMeasure[] = [
      { id: 'back', width: 70, priority: 3, compactWidth: 36 },
      { id: 'parallel', width: 90, priority: 1 },
      { id: 'reference', width: 100, priority: 5, late: true },
      { id: 'version', width: 60, priority: 0, pinned: true },
      { id: 'display', width: 100, priority: 6, late: true },
      { id: 'extras', width: 80, priority: 7, late: true },
    ];
    // compact total 466-34 = 432. At 400: parallel goes (432-90+60=402?) still over, reference goes.
    let r = computeToolbarOverflow(list, 400, MORE);
    expect(r.overflow).toEqual(['back', 'parallel']);
    expect(r.visible).toEqual(['reference', 'version', 'display', 'extras']);
    // Really narrow: display, then extras go last.
    r = computeToolbarOverflow(list, 130, MORE);
    expect(r.visible).toEqual(['version']);
    r = computeToolbarOverflow(list, 300, MORE);
    expect(r.visible).toContain('display');
    expect(r.visible).toContain('extras');
  });

  it('never goes compact when nothing can shrink', () => {
    expect(computeToolbarOverflow(items, 50, MORE).compactIds).toEqual([]);
  });
});

describe('computeToolbarOverflow with keepLabel (Bookmarks and Text keep their words)', () => {
  const item = (id: string, width: number, extra: Partial<ToolbarItemMeasure> = {}): ToolbarItemMeasure =>
    ({ id, width, priority: 0, ...extra });
  // The default layout at 1366 px: a Bible pane about 645 px wide.
  const bar = [
    item('back', 80, { priority: 3, compactWidth: 40, labelRank: 3 }),
    item('forward', 95, { priority: 2, compactWidth: 40, labelRank: 2 }),
    item('history', 90, { priority: 4, compactWidth: 40, labelRank: 4 }),
    item('bookmarks', 120, { pinned: true, compactWidth: 56, labelRank: 5, keepLabel: true }),
    item('reference', 80, { priority: 5, late: true }),
    item('version', 60, { pinned: true }),
    item('display', 100, { priority: 6, late: true }),
    item('parallel', 80, { priority: 1 }),
    item('marks', 90, { priority: 4 }),
    item('settings', 70, { pinned: true, compactWidth: 40, labelRank: 6, keepLabel: true }),
    item('prev', 100, { priority: 4, late: true, compactWidth: 40, labelRank: 1 }),
    item('next', 80, { priority: 4, late: true, compactWidth: 40, labelRank: 1 }),
  ];

  it('moves History and Keywords under More and keeps the words', () => {
    const r = computeToolbarOverflow(bar, 645, 84);
    expect(r.visible).toEqual(['bookmarks', 'reference', 'version', 'display', 'settings', 'prev', 'next']);
    expect(r.overflow).toEqual(['back', 'forward', 'history', 'parallel', 'marks']);
    expect(r.compactIds).toEqual(['prev', 'next']);
  });

  it('keeps History and Keywords out when the window is wide enough', () => {
    expect(computeToolbarOverflow(bar, 1100, 84).overflow).toEqual([]);
  });

  it('drops the words rather than a late item when they cannot fit', () => {
    const r = computeToolbarOverflow(bar, 520, 84);
    expect(r.visible).toContain('display');
    expect(r.visible).toContain('reference');
    expect(r.compactIds).toContain('bookmarks');
  });
});
