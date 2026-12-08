/**
 * Search scope "current module" means the Bible of the active tab (task 0244): it used to send no
 * module list, so the service searched whatever Bibles it had registered (the default one) and a
 * Chinese, Russian or Spanish tab found nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const bridge = vi.hoisted(() => ({ active: undefined as string | undefined, open: [] as string[] }));
vi.mock('./crossStoreBridge', async (orig) => ({
  ...(await orig<typeof import('./crossStoreBridge')>()),
  resolveActiveBibleModule: () => bridge.active,
  resolveOpenModuleAbbreviations: () => bridge.open,
}));
vi.mock('./useBookStore', () => ({ useBookStore: { getState: () => ({ destroyPanel: vi.fn() }) } }));
vi.mock('./useDictionaryStore', () => ({ useDictionaryStore: { getState: () => ({ destroyPanel: vi.fn() }) } }));

import { buildKeywordRequestOptions } from './useSearchStore';

const state = (scope: string | undefined, modules?: string[]) => ({
  searchOptions: { scope, modules } as never,
  includeRelatedWords: false,
});

describe('buildKeywordRequestOptions: current module', () => {
  beforeEach(() => { bridge.active = 'CUV'; bridge.open = ['CUV', 'KJV']; });

  it('searches the active tab\'s Bible', () => {
    expect(buildKeywordRequestOptions(state('currentModule'), '永生', 50).modules).toEqual(['CUV']);
    expect(buildKeywordRequestOptions(state(undefined), '永生', 50).modules).toEqual(['CUV']);
  });

  it('keeps an explicit module list and leaves other scopes alone', () => {
    expect(buildKeywordRequestOptions(state('currentModule', ['KJV']), 'love', 50).modules).toEqual(['KJV']);
    expect(buildKeywordRequestOptions(state('allBibles'), 'love', 50).modules).toBeUndefined();
    expect(buildKeywordRequestOptions(state('allOpenModules'), 'love', 50).modules).toEqual(['CUV', 'KJV']);
  });

  it('sends no list when no Bible is active', () => {
    bridge.active = undefined;
    expect(buildKeywordRequestOptions(state('currentModule'), 'love', 50).modules).toBeUndefined();
  });
});
