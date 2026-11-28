import { describe, expect, it } from 'vitest';
import { DayAggregator, foldDay } from '../aggregator.js';
import { DailyUniques } from '../uniques.js';
import type { Place } from '../types.js';

const austin: Place = { country: 'US', region: 'Texas', city: 'Austin', lat: 30.27, lon: -97.74 };
let n = 0;
function add(agg: DayAggregator, place: Place, o: { restricted?: boolean; events?: any[]; ref?: string } = {}) {
  agg.record('v' + n++, place, o.restricted ?? false, 'phone', 2, o.events ?? [], 'en', o.ref);
}

describe('foldDay', () => {
  it('applies k to regions and cities and never leaves a small row', () => {
    const agg = new DayAggregator();
    for (let i = 0; i < 30; i++) add(agg, austin);
    for (let i = 0; i < 3; i++) add(agg, { country: 'US', region: 'Texas', city: 'Smallville' });
    for (let i = 0; i < 4; i++) add(agg, { country: 'US', region: 'Wyoming', city: 'Tiny' });
    for (let i = 0; i < 2; i++) add(agg, { country: 'KP', region: null, city: null }, { restricted: true });
    const f = foldDay(agg, { k: 10 });
    for (const g of f.geo) if (g.region !== '') expect(g.count).toBeGreaterThanOrEqual(10 * (g.metric === 'views' ? 1 : 1));
    expect(f.geo.filter((g) => g.region !== '' && g.metric === 'visitors' && g.count < 10)).toEqual([]);
    expect(f.geo.find((g) => g.city === 'Smallville')).toBeUndefined();
    expect(f.geo.find((g) => g.region === 'Wyoming')).toBeUndefined();
    expect(f.geo.find((g) => g.country === 'US' && g.region === '' && g.metric === 'visitors')!.count).toBe(37);
    expect(f.geo.find((g) => g.city === 'Austin' && g.metric === 'visitors')!.count).toBe(30);
    expect(f.geo.filter((g) => g.country === 'KP').map((g) => g.region + g.city)).toEqual(['', '']);
    expect(f.places).toEqual([{ country: 'US', region: 'Texas', city: 'Austin', lat: 30.3, lon: -97.7 }]);
  });

  it('caps keys to other and limits per-country counts', () => {
    const agg = new DayAggregator();
    for (let i = 0; i < 12; i++) add(agg, austin, { events: [{ metric: 'feature', key: 'f' + i }] });
    for (let i = 0; i < 70; i++) add(agg, { country: 'DE', region: null, city: null }, { events: [{ metric: 'feature', key: 'x' + i }] });
    for (let i = 0; i < 5; i++) add(agg, { country: 'FR', region: null, city: null }, { events: [{ metric: 'chapter', key: '1.1' }] });
    for (let i = 0; i < 3; i++) add(agg, { country: 'KP', region: null, city: null }, { restricted: true, events: [{ metric: 'chapter', key: '1.1' }] });
    const f = foldDay(agg, { k: 10 });
    const feats = f.counts.filter((c) => c.scope === '' && c.metric === 'feature');
    expect(feats.length).toBeLessThanOrEqual(65);
    expect(feats.find((c) => c.key === 'other')).toBeTruthy();
    expect(f.counts.some((c) => c.scope === 'US')).toBe(true);
    expect(f.counts.some((c) => c.scope === 'DE')).toBe(true);
    expect(f.counts.some((c) => c.scope === 'FR')).toBe(false);
    expect(f.counts.some((c) => c.scope === 'KP')).toBe(false);
    expect(f.counts.find((c) => c.scope === '' && c.metric === 'chapter' && c.key === '1.1')!.count).toBe(8);
  });

  it('folds small referrers into other and adds base', () => {
    const agg = new DayAggregator();
    for (let i = 0; i < 12; i++) add(agg, austin, { ref: 'google.com' });
    add(agg, austin, { ref: 'tiny.example' });
    const base = foldDay(agg, { k: 10 });
    expect(base.counts.find((c) => c.metric === 'referrer' && c.key === 'tiny.example')).toBeUndefined();
    expect(base.counts.find((c) => c.metric === 'referrer' && c.key === 'other')!.count).toBe(1);
    const agg2 = new DayAggregator();
    for (let i = 0; i < 2; i++) add(agg2, austin);
    const f = foldDay(agg2, { k: 10, base });
    expect(f.geo.find((g) => g.city === 'Austin' && g.metric === 'visitors')!.count).toBe(15);
    expect(f.counts.find((c) => c.scope === '' && c.metric === 'visitors')!.count).toBe(15);
  });
});

describe('DailyUniques', () => {
  it('changes keys on rollover', () => {
    const u = new DailyUniques({ day: '2026-01-01' });
    const a = u.visitorKey('1.2.3.4', 'ua', 's');
    expect(u.visitorKey('1.2.3.4', 'ua', 's')).toBe(a);
    u.rollover('2026-01-02');
    expect(u.visitorKey('1.2.3.4', 'ua', 's')).not.toBe(a);
  });
});
