// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createNativeSecretsHost, type SecretsPlugin } from '../userdb/nativeHost';
import { KeystoreSecretStore } from './keystoreSecretStore';

/** A fake native plugin: a map of base64 strings, like the Java store minus the encryption. */
function fakePlugin() {
  const m = new Map<string, string>();
  const plugin: SecretsPlugin = {
    async get({ name }) { return { value: m.get(name) ?? null }; },
    async set({ name, value }) { m.set(name, value); },
    async delete({ name }) { m.delete(name); },
    async deleteAll() { m.clear(); },
  };
  return { m, plugin };
}

function storeOver(plugin: SecretsPlugin) {
  const host = createNativeSecretsHost(plugin) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const calls: Array<[string, string]> = [];
  const store = new KeystoreSecretStore(async (api, method, args) => {
    calls.push([api, method]);
    return host[method]!(...args);
  });
  return { store, calls };
}

describe('KeystoreSecretStore over the native.secrets host', () => {
  it('is persistent and round-trips bytes', async () => {
    const { m, plugin } = fakePlugin();
    const { store, calls } = storeOver(plugin);
    expect(store.persistence).toBe('persistent');
    expect(await store.get('sync.token')).toBeNull();
    const v = new Uint8Array([0, 1, 254, 255]);
    await store.set('sync.token', v);
    expect(m.get('sync.token')).toBe('AAH+/w==');
    expect(await store.get('sync.token')).toEqual(v);
    expect(calls.every(([api]) => api === 'native.secrets')).toBe(true);
  });

  it('delete and deleteAll', async () => {
    const { plugin } = fakePlugin();
    const { store } = storeOver(plugin);
    await store.set('sync.token', new Uint8Array([1]));
    await store.set('sync.unlocked', new Uint8Array([2]));
    await store.delete('sync.token');
    expect(await store.get('sync.token')).toBeNull();
    expect(await store.get('sync.unlocked')).not.toBeNull();
    await store.deleteAll();
    expect(await store.get('sync.unlocked')).toBeNull();
  });

  it('host methods that return nothing answer null (structured-clone safe)', async () => {
    const host = createNativeSecretsHost(fakePlugin().plugin);
    expect(await host.set('a', 'AA==')).toBeNull();
    expect(await host.delete('a')).toBeNull();
    expect(await host.deleteAll()).toBeNull();
  });
});
