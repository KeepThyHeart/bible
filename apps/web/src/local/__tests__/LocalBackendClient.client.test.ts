import { describe, it, expect, vi, afterEach } from 'vitest';
import { ServiceError } from '@bible/core/browser';
import { LocalBackendClient, LocalBackendError } from '../LocalBackendClient';
import { fakeWorker } from './fakeWorker';

describe('LocalBackendClient', () => {
  afterEach(() => vi.useRealTimers());

  it('resolves values and matches out-of-order answers by id', async () => {
    const worker = fakeWorker({ a: { twice: (n: number) => n * 2 } });
    const c = new LocalBackendClient(worker);
    expect(await Promise.all([c.call('a', 'twice', [1]), c.call('a', 'twice', [5])])).toEqual([2, 10]);
    expect(worker.sent.map((r) => r.id)).toEqual([1, 2]);
  });

  it('rethrows ServiceError with its code and other errors as Error', async () => {
    const c = new LocalBackendClient(fakeWorker({ a: {
      nf: () => { throw new ServiceError('not_found', 'nope'); },
      boom: () => { throw new Error('bad'); },
    } }));
    await expect(c.call('a', 'nf', [])).rejects.toMatchObject({ code: 'not_found', message: 'nope' });
    await expect(c.call('a', 'boom', [])).rejects.toThrow('bad');
    await expect(c.call('a', 'missing', [])).rejects.toThrow(/Unknown operation/);
  });

  it('times out an unanswered call', async () => {
    vi.useFakeTimers();
    const c = new LocalBackendClient(fakeWorker({}, { silent: true }), { timeoutMs: 100 });
    const p = c.call('a', 'x', []);
    const assertion = expect(p).rejects.toBeInstanceOf(LocalBackendError);
    await vi.advanceTimersByTimeAsync(101);
    await assertion;
  });

  it('fails pending calls when the worker errors, and after close', async () => {
    const worker = fakeWorker({}, { silent: true });
    const c = new LocalBackendClient(worker);
    const p = c.call('a', 'x', []);
    worker.onerror?.({ message: 'died' });
    await expect(p).rejects.toThrow('died');
    c.close();
    expect(worker.terminate).toHaveBeenCalled();
    await expect(c.call('a', 'x', [])).rejects.toBeInstanceOf(LocalBackendError);
  });
});
