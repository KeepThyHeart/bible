import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { dispatch, dispatchAsync, remote, unwrap, type RpcRequest } from '../rpc';
import { ServiceError, fail } from '../ServiceError';
import type { Remote, SyncOf } from '../types';

class Demo {
  hidden = 1;
  add(a: number, b: number): number {
    return a + b;
  }
  bad(): never {
    return fail('module_not_found', 'Commentary not found: X');
  }
  boom(): never {
    throw new TypeError('kaput');
  }
  _private(): number {
    return 1;
  }
}
const services = { demo: new Demo() };
const req = (svc: string, op: string, args: unknown[] = []): RpcRequest => ({ id: 7, svc, op, args });

describe('dispatch', () => {
  it('calls a class method and echoes the id', () => {
    expect(dispatch(services, req('demo', 'add', [2, 3]))).toEqual({ id: 7, ok: true, value: 5 });
  });
  it('maps ServiceError to its code', () => {
    expect(dispatch(services, req('demo', 'bad'))).toEqual({
      id: 7,
      ok: false,
      error: { code: 'module_not_found', message: 'Commentary not found: X' },
    });
  });
  it('maps other errors to internal', () => {
    expect(dispatch(services, req('demo', 'boom'))).toEqual({
      id: 7,
      ok: false,
      error: { code: 'internal', message: 'kaput' },
    });
  });
  it.each(['nope', 'constructor', 'toString', '__proto__', 'hasOwnProperty', '_private', 'hidden'])(
    'rejects unknown or unsafe op %s',
    (op) => {
      const r = dispatch(services, req('demo', op));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('internal');
    },
  );
  it.each(['nope', 'constructor', '__proto__', 'toString'])('rejects unknown service %s', (svc) => {
    const r = dispatch(services, req(svc, 'add'));
    expect(r.ok).toBe(false);
  });
  it('never throws on a malformed request', () => {
    expect(() => dispatch(services, null as unknown as RpcRequest)).not.toThrow();
    expect(dispatch(services, { id: 1, svc: 'demo', op: 'add' } as unknown as RpcRequest).ok).toBe(true);
  });
  it('works with lazy getters', () => {
    let built = 0;
    const lazy = {
      get demo() {
        built++;
        return new Demo();
      },
    };
    expect(built).toBe(0);
    expect(dispatch(lazy, req('demo', 'add', [1, 1]))).toMatchObject({ ok: true, value: 2 });
    expect(built).toBe(1);
  });
});

describe('unwrap', () => {
  it('returns values and rethrows ServiceError by code', () => {
    expect(unwrap({ id: 1, ok: true, value: 9 })).toBe(9);
    let err: unknown;
    try {
      unwrap(dispatch(services, req('demo', 'bad')));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ServiceError);
    expect((err as ServiceError).code).toBe('module_not_found');
  });
  it('throws a plain Error for internal', () => {
    const run = () => unwrap(dispatch(services, req('demo', 'boom')));
    expect(run).toThrow('kaput');
    expect(run).not.toThrow(ServiceError);
  });
});

describe('remote', () => {
  it('forwards svc, op and args', async () => {
    const call = vi.fn().mockResolvedValue(5);
    const r = remote<Demo>(call, 'demo');
    await expect(r.add(2, 3)).resolves.toBe(5);
    expect(call).toHaveBeenCalledWith('demo', 'add', [2, 3]);
  });
  it('is not thenable and ignores symbols', async () => {
    const r = remote<Demo>(vi.fn(), 'demo');
    expect((r as unknown as { then?: unknown }).then).toBeUndefined();
    expect(await Promise.resolve(r)).toBe(r);
    expect((r as unknown as Record<symbol, unknown>)[Symbol.iterator]).toBeUndefined();
  });
  it('round-trips through dispatch', async () => {
    const r = remote<Demo>(async (svc, op, args) => unwrap(dispatch(services, req(svc, op, args))), 'demo');
    await expect(r.add(1, 2)).resolves.toBe(3);
    await expect(r.bad()).rejects.toMatchObject({ code: 'module_not_found' });
    await expect((r as unknown as { nope(): Promise<unknown> }).nope()).rejects.toThrow('Unknown operation');
  });
});

describe('types', () => {
  it('Remote makes every method a Promise', () => {
    expectTypeOf<Remote<Demo>['add']>().toEqualTypeOf<(a: number, b: number) => Promise<number>>();
    expectTypeOf<Remote<Demo>>().not.toHaveProperty('hidden');
  });
  it('Remote does not double-wrap Promise results', () => {
    type S = { f(): Promise<string>; g(): string[] };
    expectTypeOf<Remote<S>['f']>().toEqualTypeOf<() => Promise<string>>();
    expectTypeOf<Remote<S>['g']>().toEqualTypeOf<() => Promise<string[]>>();
  });
  it('Remote<SyncOf<P>> satisfies P', () => {
    interface P {
      get(id: number): Promise<{ n: number }>;
      list(): Promise<string[]>;
    }
    class Impl implements SyncOf<P> {
      get(id: number) {
        return { n: id };
      }
      list() {
        return ['a'];
      }
    }
    expectTypeOf<Remote<Impl>>().toMatchTypeOf<P>();
    expectTypeOf<SyncOf<P>['get']>().toEqualTypeOf<(id: number) => { n: number }>();
  });
});

describe('dispatchAsync', () => {
  // Awaits async operations, so a worker can reply after the value settles.
  class Later {
    async add(a: number, b: number): Promise<number> {
      await Promise.resolve();
      return a + b;
    }
    async bad(): Promise<never> {
      throw new ServiceError('module_not_found', 'gone');
    }
    async boom(): Promise<never> {
      throw new TypeError('kaput');
    }
    thenable(): PromiseLike<number> {
      return { then: (ok: (v: number) => void) => ok(42) } as PromiseLike<number>;
    }
    sync(): number {
      return 3;
    }
  }
  const asyncServices = { later: new Later() };
  const areq = (svc: string, op: string, args: unknown[] = []): RpcRequest => ({ id: 9, svc, op, args });

  it('resolves an async result before replying', async () => {
    await expect(dispatchAsync(asyncServices, areq('later', 'add', [2, 5]))).resolves.toEqual({
      id: 9,
      ok: true,
      value: 7,
    });
  });
  it('awaits a thenable and passes sync values through', async () => {
    await expect(dispatchAsync(asyncServices, areq('later', 'thenable'))).resolves.toEqual({ id: 9, ok: true, value: 42 });
    await expect(dispatchAsync(asyncServices, areq('later', 'sync'))).resolves.toEqual({ id: 9, ok: true, value: 3 });
  });
  it('maps a rejected ServiceError to its code', async () => {
    await expect(dispatchAsync(asyncServices, areq('later', 'bad'))).resolves.toEqual({
      id: 9,
      ok: false,
      error: { code: 'module_not_found', message: 'gone' },
    });
  });
  it('maps other rejections to internal', async () => {
    await expect(dispatchAsync(asyncServices, areq('later', 'boom'))).resolves.toEqual({
      id: 9,
      ok: false,
      error: { code: 'internal', message: 'kaput' },
    });
  });
  it('rejects unknown and unsafe targets without throwing', async () => {
    for (const r of [
      areq('later', 'nope'),
      areq('later', 'constructor'),
      areq('nope', 'add'),
      areq('later', '_x'),
    ]) {
      const res = await dispatchAsync(asyncServices, r);
      expect(res.ok).toBe(false);
    }
    await expect(dispatchAsync(asyncServices, null as unknown as RpcRequest)).resolves.toMatchObject({ ok: false });
  });
});
