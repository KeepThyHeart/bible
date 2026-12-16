import { describe, it, expect, beforeEach, vi } from 'vitest';

const books = { tag: 'books' };
const getByType = vi.fn((type: string) => [{ type }]);
vi.mock('./sharedMainDb', () => ({
  getSharedBookRepo: () => books,
  getSharedModuleMetadataRepo: () => ({ getByType }),
}));

import {
  desktopServiceContext,
  registerDesktopLoader,
  registerDesktopSingle,
  resetDesktopServiceRegistry,
} from './coreServices';

describe('desktopServiceContext', () => {
  beforeEach(() => resetDesktopServiceRegistry());

  it('returns a context with no caps and no visibility filter', () => {
    const ctx = desktopServiceContext();
    expect(ctx.limits).toEqual({});
    expect(ctx.visibility).toBeUndefined();
    expect(ctx.modules.books()).toBe(books);
    expect(ctx.votd).toBeTruthy();
    expect(ctx.votd).toBe(ctx.votd);
  });

  it('lists from the shared metadata repo and reads repos from registered loaders', () => {
    const repo = { r: 1 };
    registerDesktopLoader('commentary', { get: (a) => (a === 'mhc' ? repo : null) });
    registerDesktopSingle('timeline', () => repo);
    const { modules } = desktopServiceContext();
    expect(modules.list('commentary')).toEqual([{ type: 'commentary' }]);
    expect(modules.repo('commentary', 'mhc')).toBe(repo);
    expect(modules.repo('commentary', 'nope')).toBeNull();
    expect(modules.repo('bible', 'KJV')).toBeNull();
    expect(modules.single('timeline')).toBe(repo);
    expect(modules.single('tagGraph')).toBeNull();
  });
});
