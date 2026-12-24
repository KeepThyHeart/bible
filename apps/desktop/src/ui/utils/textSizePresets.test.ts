import { describe, expect, it } from 'vitest';
import { presetForScale, scaleForPreset, TEXT_SIZE_PRESETS } from './textSizePresets';

describe('textSizePresets', () => {
  it('maps each preset scale back to its id', () => {
    for (const p of TEXT_SIZE_PRESETS) {
      expect(presetForScale(p.scale)).toBe(p.id);
      expect(scaleForPreset(p.id)).toBe(p.scale);
    }
  });
  it('defaults (1.0) to Normal', () => expect(presetForScale(1)).toBe('normal'));
  it('tolerates float noise', () => expect(presetForScale(1.2000000001)).toBe('large'));
  it('returns null for custom values', () => {
    expect(presetForScale(1.05)).toBeNull();
    expect(presetForScale(0.7)).toBeNull();
    expect(presetForScale(1.5)).toBeNull();
  });
});
