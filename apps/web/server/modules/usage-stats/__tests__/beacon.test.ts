import { describe, expect, it } from 'vitest';
import { parseBeacon } from '../beacon.js';

const j = (o: unknown) => JSON.stringify(o);

describe('parseBeacon', () => {
  it('parses the design example', () => {
    const r = parseBeacon(j({ v: 1, lang: 'en', ref: 'www.Google.com', events: [{ t: 'view' }, { t: 'chapter', b: 43, c: 3, tr: 'KJV' }, { t: 'search', k: 'keyword' }, { t: 'feature', k: 'quiz' }] }));
    expect(r).toEqual({
      views: 1,
      lang: 'en',
      referrer: 'google.com',
      events: [
        { metric: 'chapter', key: '43.3' },
        { metric: 'translation', key: 'KJV' },
        { metric: 'search', key: 'keyword' },
        { metric: 'feature', key: 'quiz' },
      ],
    });
  });
  it('accepts an already-parsed object', () => {
    expect(parseBeacon({ v: 1, events: [{ t: 'view' }] })).toEqual({ views: 1, events: [] });
  });
  it('rejects bad shapes', () => {
    for (const b of [null, 5, [], 'nope', j({ v: 2, events: [{ t: 'view' }] }), j({ v: 1 }), j({ v: 1, events: [] }), j({ v: 1, events: [{ t: 'bogus' }] })]) {
      expect(parseBeacon(b)).toBeNull();
    }
  });
  it('enforces size and event limits', () => {
    expect(parseBeacon(j({ v: 1, events: Array(51).fill({ t: 'view' }) }))).toBeNull();
    expect(parseBeacon(j({ v: 1, events: [{ t: 'view' }], pad: 'x'.repeat(5000) }))).toBeNull();
    expect(parseBeacon(j({ v: 1, events: Array(50).fill({ t: 'view' }) }))?.views).toBe(10);
  });
  it('drops invalid fields one by one', () => {
    const r = parseBeacon(j({
      v: 1, lang: 'EN!', ref: 'http://evil.com/path?q=1',
      events: [
        { t: 'chapter', b: 67, c: 1, tr: 'KJV' },
        { t: 'chapter', b: 1, c: 151 },
        { t: 'chapter', b: 1, c: 1, tr: 'bad tr!' },
        { t: 'search', k: 'free text query' },
        { t: 'feature', k: 'Quiz' },
        { t: 'feature', k: 'not-a-feature' },
        { t: 'feature', k: 'study' },
        { t: 'chapter', b: 31, c: 2 },
      ],
    }));
    expect(r).toEqual({ views: 0, events: [{ metric: 'chapter', key: '1.1' }, { metric: 'feature', key: 'study' }] });
  });
  it('bounds chapters by the real chapter count of the book', () => {
    const r = parseBeacon(j({ v: 1, events: [{ t: 'chapter', b: 19, c: 150 }, { t: 'chapter', b: 19, c: 151 }, { t: 'chapter', b: 31, c: 1 }, { t: 'chapter', b: 31, c: 2 }, { t: 'chapter', b: 1, c: 51 }] }));
    expect(r?.events.map((e) => e.key)).toEqual(['19.150', '31.1']);
  });
  it('keeps a translation only when it is installed (case-insensitive, canonical key)', () => {
    const ev = [{ t: 'chapter', b: 1, c: 1, tr: 'kjv' }, { t: 'chapter', b: 1, c: 2, tr: 'Made-up' }];
    const r = parseBeacon(j({ v: 1, events: ev }), { translationOf: (t) => (t.toLowerCase() === 'kjv' ? 'KJV' : undefined) });
    expect(r?.events).toEqual([
      { metric: 'chapter', key: '1.1' }, { metric: 'translation', key: 'KJV' }, { metric: 'chapter', key: '1.2' },
    ]);
  });
  it('never reads free text', () => {
    const r = parseBeacon(j({ v: 1, q: 'secret query', events: [{ t: 'search', k: 'keyword', q: 'love', text: 'x' }, { t: 'view', ua: 'x' }] }));
    expect(JSON.stringify(r)).not.toMatch(/secret|love/);
  });
  it('rejects referrers that are not plain hostnames', () => {
    expect(parseBeacon(j({ v: 1, ref: 'a.com:8080', events: [{ t: 'view' }] }))?.referrer).toBeUndefined();
    expect(parseBeacon(j({ v: 1, ref: 'a'.repeat(101), events: [{ t: 'view' }] }))?.referrer).toBeUndefined();
  });
});
