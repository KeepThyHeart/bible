import { describe, it, expect, beforeEach, vi } from 'vitest';

const getVerses = vi.fn();
vi.mock('./electronAPI', () => ({ bibleAPI: { getVerses: (...a: unknown[]) => getVerses(...a) } }));

import { fetchResultVerses, fetchResultPassages, mergePassages, buildCopyPayload } from './searchResultCopy';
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

  describe('several results', () => {
    const rom = (verse: number): CachedVerse => ({
      verse_id: 45008000 + verse, book_number: 45, chapter: 8, verse, text: `Rom ${verse}`, text_html: `Rom ${verse}`,
    });
    const labels = { verseHeading: 'Verse {verse}', commentPlaceholder: '' };

    it('merges consecutive verses of a chapter into one passage and keeps others apart, in the order given', () => {
      expect(mergePassages([[v(16)], [v(17)], [rom(28)]]).map(p => p.map(x => x.verse))).toEqual([[16, 17], [28]]);
      expect(mergePassages([[v(16)], [v(18)]]).map(p => p.map(x => x.verse))).toEqual([[16], [18]]);
      expect(mergePassages([[rom(28)], [v(16)]]).map(p => p[0].book_number)).toEqual([45, 43]);
    });

    it('drops a verse an earlier result already covered', () => {
      expect(mergePassages([[v(16), v(17)], [v(17)], [v(17), v(18)]]).map(p => p.map(x => x.verse))).toEqual([[16, 17, 18]]);
    });

    it('fetches each result by its own range (never the span between far-apart results)', async () => {
      getVerses.mockImplementation(async (_m: string, a: number) => (a >= 45000000 ? [rom(28)] : [v(16), v(17)]));
      const { passages } = await fetchResultPassages(
        [{ verseId: 43003016, module: 'KJV' }, { verseId: 43003017 }, { verseId: 45008028 }],
        'ESV',
      );
      expect(getVerses).toHaveBeenCalledTimes(3);
      expect(passages.map(p => p.map(x => x.verse))).toEqual([[16, 17], [28]]);
    });

    it('renders each passage with its own reference, blank-line separated (Reference first)', () => {
      const { text, html } = buildCopyPayload([[v(16), v(17)], [rom(28)]], 'KJV', labels);
      expect(text).toBe('John 3:16 (KJV) Text 16\n17 Text 17\n\nRomans 8:28 (KJV) Rom 28');
      expect(html).toContain('<strong>John 3:16');
      expect(html).toContain('<strong>Romans 8:28');
    });

    it('renders each passage in a plain format too', () => {
      localStorage.setItem('bible-desktop-last-copy-format', 'blockquote');
      const { text } = buildCopyPayload([[v(16)], [rom(28)]], 'KJV', labels);
      const one = buildCopyPayload([[v(16)]], 'KJV', labels).text.replace(/\n+$/, '');
      const two = buildCopyPayload([[rom(28)]], 'KJV', labels).text.replace(/\n+$/, '');
      expect(text).toBe(`${one}\n\n${two}`);
    });

    it('a single passage is byte-identical to the flat call', () => {
      expect(buildCopyPayload([[v(16), v(17)]], 'KJV', labels)).toEqual(buildCopyPayload([v(16), v(17)], 'KJV', labels));
    });
  });
});
