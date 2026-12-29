import { describe, it, expect } from 'vitest';
import { formatListenLink, parseListenLink, LISTEN_LINK_MAX_PASSAGES } from './listenLink';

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
    expect(url).toBe('https://bible.example.org/x/#/@listen/1/KJV/43.3');
    expect(url).not.toContain('token');
  });
  it('rejects the whole link on any bad part', () => {
    const ok = '#/@listen/1/KJV/43.3,19.23';
    expect(parseListenLink(ok)).not.toBeNull();
    for (const bad of [
      '#/@listen/2/KJV/43.3', '#/@listen/1/K J V/43.3', '#/@listen/1/KJV/43.99', '#/@listen/1/KJV/67.1', '#/@listen/1/KJV/0.1',
      '#/@listen/1/KJV/43.3,x', '#/@listen/1/KJV/43.3.9.2.1', '#/@listen/1/KJV/43.3.5.3.2', '#/@listen/1/KJV/43.3/0', '#/@listen/1/KJV/43.3/5/not-a-plan',
      '#/@listen/1/KJV/43.3/5/x/y', '#/@listen/1/KJV/', '#/@listen/1/KJV', '#/other', '', '#/@listen/1/KJV/43.3.1.4294967296',
      `#/@listen/1/KJV/${Array(LISTEN_LINK_MAX_PASSAGES + 1).fill('43.3').join(',')}`, `#/@listen/1/KJV/43.3/${'9'.repeat(500)}`,
    ]) expect(parseListenLink(bad), bad).toBeNull();
  });
  it('accepts a hash without the leading #', () => {
    expect(parseListenLink('/@listen/1/KJV/43.3')).toMatchObject({ translation: 'KJV' });
  });
});
