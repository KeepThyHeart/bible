// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from '../userdb/nativeHost';
import { createHostFetch, createNativeHttpHost, type NativeHttpRequest } from './nativeHttp';

const enc = (s: string) => new TextEncoder().encode(s);

describe('createNativeHttpHost (main thread)', () => {
  it('maps the request to CapacitorHttp and returns base64 bodies', async () => {
    const request = vi.fn(async () => ({ status: 200, headers: { 'content-type': 'text/plain' }, data: bytesToBase64(enc('hi')), url: 'https://x/y' }));
    const host = createNativeHttpHost({ request });
    const res = await host.request({ url: 'https://x/y', method: 'POST', headers: { a: 'b' }, bodyB64: bytesToBase64(enc('body')), timeoutMs: 5000 });
    expect(request).toHaveBeenCalledWith({
      url: 'https://x/y', method: 'POST', headers: { a: 'b' }, data: bytesToBase64(enc('body')), dataType: 'file',
      responseType: 'blob', connectTimeout: 5000, readTimeout: 5000,
    });
    expect(res).toEqual({ status: 200, headers: { 'content-type': 'text/plain' }, bodyB64: bytesToBase64(enc('hi')), url: 'https://x/y' });
  });

  it('sends no data for bodyless requests and tolerates an empty response', async () => {
    const request = vi.fn(async (_o: unknown) => ({ status: 204 }));
    const res = await createNativeHttpHost({ request }).request({ url: 'https://x', method: 'GET', headers: {} });
    expect(request.mock.calls[0]![0]).not.toHaveProperty('data');
    expect(res).toEqual({ status: 204, headers: {}, bodyB64: '', url: 'https://x' });
  });
});

describe('createHostFetch (worker)', () => {
  function setup(reply: Record<string, unknown>) {
    const calls: Array<{ api: string; method: string; args: unknown[] }> = [];
    const hostCall = async (api: 'native.http', method: string, args: unknown[]) => {
      calls.push({ api, method, args });
      return { headers: {}, url: 'https://s/api', bodyB64: '', ...reply };
    };
    return { calls, f: createHostFetch(hostCall) };
  }

  it('GET: lowercases header names, returns a readable Response', async () => {
    const { calls, f } = setup({ status: 200, headers: { 'content-type': 'application/json' }, bodyB64: bytesToBase64(enc('{"ok":true}')) });
    const res = await f('https://s/api', { headers: { Authorization: 'Bearer t' } });
    expect(calls[0]).toMatchObject({ api: 'native.http', method: 'request' });
    expect(calls[0]!.args[0]).toEqual({ url: 'https://s/api', method: 'GET', headers: { authorization: 'Bearer t' } });
    expect(res.status).toBe(200);
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('POST: encodes string and binary bodies as base64', async () => {
    const { calls, f } = setup({ status: 201 });
    await f('https://s/a', { method: 'post', body: 'x=1' });
    await f('https://s/b', { method: 'PUT', body: new Uint8Array([0, 255, 7]) });
    const [a, b] = calls.map((c) => c.args[0] as NativeHttpRequest);
    expect(a).toMatchObject({ method: 'POST', bodyB64: bytesToBase64(enc('x=1')) });
    expect(b).toMatchObject({ method: 'PUT', bodyB64: bytesToBase64(new Uint8Array([0, 255, 7])) });
  });

  it('accepts a Request object and URL', async () => {
    const { calls, f } = setup({ status: 200 });
    await f(new Request('https://s/r', { method: 'POST', body: 'zz', headers: { 'x-a': '1' } }));
    await f(new URL('https://s/u'));
    expect(calls[0]!.args[0]).toMatchObject({ url: 'https://s/r', method: 'POST', bodyB64: bytesToBase64(enc('zz')) });
    expect((calls[0]!.args[0] as NativeHttpRequest).headers['x-a']).toBe('1');
    expect(calls[1]!.args[0]).toMatchObject({ url: 'https://s/u', method: 'GET' });
  });

  it('handles null-body statuses and non-2xx statuses without throwing', async () => {
    expect((await setup({ status: 204 }).f('https://s')).status).toBe(204);
    const r = await setup({ status: 401, bodyB64: bytesToBase64(enc('no')) }).f('https://s');
    expect(r.ok).toBe(false);
    expect(await r.text()).toBe('no');
  });

  it('rejects when the host call fails and when already aborted', async () => {
    const f = createHostFetch(async () => { throw new Error('offline'); });
    await expect(f('https://s')).rejects.toThrow('offline');
    const ac = new AbortController();
    ac.abort();
    await expect(setup({ status: 200 }).f('https://s', { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
