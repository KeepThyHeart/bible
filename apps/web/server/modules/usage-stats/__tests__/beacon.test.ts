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
        { t: 'feature', k: 'ok-1' },
      ],
    }));
    expect(r).toEqual({ views: 0, events: [{ metric: 'chapter', key: '1.1' }, { metric: 'feature', key: 'ok-1' }] });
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
