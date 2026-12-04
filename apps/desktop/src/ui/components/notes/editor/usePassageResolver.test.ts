import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const fetched: Array<[number, number]> = [];
vi.mock('../../../services/verseFetchCache', () => ({
  getVersesCached: async (_v: string, start: number, end: number) => {
    fetched.push([start, end]);
    return [{ verse_id: start, book_number: Math.floor(start / 1e6), chapter: Math.floor(start / 1000) % 1000, verse: start % 1000, text: 't' }];
  },
}));

import { usePassageResolver } from './usePassageResolver';

async function resolveTo(text: string) {
  const { result } = renderHook(() =>
    usePassageResolver({ enabled: true, initialReference: '', initialTranslation: 'KJV' }));
  act(() => result.current.setReference(text));
  await waitFor(() => expect(['ok', 'invalid', 'notfound', 'noTranslation']).toContain(result.current.status), { timeout: 2000 });
  return result.current.status;
}

describe('usePassageResolver lists (B-020)', () => {
  it.each(['Rom 8:28-30, 38-39', 'Rom 8:28, 9:1', 'John 3:16; Rom 8:28'])('accepts %s', async (text) => {
    fetched.length = 0;
    const st = await resolveTo(text);
    expect(st).not.toBe('invalid');
    expect(fetched.length).toBeGreaterThanOrEqual(2);
  });
});

describe('usePassageResolver passages', () => {
  async function passagesFor(text: string) {
    const { result } = renderHook(() =>
      usePassageResolver({ enabled: true, initialReference: '', initialTranslation: 'KJV' }));
    act(() => result.current.setReference(text));
    await waitFor(() => expect(result.current.status).toBe('ok'), { timeout: 2000 });
    return result.current.passages.map(p => p.map(v => v.verse_id));
  }

  it('keeps each listed piece as its own passage', async () => {
    expect(await passagesFor('John 3:16; Matthew 2:15')).toEqual([[43003016], [40002015]]);
    expect(await passagesFor('Rom 8:28, 38')).toEqual([[45008028], [45008038]]);
  });

  it('joins a piece that carries straight on, and drops a repeat', async () => {
    expect(await passagesFor('John 3:16, 17')).toEqual([[43003016, 43003017]]);
    expect(await passagesFor('John 3:16; John 3:16')).toEqual([[43003016]]);
  });
});
