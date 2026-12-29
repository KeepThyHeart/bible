import { describe, it, expect, vi } from 'vitest';
import { passageText } from './AudioUpNext';
import { resumeButtonText, resumeTexts } from './AudioResume';

vi.mock('../../../stores/moduleStore', () => ({ moduleStore: { getBookName: (b: number) => ({ 18: 'Job', 43: 'John' } as Record<number, string>)[b] } }));

describe('what the up-next line says', () => {
  it('names a reading with its verses', () => {
    expect(passageText({ book: 18, chapter: 1, verse: 6, endVerse: 12 })).toBe('Job 1:6\u201312');
    expect(passageText({ book: 43, chapter: 3 })).toBe('John 3');
    expect(passageText({ book: 43, chapter: 3, endChapter: 5 })).toBe('John 3\u20135');
    expect(passageText({ book: 43, chapter: 3, verse: 16, endChapter: 4, endVerse: 2 })).toBe('John 3:16\u20134:2');
  });
});

describe('the player opened by a listening link', () => {
  const t = (k: string) => (k === 'audio.play' ? 'Play' : k === 'audio.resume.play' ? 'Resume' : k);
  const offer = { tabId: 'a', moduleAbbr: 'KJV', book: 43, chapter: 3, verse: 1 };
  it('offers Play, not Resume', () => {
    expect(resumeTexts({ ...offer, reason: 'linked' }, t).button).toBe('Play');
    expect(resumeButtonText({ ...offer, reason: 'linked' }, t)).toBe('Play');
    expect(resumeTexts({ ...offer, reason: 'restored' }, t).button).toBe('Resume');
  });
});
