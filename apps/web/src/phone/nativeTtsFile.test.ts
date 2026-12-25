import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPhoneNativeFactory, getTtsFilePlugin, readFileUrl } from './nativeTtsFile';

afterEach(() => {
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

describe('nativeTtsFile', () => {
  it('has no plugin outside the native app', () => {
    expect(getTtsFilePlugin()).toBeNull();
    expect(createPhoneNativeFactory()).toBeNull();
  });

  it('builds the native factory from the TtsFile plugin', () => {
    const registerPlugin = vi.fn(() => ({ voices: async () => ({ voices: [] }), synthesize: vi.fn(), release: vi.fn() }));
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, registerPlugin, convertFileSrc: (p: string) => `x://${p}` };
    const f = createPhoneNativeFactory();
    expect(registerPlugin).toHaveBeenCalledWith('TtsFile');
    expect(f?.id).toBe('native');
  });

  it('reads a file URL and rejects on a bad status', async () => {
    const ok = vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(4) })) as unknown as typeof fetch;
    expect((await readFileUrl('u', ok)).byteLength).toBe(4);
    const bad = vi.fn(async () => ({ ok: false, status: 404 })) as unknown as typeof fetch;
    await expect(readFileUrl('u', bad)).rejects.toThrow('404');
  });
});
