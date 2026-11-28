import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  store: { session: null as unknown, error: null as string | null, restore: vi.fn(), end: vi.fn() },
  goLive: vi.fn(),
}));
vi.mock('../../../stores/presentStore', () => ({ presentStore: h.store }));
vi.mock('../../presenterSink', () => ({ goLive: h.goLive }));

import {
  endPresentation, ensureControllerSession, getSessionStatus, resetSessionStatusForTests, retryControllerSession,
} from '../ensureSession';

beforeEach(() => {
  resetSessionStatusForTests();
  h.store.session = null;
  h.store.error = null;
  h.store.restore.mockReset();
  h.store.end.mockReset().mockResolvedValue(undefined);
  h.goLive.mockReset().mockImplementation(async () => { await Promise.resolve(); h.store.session = { joinCode: 'ABCD1234' }; return true; });
});

describe('ensureControllerSession', () => {
  it('does nothing when a session is already held', async () => {
    h.store.session = { joinCode: 'X' };
    await ensureControllerSession();
    expect(h.goLive).not.toHaveBeenCalled();
    expect(h.store.restore).not.toHaveBeenCalled();
  });

  it('restores a saved session instead of starting one', async () => {
    h.store.restore.mockImplementation(() => { h.store.session = { joinCode: 'SAVED' }; });
    await ensureControllerSession();
    expect(h.goLive).not.toHaveBeenCalled();
  });

  it('starts one when nothing is saved, once for concurrent calls', async () => {
    const [a, b] = [ensureControllerSession(), ensureControllerSession()];
    expect(getSessionStatus().phase).toBe('starting');
    await Promise.all([a, b]);
    expect(h.goLive).toHaveBeenCalledTimes(1);
    expect(getSessionStatus()).toEqual({ phase: 'idle', error: null });
  });

  it('reports a failed start with the error, and retry works', async () => {
    h.goLive.mockResolvedValueOnce(false);
    h.store.error = 'Could not reach the server.';
    await ensureControllerSession();
    expect(getSessionStatus()).toEqual({ phase: 'failed', error: 'Could not reach the server.' });
    await retryControllerSession();
    expect(getSessionStatus().phase).toBe('idle');
    expect(h.goLive).toHaveBeenCalledTimes(2);
  });

  it('stays ended until forced', async () => {
    h.store.session = { joinCode: 'X' };
    h.store.end.mockImplementation(async () => { h.store.session = null; });
    await endPresentation();
    expect(getSessionStatus().phase).toBe('ended');
    await ensureControllerSession();
    expect(h.goLive).not.toHaveBeenCalled();
    await retryControllerSession();
    expect(h.goLive).toHaveBeenCalledTimes(1);
  });
});
