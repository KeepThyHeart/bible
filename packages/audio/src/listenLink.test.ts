import { describe, it, expect } from 'vitest';
import { ReadingPlans } from '@bible/core/browser';
import type { AudioPassage } from './passageQueue';
import { formatListenLink, parseListenLink, LISTEN_LINK_MAX_PASSAGES, LINK_PLANS, encodePassages } from './listenLink';

const toB64 = (b: number[]) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hashOf = (u: string) => new URL(u).hash;

describe('listen link', () => {
  const link = {
    translation: 'KJV', day: 12, plan: 'chronological-1y',
    passages: [{ book: 18, chapter: 1, verse: 1, endVerse: 12 }, { book: 19, chapter: 1 }, { book: 1, chapter: 3, verse: 5, endChapter: 4, endVerse: 2 }],
  };
  it('round-trips through the fragment', () => {
    const url = formatListenLink('https://bible.example.org/app/', link);
    expect(url.startsWith('https://bible.example.org/app/#/@listen/1/KJV/')).toBe(true);
    expect(parseListenLink(hashOf(url))).toEqual(link);
  });
  it('holds only the reading: no query, no ids', () => {
    const url = formatListenLink('https://bible.example.org/x?token=abc#frag', { translation: 'KJV', passages: [{ book: 43, chapter: 3 }] });
    expect(url).toBe(`https://bible.example.org/x/#/@listen/1/KJV/${encodePassages([{ book: 43, chapter: 3 }])}`);
    expect(url).not.toContain('token');
  });
  it('rejects the whole link on any bad part', () => {
    const e = (ps: AudioPassage[]) => encodePassages(ps);
    const ok = `#/@listen/1/KJV/${e([{ book: 43, chapter: 3 }, { book: 19, chapter: 23 }])}`;
    expect(parseListenLink(ok)).not.toBeNull();
    const raw = (bytes: number[]) => toB64(bytes);
    for (const bad of [
      '#/@listen/2/KJV/' + e([{ book: 43, chapter: 3 }]), '#/@listen/1/K J V/' + e([{ book: 43, chapter: 3 }]),
      `#/@listen/1/KJV/${raw([0, 43, 99])}`, `#/@listen/1/KJV/${raw([0, 67, 1])}`, `#/@listen/1/KJV/${raw([0, 0, 1])}`,
      `#/@listen/1/KJV/${raw([8, 43, 3])}`, `#/@listen/1/KJV/${raw([1, 43, 3])}`, `#/@listen/1/KJV/${raw([1, 43, 3, 0])}`,
      `#/@listen/1/KJV/${raw([6, 43, 3, 2, 1])}`, `#/@listen/1/KJV/${raw([5, 43, 3, 9, 2])}`, `#/@listen/1/KJV/${raw([0, 43, 3, 0])}`,
      `${ok}/0`, `${ok}/5/not-a-plan`, `${ok}/5/99`, `${ok}/5/0`, `${ok}/5/x/y`, '#/@listen/1/KJV/', '#/@listen/1/KJV', '#/other', '',
      '#/@listen/1/KJV/43.3', '#/@listen/1/KJV/a', '#/@listen/1/KJV/!!!!',
      `#/@listen/1/KJV/${e(Array(LISTEN_LINK_MAX_PASSAGES + 1).fill({ book: 43, chapter: 3 }))}`, `${ok}/${'9'.repeat(500)}`,
    ]) expect(parseListenLink(bad), bad).toBeNull();
  });
  it('accepts a hash without the leading #', () => {
    expect(parseListenLink(`/@listen/1/KJV/${encodePassages([{ book: 43, chapter: 3 }])}`)).toMatchObject({ translation: 'KJV' });
  });
  it('the most passages the cap allows still parse', () => {
    const ps: AudioPassage[] = Array.from({ length: LISTEN_LINK_MAX_PASSAGES }, (_, i) => ({ book: 19, chapter: 1 + i, verse: 1, endVerse: 5 }));
    expect(parseListenLink(hashOf(formatListenLink('https://b.example.org/', { translation: 'KJV', passages: ps })))?.passages).toEqual(ps);
  });
});

describe('every day of every stock plan', () => {
  const BASE = 'https://bible.keepthyheart.example.org/app/'; // a realistic, rather long web address
  it('LINK_PLANS names every stock plan', () => {
    for (const id of ReadingPlans.stockPlanIds()) expect(LINK_PLANS).toContain(id);
  });
  it('builds, parses back to the same passages and fits a QR code (216 bytes)', () => {
    let days = 0; let busiest = 0;
    for (const id of ReadingPlans.stockPlanIds()) {
      const def = ReadingPlans.getStockPlan(ReadingPlans.stockPlanKey(id))!;
      def.days.forEach((d, i) => {
        const passages = d.readings.flatMap(r => ReadingPlans.readingToPassages(r)) as AudioPassage[];
        if (passages.length === 0) return;
        busiest = Math.max(busiest, passages.length);
        const url = formatListenLink(BASE, { translation: 'KJV', day: i + 1, plan: id, passages });
        expect(new TextEncoder().encode(url).length, `${id} day ${i + 1}`).toBeLessThanOrEqual(216);
        const back = parseListenLink(url.slice(url.indexOf('#')));
        expect(back, `${id} day ${i + 1}`).toEqual({ translation: 'KJV', day: i + 1, plan: id, passages });
        days++;
      });
    }
    expect(days).toBeGreaterThan(1000);
    expect(busiest).toBeLessThanOrEqual(LISTEN_LINK_MAX_PASSAGES / 2); // room to spare
  });
});
