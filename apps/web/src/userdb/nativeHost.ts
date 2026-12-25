/**
 * Main-thread side of the native user database (phone build). Capacitor plugins are not reachable from a Worker, so
 * the user-DB worker reaches the `UserDb` plugin through the existing `hostCall` channel as host API `native.userdb`.
 * Blobs cross the bridge as `{ b64 }`.
 */
import type { Batch } from './replicatedSql';

export interface UserDbPlugin {
  open(): Promise<{ image: string | null; journalMode?: string; synchronous?: string; cipherVersion?: string }>;
  apply(args: { statements: Array<{ sql: string; params?: unknown }> }): Promise<{ applied: number }>;
  wipe(): Promise<void>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  registerPlugin?: <T>(name: string) => T;
}

function capacitor(): CapacitorGlobal | undefined {
  return (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

/** True inside the Android app (the `UserDb` plugin exists). */
export function isNativeUserDbAvailable(): boolean {
  const c = capacitor();
  return Boolean(c?.isNativePlatform?.() && c.registerPlugin);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function encodeParam(v: unknown): unknown {
  if (v instanceof Uint8Array) return { b64: bytesToBase64(v) };
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === undefined) return null;
  return v;
}

export function encodeBatch(batch: Batch): Array<{ sql: string; params?: unknown[] }> {
  return batch.map((s) => {
    if (s.params === undefined) return { sql: s.sql };
    if (!Array.isArray(s.params)) throw new Error('named parameters are not supported by the native user database');
    return { sql: s.sql, params: s.params.map(encodeParam) };
  });
}

export function createNativeUserDbHost(plugin: UserDbPlugin) {
  return {
    async open() {
      return plugin.open();
    },
    async apply(statements: Array<{ sql: string; params?: unknown[] }>) {
      return plugin.apply({ statements });
    },
    async wipe() {
      await plugin.wipe();
      return null;
    },
  };
}

export function getNativeUserDbHost() {
  const c = capacitor();
  if (!c?.registerPlugin) throw new Error('Capacitor is not available');
  return createNativeUserDbHost(c.registerPlugin<UserDbPlugin>('UserDb'));
}

/** The `Secrets` plugin (Android Keystore sealed values). Values cross the bridge as base64. */
export interface SecretsPlugin {
  get(args: { name: string }): Promise<{ value: string | null }>;
  set(args: { name: string; value: string }): Promise<void>;
  delete(args: { name: string }): Promise<void>;
  deleteAll(): Promise<void>;
}

/**
 * Host API `native.secrets`, as the user-DB worker calls it through `hostCall`: `get(name)` returns base64 or null,
 * `set(name, b64)`, `delete(name)`, `deleteAll()`. Methods that return nothing answer `null`.
 */
export function createNativeSecretsHost(plugin: SecretsPlugin) {
  return {
    async get(name: string): Promise<string | null> {
      return (await plugin.get({ name })).value ?? null;
    },
    async set(name: string, b64: string) {
      await plugin.set({ name, value: b64 });
      return null;
    },
    async delete(name: string) {
      await plugin.delete({ name });
      return null;
    },
    async deleteAll() {
      await plugin.deleteAll();
      return null;
    },
  };
}

export function getNativeSecretsHost() {
  const c = capacitor();
  if (!c?.registerPlugin) throw new Error('Capacitor is not available');
  return createNativeSecretsHost(c.registerPlugin<SecretsPlugin>('Secrets'));
}
