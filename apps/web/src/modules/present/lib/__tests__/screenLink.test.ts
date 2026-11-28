import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  normalizePairCode, formatPairCode, buildPairLink, parsePairLink,
  requestScreenCode, readScreenCode, linkScreen, PAIR_CODE,
} from '../screenLink';
import type { ControllerSession } from '../../stores/presentStore';

const SESSION: ControllerSession = {
  sessionId: 'K3M7QP2XR5TV8W0Y',
  joinCode: 'ABCD2345',
  controlToken: 'Zm9vYmFyYmF6cXV1eGNvcmdlZ3JhdWx0Z2FycGx5',
  expiresAt: '',
};

function stubFetch(status: number, body: unknown = {}) {
  const fn = vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe('pair code helpers', () => {
  it('normalizes case, spaces, dashes and look-alikes', () => {
    expect(normalizePairCode('abc 123')).toBe('ABC123');
    expect(normalizePairCode('ab-c1l2')).toBe('ABC112');
    expect(normalizePairCode('oBC123')).toBe('0BC123');
    expect(normalizePairCode('ABC12')).toBeNull();
    expect(normalizePairCode('ABC12U')).toBeNull();
    expect(PAIR_CODE.test('ABC123')).toBe(true);
  });

  it('formats in two groups of three', () => {
    expect(formatPairCode('ABC123')).toBe('ABC 123');
  });

  it('round-trips a pair link', () => {
    const link = buildPairLink('ABC123', 'https://bible.example.org');
    expect(link).toBe('https://bible.example.org/present/p/ABC123');
    expect(parsePairLink('/present/p/ABC123')).toBe('ABC123');
    expect(parsePairLink('/present/p/ABC123/')).toBe('ABC123');
    expect(parsePairLink('/present/p/abc123')).toBeNull();
    expect(parsePairLink('/present/v/ABC123')).toBeNull();
  });
});

describe('pairing calls', () => {
  it('requests a code', async () => {
    const f = stubFetch(201, { pairCode: 'ABC123', expiresAt: 'x' });
    expect(await requestScreenCode()).toEqual({ pairCode: 'ABC123', expiresAt: 'x' });
    expect(f.mock.calls[0]).toBeTruthy();
  });

  it('returns null when the request fails or the network is down', async () => {
    stubFetch(429);
    expect(await requestScreenCode()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await requestScreenCode()).toBeNull();
  });

  it('reads waiting, linked and gone', async () => {
    stubFetch(200, { status: 'waiting' });
    expect(await readScreenCode('ABC123')).toEqual({ status: 'waiting' });
    stubFetch(200, { status: 'linked', joinCode: 'ABCD2345' });
    expect(await readScreenCode('ABC123')).toEqual({ status: 'linked', joinCode: 'ABCD2345' });
    stubFetch(404);
    expect(await readScreenCode('ABC123')).toBeNull();
  });

  it('links with the control token header and maps outcomes', async () => {
    const f = stubFetch(200, { joinCode: 'ABCD2345' });
    expect(await linkScreen(SESSION, 'ABC123')).toBe('ok');
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['X-Present-Token']).toBe(SESSION.controlToken);
    expect(init.body).toBe(JSON.stringify({ pairCode: 'ABC123' }));
    stubFetch(404);
    expect(await linkScreen(SESSION, 'ABC123')).toBe('unknown');
    stubFetch(500);
    expect(await linkScreen(SESSION, 'ABC123')).toBe('error');
  });
});
