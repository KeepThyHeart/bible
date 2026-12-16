import { describe, it, expect, vi } from 'vitest';

const install = vi.fn();
vi.mock('../../../offline/moduleAssets', async () => {
  class ModuleConfirmRequiredError extends Error {
    constructor() { super('big'); }
  }
  return {
    ModuleConfirmRequiredError,
    findModuleManifest: () => ({}),
    installModuleAsset: (...a: unknown[]) => install(...a),
    refreshModuleCatalog: vi.fn(),
  };
});
vi.mock('../../../stores/offlineStore', () => ({ offlineStore: { isModuleDownloaded: () => false } }));
vi.mock('../../../stores/moduleStore', () => ({ moduleStore: {} }));
vi.mock('./offlineAudio', () => ({ trackDownloads: vi.fn() }));

import { ensureModuleText } from './downloads';
import { ModuleConfirmRequiredError } from '../../../offline/moduleAssets';

describe('ensureModuleText', () => {
  it('skips a module that needs confirmation', async () => {
    install.mockRejectedValueOnce(new (ModuleConfirmRequiredError as any)());
    await expect(ensureModuleText('BIG', new AbortController().signal)).resolves.toBeUndefined();
  });
  it('rethrows other errors', async () => {
    install.mockRejectedValueOnce(new Error('boom'));
    await expect(ensureModuleText('BIG', new AbortController().signal)).rejects.toThrow('boom');
  });
});
