import { describe, it, expect } from 'vitest';
import { feature } from 'topojson-client';
import worldTopo from 'world-atlas/countries-110m.json';
import { niceTicks } from '../ticks';
import { toCsv } from '../csv';
import { ISO2_TO_NUMERIC, featureIso2 } from '../isoNumeric';
import { delta, fmtRange, presetRange } from '../format';

describe('niceTicks', () => {
  it('rounds to 0/40/80/120/160 for a max of 144', () => {
    expect(niceTicks(144)).toEqual([0, 40, 80, 120, 160]);
  });
  it('covers the max with round steps', () => {
    for (const max of [1, 3, 7, 10, 23, 99, 100, 101, 450, 1234, 98765]) {
      const t = niceTicks(max);
      expect(t[0]).toBe(0);
      expect(t[t.length - 1]).toBeGreaterThanOrEqual(max);
      const step = t[1] - t[0];
      t.forEach((v, i) => expect(v).toBe(i * step));
      expect(t.length).toBeLessThanOrEqual(7);
      expect(Number.isInteger(step)).toBe(true);
    }
  });
  it('handles empty and zero data', () => {
    expect(niceTicks(0)).toEqual([0, 1]);
    expect(niceTicks(NaN)).toEqual([0, 1]);
    expect(niceTicks(-5)).toEqual([0, 1]);
  });
  it('small maxima get integer ticks', () => {
    expect(niceTicks(3)).toEqual([0, 1, 2, 3, 4].slice(0, niceTicks(3).length));
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
  });
});

describe('toCsv', () => {
  it('writes a header row and plain fields', () => {
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('a,b\r\n1,x\r\n');
  });
  it('quotes commas, quotes and newlines', () => {
    expect(toCsv(['name'], [['Smith, J'], ['say "hi"'], ['two\nlines']])).toBe('name\r\n"Smith, J"\r\n"say ""hi"""\r\n"two\nlines"\r\n');
  });
  it('writes empty cells for null/undefined and zero as 0', () => {
    expect(toCsv(['a', 'b', 'c'], [[null, undefined, 0]])).toBe('a,b,c\r\n,,0\r\n');
  });
  it('quotes the header too', () => {
    expect(toCsv(['a,b'], [])).toBe('"a,b"\r\n');
  });
});

describe('ISO map', () => {
  const geoms = (worldTopo as any).objects.countries.geometries as Array<{ id?: string; properties: { name: string } }>;
  it('knows every world-atlas shape that has an id', () => {
    const numerics = new Set(Object.values(ISO2_TO_NUMERIC));
    for (const g of geoms) if (g.id !== undefined) expect(numerics.has(String(g.id)), g.properties.name).toBe(true);
  });
  it('maps ids back to ISO2 and Kosovo by name', () => {
    const f = (feature(worldTopo as any, (worldTopo as any).objects.countries) as any).features;
    const us = f.find((x: any) => x.properties.name === 'United States of America');
    expect(featureIso2(us.id, us.properties.name)).toBe('US');
    expect(featureIso2(undefined, 'Kosovo')).toBe('XK');
    expect(featureIso2('004')).toBe('AF');
    expect(featureIso2(4)).toBe('AF');
  });
  it('has unique numerics', () => {
    const v = Object.values(ISO2_TO_NUMERIC);
    expect(new Set(v).size).toBe(v.length);
  });
});

describe('format', () => {
  it('presets end on the last closed day', () => {
    expect(presetRange('7d', '2026-11-27')).toEqual({ from: '2026-11-21', to: '2026-11-27' });
    expect(presetRange('yesterday', '2026-11-27')).toEqual({ from: '2026-11-27', to: '2026-11-27' });
  });
  it('formats ranges and deltas', () => {
    expect(fmtRange('2026-11-22', '2026-11-28')).toBe('Nov 22 – Nov 28, 2026');
    expect(delta(112, 100)).toEqual({ text: '▲ 12%', dir: 'up' });
    expect(delta(97, 100)).toEqual({ text: '▼ 3%', dir: 'down' });
    expect(delta(5, undefined)).toBeNull();
  });
});
