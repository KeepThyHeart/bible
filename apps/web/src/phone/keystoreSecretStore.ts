/**
 * Phone `Sync.ISecretStore`: values live in the native `Secrets` plugin (Android Keystore sealed, no-backup storage),
 * reached from the user-DB worker through `hostCall` as host API `native.secrets`. Web keeps `IndexedDbSecretStore`.
 */
import type { Sync } from '@bible/core/browser';
import { base64ToBytes, bytesToBase64 } from '../userdb/nativeHost';

export type SecretsHostCall = (api: 'native.secrets', method: string, args: unknown[]) => Promise<unknown>;

export class KeystoreSecretStore implements Sync.ISecretStore {
  readonly persistence = 'persistent' as const;

  constructor(private readonly hostCall: SecretsHostCall) {}

  async get(name: Sync.SecretName): Promise<Uint8Array | null> {
    const b64 = (await this.hostCall('native.secrets', 'get', [name])) as string | null;
    return b64 === null || b64 === undefined ? null : base64ToBytes(b64);
  }

  async set(name: Sync.SecretName, value: Uint8Array): Promise<void> {
    await this.hostCall('native.secrets', 'set', [name, bytesToBase64(value)]);
  }

  async delete(name: Sync.SecretName): Promise<void> {
    await this.hostCall('native.secrets', 'delete', [name]);
  }

  /** Sign-out wipe: every secret. */
  async deleteAll(): Promise<void> {
    await this.hostCall('native.secrets', 'deleteAll', []);
  }
}
