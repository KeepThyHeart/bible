import { describe, expect, it, vi } from 'vitest';
import { buildWidgetVerses, capText, localDateString, syncVotdWidget, type VotdWidgetDeps } from './votdWidget';

const deps = (over: Partial<VotdWidgetDeps> = {}): VotdWidgetDeps => ({
  votd: { getToday: (d) => ({ book: 43, chapter: 3, verse: 1 + (d?.getDate() ?? 0) % 30 }) },
  getVerseTexts: async (_m, ids) => ({ verses: Object.fromEntries(ids.map((i) => [String(i), { text: `<i>v${i}</i> &amp; more` }])) }),
  module: 'KJV',
  bookName: () => 'John',
  now: () => new Date(2026, 11, 30, 9, 0),
  ...over,
});

describe('votd widget feed', () => {
  it('builds 14 consecutive local dates across a month boundary', async () => {
    const v = await buildWidgetVerses(deps());
    expect(v).toHaveLength(14);
    expect(v[0].date).toBe('2026-12-30');
    expect(v[2].date).toBe('2027-01-01');
    expect(v[13].date).toBe('2027-01-12');
    expect(v[0]).toMatchObject({ module: 'KJV' });
    expect(v[0].ref).toMatch(/^John 3:\d+$/);
    expect(v[0].text).toMatch(/^v43003\d+ & more$/);
  });
  it('caps text at 400 characters and skips days without text', async () => {
    expect(capText('x'.repeat(500))).toHaveLength(400);
    expect(capText('short')).toBe('short');
    const v = await buildWidgetVerses(deps({ getVerseTexts: async () => ({ verses: {} }) }));
    expect(v).toHaveLength(0);
  });
  it('formats local dates with padding', () => {
    expect(localDateString(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
  it('sends to the plugin, and does nothing without one', async () => {
    const setVerses = vi.fn(async () => {});
    expect(await syncVotdWidget(deps(), { setVerses, clear: async () => {} })).toBe(14);
    expect(setVerses).toHaveBeenCalledTimes(1);
    expect(await syncVotdWidget(deps(), null)).toBe(0);
  });
  it('swallows a provider failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const setVerses = vi.fn();
    expect(await syncVotdWidget(deps({ getVerseTexts: async () => { throw new Error('x'); } }), { setVerses, clear: vi.fn() })).toBe(0);
    expect(setVerses).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
