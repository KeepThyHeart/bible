import { describe, it, expect } from 'vitest';
import { resolveAppUpdateMode } from './appUpdateMode';

describe('resolveAppUpdateMode', () => {
  it('installs in-app when the install can replace itself', () => {
    expect(resolveAppUpdateMode({ supported: true })).toBe('in-app');
  });

  it('leaves updates to the store for a store package', () => {
    expect(resolveAppUpdateMode({ supported: false, reason: 'store-package' })).toBe('store');
  });

  it('falls back to the download page for any other reason', () => {
    expect(resolveAppUpdateMode({ supported: false, reason: 'deb-package' })).toBe('download-page');
    expect(resolveAppUpdateMode({ supported: false })).toBe('download-page');
  });

  it('falls back to the download page when main gave no answer', () => {
    expect(resolveAppUpdateMode(null)).toBe('download-page');
    expect(resolveAppUpdateMode(undefined)).toBe('download-page');
  });

  it('supported wins over a leftover reason', () => {
    expect(resolveAppUpdateMode({ supported: true, reason: 'store-package' })).toBe('in-app');
  });
});
