import { describe, it, expect, vi, afterEach } from 'vitest';
import { yieldToHost } from './yieldToHost';

describe('yieldToHost', () => {
  const realSetImmediate = globalThis.setImmediate;
  afterEach(() => {
    globalThis.setImmediate = realSetImmediate;
    vi.restoreAllMocks();
  });

  it('resolves via setImmediate when it exists', async () => {
    const spy = vi.fn((cb: () => void) => realSetImmediate(cb));
    globalThis.setImmediate = spy as unknown as typeof setImmediate;
    await yieldToHost();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('falls back to MessageChannel when setImmediate is missing (browser worker)', async () => {
    (globalThis as { setImmediate?: unknown }).setImmediate = undefined;
    const order: string[] = [];
    const pending = yieldToHost().then(() => order.push('yielded'));
    order.push('sync');
    await pending;
    expect(order).toEqual(['sync', 'yielded']);
  });

  it('resolves several concurrent yields', async () => {
    (globalThis as { setImmediate?: unknown }).setImmediate = undefined;
    await Promise.all([yieldToHost(), yieldToHost(), yieldToHost()]);
  });
});
