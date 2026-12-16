/**
 * The browser/phone composition root for content codecs: `none` + fflate
 * deflate + fzstd zstd (no dictionaries). Pure JS; no `node:*` imports.
 */

import { CodecRegistry } from './CodecRegistry';
import { FflateDeflateCodec } from './FflateDeflateCodec';
import { FzstdCodec } from './FzstdCodec';
import { IContentCodec } from './IContentCodec';
import { NoneCodec } from './NoneCodec';

export function createBrowserCodecs(): IContentCodec[] {
  return [new NoneCodec(), new FflateDeflateCodec(), new FzstdCodec()];
}

export function createBrowserCodecRegistry(): CodecRegistry {
  return new CodecRegistry(createBrowserCodecs());
}
