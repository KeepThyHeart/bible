/**
 * FflateDeflateCodec must read and write the same raw DEFLATE frames as the
 * Node codec (task 0279 N1).
 */

import { describe, it, expect } from 'vitest';
import * as zlib from 'node:zlib';
import { FflateDeflateCodec } from './FflateDeflateCodec';
import { DeflateCodec } from './DeflateCodec';
import { CODEC_CORPUS, TEST_DICTIONARY } from '../../../__tests__/helpers/codecFixtures';

const dict = new Uint8Array(TEST_DICTIONARY);

describe('FflateDeflateCodec', () => {
  for (const [name, text] of Object.entries(CODEC_CORPUS)) {
    it(`decodes node:zlib frames (${name})`, () => {
      const frame = zlib.deflateRawSync(Buffer.from(text, 'utf8'), { level: 9 });
      expect(new FflateDeflateCodec().decode(frame)).toBe(text);
    });

    it(`decodes node:zlib frames with a dictionary (${name})`, () => {
      const frame = zlib.deflateRawSync(Buffer.from(text, 'utf8'), { level: 9, dictionary: dict });
      expect(new FflateDeflateCodec().withDictionary(dict).decode(frame)).toBe(text);
    });

    it(`round-trips, and node:zlib reads its frames, with a dictionary (${name})`, () => {
      const codec = new FflateDeflateCodec(dict);
      const frame = codec.encode(text);
      expect(codec.decode(frame)).toBe(text);
      expect(zlib.inflateRawSync(frame, { dictionary: dict }).toString('utf8')).toBe(text);
      expect(new DeflateCodec(dict).decode(frame)).toBe(text);
    });
  }

  it('passes text cells through and tracks needsDictionary like the Node codec', () => {
    const codec = new FflateDeflateCodec();
    expect(codec.decode('plain')).toBe('plain');
    expect(codec.needsDictionary).toBe(true);
    expect(codec.withDictionary(dict).needsDictionary).toBe(false);
  });

  it('throws on a zlib-wrapped frame instead of returning wrong text', () => {
    const wrapped = zlib.deflateSync(Buffer.from(CODEC_CORPUS.repetitive));
    expect(() => new FflateDeflateCodec().decode(wrapped)).toThrow();
  });
});
