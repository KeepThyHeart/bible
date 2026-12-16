import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  normalizePairCode, formatPairCode, buildPairLink, parsePairLink,
  requestScreenCode, readScreenCode, linkScreen, normalizeJoinCode, PAIR_CODE,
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
    const f = stubFetch(201, { pairCode: 'ABC123', expiresAt: 'x', screenSecret: 'sec' });
    expect(await requestScreenCode()).toEqual({ pairCode: 'ABC123', expiresAt: 'x', screenSecret: 'sec' });
    expect(f.mock.calls[0]).toBeTruthy();
  });

  it('returns null when the request fails or the network is down', async () => {
    stubFetch(429);
    expect(await requestScreenCode()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await requestScreenCode()).toBeNull();
  });

  it('reads waiting, linked, gone and error, sending the screen secret', async () => {
    const f = stubFetch(200, { status: 'waiting' });
    expect(await readScreenCode('ABC123', 'sec')).toEqual({ status: 'waiting' });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['X-Screen-Secret']).toBe('sec');
    stubFetch(200, { status: 'linked', joinCode: 'ABCD2345' });
    expect(await readScreenCode('ABC123', 'sec')).toEqual({ status: 'linked', joinCode: 'ABCD2345' });
    stubFetch(404);
    expect(await readScreenCode('ABC123', 'sec')).toEqual({ status: 'gone' });
    stubFetch(410);
    expect(await readScreenCode('ABC123', 'sec')).toEqual({ status: 'gone' });
    stubFetch(500);
    expect(await readScreenCode('ABC123', 'sec')).toEqual({ status: 'error' });
    stubFetch(429);
    expect(await readScreenCode('ABC123', 'sec')).toEqual({ status: 'error' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await readScreenCode('ABC123', 'sec')).toEqual({ status: 'error' });
  });

  it('normalizes a join code like the server', () => {
    expect(normalizeJoinCode(' abcd-2345 ')).toBe('ABCD2345');
    expect(normalizeJoinCode('ABCD234')).toBeNull();
    expect(normalizeJoinCode('ABCD234U')).toBeNull();
    expect(normalizeJoinCode('DIRECT12')).toBe('D1RECT12');
  });

  it('links with the control token header and maps outcomes', async () => {
    const f = stubFetch(200, { joinCode: 'ABCD2345' });
    expect(await linkScreen(SESSION, 'ABC123')).toBe('ok');
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['X-Present-Token']).toBe(SESSION.controlToken);
    expect(init.body).toBe(JSON.stringify({ pairCode: 'ABC123' }));
    stubFetch(404);
    expect(await linkScreen(SESSION, 'ABC123')).toBe('unknown');
    stubFetch(410);
    expect(await linkScreen(SESSION, 'ABC123')).toBe('ended');
    stubFetch(500);
    expect(await linkScreen(SESSION, 'ABC123')).toBe('error');
  });
});
