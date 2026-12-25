import { describe, it, expect } from 'vitest';
import {
  configureDefaultCodecRegistry,
  defaultCodecRegistry,
  isDefaultCodecRegistryConfigured,
} from './defaultRegistry';
import { CodecRegistry } from './CodecRegistry';
import { NoneCodec } from './NoneCodec';
import { nodeCodecRegistry } from './NodeCodecs';

describe('defaultCodecRegistry', () => {
  it('is the Node set once NodeCodecs has loaded', () => {
    expect(isDefaultCodecRegistryConfigured()).toBe(true);
    expect(defaultCodecRegistry()).toBe(nodeCodecRegistry());
  });

  it('can be reconfigured by a runtime, and force:false keeps the earlier one', () => {
    const original = defaultCodecRegistry();
    const custom = new CodecRegistry([new NoneCodec()]);
    configureDefaultCodecRegistry(custom, false);
    expect(defaultCodecRegistry()).toBe(original);
    configureDefaultCodecRegistry(custom);
    expect(defaultCodecRegistry()).toBe(custom);
    configureDefaultCodecRegistry(original);
  });
});
