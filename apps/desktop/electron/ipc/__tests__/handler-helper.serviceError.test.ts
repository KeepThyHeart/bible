import { describe, it, expect, beforeEach, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, fn);
    }),
  },
}));
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import log from 'electron-log';
import { ipcHandler, serviceErrorToIpc } from '../handler-helper';
import type { Result } from '../result';

// Same shape as core's ServiceError (name + code); the helper matches by shape.
class ServiceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'ServiceError';
  }
}

async function invoke(channel: string): Promise<Result<unknown>> {
  return (await handlers.get(channel)!({})) as Result<unknown>;
}

describe('ipcHandler: ServiceError mapping', () => {
  beforeEach(() => {
    handlers.clear();
    vi.clearAllMocks();
  });

  it.each([
    ['invalid_input', 'invalid_input'],
    ['not_found', 'not_found'],
    ['module_not_found', 'not_found'],
    ['unavailable', 'unavailable'],
  ] as const)('maps %s to %s without an error-level log', async (code, expected) => {
    const channel = `svc:${code}`;
    ipcHandler(channel, () => {
      throw new ServiceError(code, `msg ${code}`);
    });
    const res = await invoke(channel);
    expect(res).toEqual({ ok: false, error: { code: expected, message: `msg ${code}` } });
    expect(log.error).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });

  it('recognises a ServiceError from a second copy of the class (by shape)', () => {
    const foreign = Object.assign(new Error('x'), { name: 'ServiceError', code: 'not_found' });
    expect(serviceErrorToIpc(foreign)?.code).toBe('not_found');
  });

  it('ignores lookalikes with an unknown code and plain errors', () => {
    expect(serviceErrorToIpc(Object.assign(new Error('x'), { name: 'ServiceError', code: 'bogus' }))).toBeNull();
    expect(serviceErrorToIpc(new Error('x'))).toBeNull();
  });
});
