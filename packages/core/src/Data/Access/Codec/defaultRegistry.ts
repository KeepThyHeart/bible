/**
 * The process-wide default codec registry, with no Node dependency.
 *
 * A runtime's composition root calls {@link configureDefaultCodecRegistry}
 * once: `NodeCodecs.ts` does so when it loads (Node/Electron), the phone
 * worker calls it with `createBrowserCodecRegistry()`. Until something has
 * configured it, {@link defaultCodecRegistry} serves a pure-JS `none` +
 * fflate-deflate set, so a repository built before configuration still reads
 * the common modules rather than failing.
 */

import { CodecRegistry } from './CodecRegistry';
import { FflateDeflateCodec } from './FflateDeflateCodec';
import { ICodecRegistry } from './IContentCodec';
import { NoneCodec } from './NoneCodec';

let configured: ICodecRegistry | (() => ICodecRegistry) | undefined;
let fallback: ICodecRegistry | undefined;

/**
 * Set the default registry. `force: false` keeps an earlier configuration.
 * A function is called on first use, so a composition root can be configured
 * at import time without building its codecs (and touching `node:zlib`) yet.
 */
export function configureDefaultCodecRegistry(registry: ICodecRegistry | (() => ICodecRegistry), force = true): void {
  if (force || !configured) {
    configured = registry;
  }
}

export function isDefaultCodecRegistryConfigured(): boolean {
  return configured !== undefined;
}

export function defaultCodecRegistry(): ICodecRegistry {
  if (typeof configured === 'function') {
    configured = configured();
  }
  if (configured) {
    return configured;
  }
  fallback ??= new CodecRegistry([new NoneCodec(), new FflateDeflateCodec()]);
  return fallback;
}
