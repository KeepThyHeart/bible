import { describe, expect, it } from 'vitest';
import { ExploreProgressStore } from '../store';
import { memoryPort } from './helpers';

describe('test-out attempts persist', () => {
  it('survives a run write and a reload', async () => {
    const port = memoryPort();
    const store = new ExploreProgressStore(port, () => '2026-01-02T10:00:00Z');
    await store.noteTestOut('kth.t', 'a', 'one', '2026-01-02T09:00:00Z');
    await store.saveRun('kth.t', 'a', 'one', { n: 2, last: ['q001'] });
    const p = await store.load();
    const row = p.runs.get('kth.t/a/one');
    expect(row?.testOutAt).toBe('2026-01-02T09:00:00Z');
    expect(row?.n).toBe(2);
    expect(row?.last).toEqual(['q001']);
  });
});
