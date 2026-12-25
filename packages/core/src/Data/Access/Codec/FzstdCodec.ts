/**
 * `compression = 'zstd'` for runtimes without `node:zlib` zstd (browser, phone),
 * backed by the pure-JS `fzstd` decoder.
 *
 * Limits, both deliberate:
 *   - fzstd has NO dictionary support. A module that needs a dictionary is
 *     reported as unsupported on this device (see {@link dictionarySupported}
 *     and {@link ZstdUnsupportedOnDeviceError}); it never crashes the loader.
 *   - fzstd only decompresses, so {@link encode} throws. Publishing is a
 *     Node-side job.
 */

import { decompress } from 'fzstd';
import { CompressionCodec } from '../../Format/ModuleFormat';
import { IContentCodec } from './IContentCodec';

/** Typed "this device cannot read this module" error (decisions.md item 1). */
export class ZstdUnsupportedOnDeviceError extends Error {
  readonly reason = 'unsupported-on-device' as const;

  constructor(detail: string) {
    super(`This module is not supported on this device yet: ${detail}`);
    this.name = 'ZstdUnsupportedOnDeviceError';
  }
}

export class FzstdCodec implements IContentCodec {
  readonly codec: CompressionCodec = 'zstd';

  /** fzstd cannot use a dictionary; `resolveModuleCodec` reads this. */
  readonly dictionarySupported = false;

  private readonly dictionary: Uint8Array | null;

  constructor(dictionary?: Uint8Array | null) {
    this.dictionary = dictionary ?? null;
  }

  get needsDictionary(): boolean {
    return this.dictionary === null;
  }

  withDictionary(dict: Uint8Array | null): IContentCodec {
    return new FzstdCodec(dict);
  }

  decode(blob: Uint8Array | string): string {
    if (typeof blob === 'string') {
      return blob;
    }
    if (this.dictionary) {
      throw new ZstdUnsupportedOnDeviceError(
        'it is compressed with a zstd dictionary, which this build cannot decode.'
      );
    }
    return new TextDecoder().decode(decompress(blob));
  }

  encode(_text: string): Uint8Array {
    throw new ZstdUnsupportedOnDeviceError('this build can read zstd but not write it.');
  }
}
