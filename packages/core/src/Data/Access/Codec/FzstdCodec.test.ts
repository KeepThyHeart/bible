/**
 * FzstdCodec reads node:zlib zstd frames (no dictionary); a dictionary is a
 * typed "unsupported on this device" error (task 0279 N1, decisions.md 1).
 * Needs the `fzstd` package (see r2/requests-N1.md).
 */

import { describe, it, expect } from 'vitest';
import { FzstdCodec, ZstdUnsupportedOnDeviceError } from './FzstdCodec';
import { ZstdCodec, isZstdAvailable } from './ZstdCodec';
import { resolveModuleCodec } from './resolveModuleCodec';
import { CodecRegistry } from './CodecRegistry';
import { CODEC_CORPUS, TEST_DICTIONARY } from '../../../__tests__/helpers/codecFixtures';

describe.skipIf(!isZstdAvailable())('FzstdCodec', () => {
  for (const [name, text] of Object.entries(CODEC_CORPUS)) {
    it(`decodes node:zlib zstd frames (${name})`, () => {
      expect(new FzstdCodec().decode(new ZstdCodec().encode(text))).toBe(text);
    });
  }

  it('fails with a typed error, not a crash, when a dictionary is bound', () => {
    const dict = new Uint8Array(TEST_DICTIONARY);
    const frame = new ZstdCodec(dict).encode(CODEC_CORPUS.prose);
    const bound = new FzstdCodec().withDictionary(dict);
    expect(() => bound.decode(frame)).toThrow(ZstdUnsupportedOnDeviceError);
    expect(() => bound.decode(frame)).toThrow(/not supported on this device/);
  });

  it('reports a dictionary-bound zstd module as unsupported via resolveModuleCodec', () => {
    const dict = Buffer.from(TEST_DICTIONARY);
    const sql = {
      queryAll: (q: string) =>
        q.includes('module_info')
          ? [{ name: 'compression' }]
          : [{ name: 'dict_blob' }],
      queryOne: (q: string) =>
        q.includes('module_info') ? { compression: 'zstd' } : { dict_blob: dict },
    } as never;
    const r = resolveModuleCodec(sql, new CodecRegistry([new FzstdCodec()]));
    expect(r.supported).toBe(false);
    expect(r.dictionaryBound).toBe(true);
  });

  it('cannot encode', () => {
    expect(() => new FzstdCodec().encode('x')).toThrow(ZstdUnsupportedOnDeviceError);
  });
});
