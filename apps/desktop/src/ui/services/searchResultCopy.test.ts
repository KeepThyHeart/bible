import { describe, it, expect, beforeEach, vi } from 'vitest';

const getVerses = vi.fn();
vi.mock('./electronAPI', () => ({ bibleAPI: { getVerses: (...a: unknown[]) => getVerses(...a) } }));

import { fetchResultVerses, buildCopyPayload } from './searchResultCopy';
import type { CachedVerse } from './verseFetchCache';

const v = (verse: number): CachedVerse => ({
  verse_id: 43003000 + verse, book_number: 43, chapter: 3, verse, text: `Text ${verse}`, text_html: `Text ${verse}`,
});

describe('searchResultCopy', () => {
  beforeEach(() => {
    localStorage.clear();
    getVerses.mockReset();
  });

  it('narrows a multi-verse result to the verses it names', async () => {
    getVerses.mockResolvedValue([v(16), v(17), v(18)]);
    const { verses, module } = await fetchResultVerses(
      [{ verseId: 43003016, verseIds: [43003016, 43003018], module: 'KJV' }],
      'ESV',
    );
    expect(getVerses).toHaveBeenCalledWith('KJV', 43003016, 43003018);
    expect(verses.map(x => x.verse)).toEqual([16, 18]);
    expect(module).toBe('KJV');
  });

  it('uses the Reference first shape by default, bold in HTML and bare in plain text', () => {
    const { text, html } = buildCopyPayload([v(16), v(17)], 'KJV', { verseHeading: 'Verse {verse}', commentPlaceholder: '' });
    expect(text).toBe('John 3:16 (KJV) Text 16\n17 Text 17');
    expect(html).toContain('<strong>');
    expect(html).toContain('<br>');
  });

  it('keeps a format the user already chose', () => {
    localStorage.setItem('bible-desktop-last-copy-format', 'blockquote');
    const { text, html } = buildCopyPayload([v(16)], 'KJV', { verseHeading: '', commentPlaceholder: '' });
    expect(html ?? '').not.toContain('<strong>');
    expect(text).not.toContain('**');
    expect(text).toContain('Text 16');
  });
});
