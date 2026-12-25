/**
 * `compression = 'deflate'` for runtimes without `node:zlib` (browser, phone).
 * Raw DEFLATE (RFC 1951), optional preset dictionary; byte-compatible with
 * {@link DeflateCodec} in both directions.
 */

import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { CompressionCodec } from '../../Format/ModuleFormat';
import { IContentCodec } from './IContentCodec';

export class FflateDeflateCodec implements IContentCodec {
  readonly codec: CompressionCodec = 'deflate';

  /** Same level as the Node codec: publish-time cost, read-time benefit. */
  private static readonly LEVEL = 9;

  private readonly dictionary: Uint8Array | null;

  constructor(dictionary?: Uint8Array | null) {
    this.dictionary = dictionary ?? null;
  }

  get needsDictionary(): boolean {
    return this.dictionary === null;
  }

  withDictionary(dict: Uint8Array | null): IContentCodec {
    return new FflateDeflateCodec(dict);
  }

  decode(blob: Uint8Array | string): string {
    if (typeof blob === 'string') {
      return blob;
    }
    // fflate's inflateSync is RAW inflate (RFC 1951); zlib/gzip wrappers are separate functions.
    const out = inflateSync(blob, this.dictionary ? { dictionary: this.dictionary } : undefined);
    return strFromU8(out);
  }

  encode(text: string): Uint8Array {
    return deflateSync(strToU8(text), {
      level: FflateDeflateCodec.LEVEL,
      ...(this.dictionary ? { dictionary: this.dictionary } : {}),
    });
  }
}
