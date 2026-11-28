import { describe, expect, it } from 'vitest';
import { DayAggregator, foldDay } from '../aggregator.js';
import { DailyUniques } from '../uniques.js';
import type { CountEvent, Place } from '../types.js';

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
    for (let i = 0; i < 20; i++) add(agg, { country: 'KP', region: null, city: null }, { restricted: true, events: [{ metric: 'chapter', key: '1.1' }] });
    const f = foldDay(agg, { k: 10 });
    const feats = f.counts.filter((c) => c.scope === '' && c.metric === 'feature');
    expect(feats.length).toBeLessThanOrEqual(65);
    expect(feats.find((c) => c.key === 'other')).toBeTruthy();
    expect(f.counts.some((c) => c.scope === 'US')).toBe(true);
    expect(f.counts.some((c) => c.scope === 'DE')).toBe(true);
    expect(f.counts.some((c) => c.scope === 'FR')).toBe(false);
    expect(f.counts.some((c) => c.scope === 'KP')).toBe(false);
    expect(f.counts.find((c) => c.scope === '' && c.metric === 'chapter' && c.key === '1.1')!.count).toBe(25);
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

  describe('complementary suppression', () => {
    const cc = (c: string): Place => ({ country: c, region: null, city: null });
    const ev = [{ metric: 'chapter', key: '1.1' }];
    const scopes = (f: ReturnType<typeof foldDay>) => [...new Set(f.counts.filter((c) => c.scope !== '').map((c) => c.scope))].sort();

    it('drops all per-country rows when hidden visitors are fewer than k (one restricted visitor)', () => {
      const agg = new DayAggregator();
      for (let i = 0; i < 10; i++) add(agg, cc('DE'), { events: ev });
      add(agg, cc('KP'), { restricted: true, events: ev });
      expect(scopes(foldDay(agg, { k: 10 }))).toEqual([]);
    });
    it('same for one unknown-country visitor and for a country below k', () => {
      const a = new DayAggregator();
      for (let i = 0; i < 10; i++) add(a, cc('DE'), { events: ev });
      add(a, { country: null, region: null, city: null }, { events: ev });
      expect(scopes(foldDay(a, { k: 10 }))).toEqual([]);
      const b = new DayAggregator();
      for (let i = 0; i < 10; i++) add(b, cc('DE'), { events: ev });
      for (let i = 0; i < 3; i++) add(b, cc('FR'), { events: ev });
      expect(scopes(foldDay(b, { k: 10 }))).toEqual([]);
    });
    it('drops the smallest emitted country until the remainder is 0 or >= k', () => {
      const agg = new DayAggregator();
      for (let i = 0; i < 12; i++) add(agg, cc('DE'), { events: ev });
      for (let i = 0; i < 30; i++) add(agg, cc('GB'), { events: ev });
      for (let i = 0; i < 3; i++) add(agg, cc('KP'), { restricted: true, events: ev });
      expect(scopes(foldDay(agg, { k: 10 }))).toEqual(['GB']);
    });
    it('keeps everything when the hidden visitors are at least k, or none', () => {
      const agg = new DayAggregator();
      for (let i = 0; i < 12; i++) add(agg, cc('DE'), { events: ev });
      for (let i = 0; i < 30; i++) add(agg, cc('GB'), { events: ev });
      for (let i = 0; i < 10; i++) add(agg, cc('KP'), { restricted: true, events: ev });
      expect(scopes(foldDay(agg, { k: 10 }))).toEqual(['DE', 'GB']);
      const none = new DayAggregator();
      for (let i = 0; i < 12; i++) add(none, cc('DE'), { events: ev });
      expect(scopes(foldDay(none, { k: 10 }))).toEqual(['DE']);
    });
    it('treats opts.restricted countries as restricted, including rows from the base', () => {
      const agg = new DayAggregator();
      for (let i = 0; i < 12; i++) add(agg, cc('DE'), { events: ev });
      for (let i = 0; i < 12; i++) add(agg, cc('RU'), { events: ev });
      const f = foldDay(agg, { k: 10, restricted: new Set(['RU']) });
      expect(scopes(f)).toEqual(['DE']);
      const base = foldDay(agg, { k: 10 });
      const g = foldDay(new DayAggregator(), { k: 10, base, restricted: new Set(['RU']) });
      expect(g.counts.some((c) => c.scope === 'RU')).toBe(false);
      expect(g.geo.filter((x) => x.country === 'RU').map((x) => x.region + x.city)).toEqual(['', '']);
    });
  });

  it('counts distinct visitors per referrer and per lang, folding small ones into other', () => {
    const agg = new DayAggregator();
    // one visitor, many beacons: still one visitor for the referrer
    for (let i = 0; i < 5; i++) agg.record('same', austin, false, 'phone', 1, [], 'en', 'solo.example');
    for (let i = 0; i < 12; i++) add(agg, austin, { ref: 'big.example' });
    const f = foldDay(agg, { k: 10 });
    const ref = (key: string) => f.counts.find((c) => c.metric === 'referrer' && c.key === key)?.count;
    expect(ref('big.example')).toBe(12);
    expect(ref('solo.example')).toBeUndefined();
    expect(ref('other')).toBe(1);
    expect(f.counts.find((c) => c.metric === 'lang' && c.key === 'en')!.count).toBe(13);
    const a2 = new DayAggregator();
    for (let i = 0; i < 12; i++) a2.record('v' + i, austin, false, 'phone', 1, [], 'en');
    a2.record('x', austin, false, 'phone', 1, [], 'fr');
    const g = foldDay(a2, { k: 10 });
    expect(g.counts.find((c) => c.metric === 'lang' && c.key === 'fr')).toBeUndefined();
    expect(g.counts.find((c) => c.metric === 'lang' && c.key === 'other')!.count).toBe(1);
  });

  const noRows = { country: 'BR', region: null, city: null } as Place;
  const ev = [{ metric: 'feature', key: 'f1' }];

  it('S-A: a published country with no events still counts as published for complementary suppression', () => {
    const agg = new DayAggregator();
    for (let i = 0; i < 50; i++) add(agg, austin, { events: ev });
    for (let i = 0; i < 15; i++) add(agg, noRows); // BR: views only
    for (let i = 0; i < 2; i++) add(agg, { country: 'IR', region: null, city: null }, { restricted: true, events: ev });
    const f = foldDay(agg, { k: 10 });
    // pool before: IR 2 < k, so BR (published, no rows) joins the hidden pool: 17 >= k; US rows stay
    expect(f.counts.some((c) => c.scope === 'US')).toBe(true);
    expect(f.counts.some((c) => c.scope === 'BR')).toBe(false);
    const total = f.counts.find((c) => c.scope === '' && c.metric === 'visitors')!.count;
    const usV = f.geo.find((g) => g.country === 'US' && g.region === '' && g.metric === 'visitors')!.count;
    expect(total - usV).toBeGreaterThanOrEqual(10);
  });

  it('S-C: a small day keeps only the totals and the country geo rows', () => {
    const agg = new DayAggregator();
    for (let i = 0; i < 6; i++) add(agg, austin, { events: [{ metric: 'chapter', key: '1.1' }, { metric: 'translation', key: 'KJV' }], ref: 'x.example' });
    const f = foldDay(agg, { k: 10 });
    expect(f.counts.map((c) => c.metric).sort()).toEqual(['views', 'visitors']);
    expect(f.geo.every((g) => g.region === '')).toBe(true);
    expect(f.geo.find((g) => g.country === 'US' && g.metric === 'visitors')!.count).toBe(6);
  });

  it('S-C: translations count distinct visitors and small keys fold into other', () => {
    const agg = new DayAggregator();
    const t = (key: string): CountEvent => ({ metric: 'translation', key });
    for (let i = 0; i < 12; i++) agg.record('v' + i, austin, false, 'phone', 1, [t('KJV'), t('KJV'), t('KJV')], 'en');
    for (let i = 0; i < 3; i++) agg.record('w' + i, austin, false, 'phone', 1, [t('RARE')], 'en');
    const f = foldDay(agg, { k: 10 });
    const site = f.counts.filter((c) => c.scope === '' && c.metric === 'translation');
    expect(site.find((c) => c.key === 'KJV')!.count).toBe(12);
    expect(site.find((c) => c.key === 'RARE')).toBeUndefined();
    expect(site.find((c) => c.key === 'other')!.count).toBe(3);
    const us = f.counts.filter((c) => c.scope === 'US' && c.metric === 'translation');
    expect(us.find((c) => c.key === 'KJV')!.count).toBe(12);
    expect(us.find((c) => c.key === 'RARE')).toBeUndefined();
  });

  it('restart: a >= k country without stored rows stays suppressed for the rest of the day', () => {
    const a1 = new DayAggregator();
    for (let i = 0; i < 40; i++) add(a1, austin, { events: ev });
    for (let i = 0; i < 12; i++) add(a1, noRows); // BR >= k, no events
    const base = foldDay(a1, { k: 10 });
    expect(base.counts.some((c) => c.scope === 'BR')).toBe(false);
    const a2 = new DayAggregator();
    for (let i = 0; i < 3; i++) add(a2, noRows, { events: ev });
    for (let i = 0; i < 2; i++) add(a2, { country: 'IR', region: null, city: null }, { restricted: true, events: ev });
    const f = foldDay(a2, { k: 10, base });
    expect(f.counts.some((c) => c.scope === 'BR')).toBe(false);
    // BR (15) and IR (2) form the hidden pool of 17 >= k; US rows are published
    expect(f.counts.some((c) => c.scope === 'US')).toBe(true);
    const total = f.counts.find((c) => c.scope === '' && c.metric === 'visitors')!.count;
    const usV = f.geo.find((g) => g.country === 'US' && g.region === '' && g.metric === 'visitors')!.count;
    expect(total - usV).toBeGreaterThanOrEqual(10);
  });
});
