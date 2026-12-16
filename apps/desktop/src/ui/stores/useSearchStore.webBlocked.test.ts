/**
 * QA cleanup 0239: Ideas search when web requests are off and no local pack
 * is installed asks before it runs, and shows a blocked state (never a keyword
 * fallback under an Ideas label) when it still runs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const performSearchMock = vi.fn();
const semanticSearchExMock = vi.fn();

vi.mock('../services/electronAPI', () => ({
  searchAPI: {
    performSearch: (...args: unknown[]) => performSearchMock(...args),
    semanticSearchEx: (...args: unknown[]) => semanticSearchExMock(...args),
    semanticAvailable: vi.fn().mockResolvedValue(false),
  },
  dictionaryAPI: { getAvailableDictionaries: vi.fn().mockResolvedValue([]), getEntryByKey: vi.fn() },
  remoteSemanticAPI: {},
}));

import { useSearchStore, ideasNeedsWebRequests } from './useSearchStore';
import { useNetworkStore } from './useNetworkStore';

const onlineStatus = { configured: true, consent: 'granted' as const, noticeVersion: 1, source: 'online' as const };

function setNetwork(allow: boolean, requestAllow = vi.fn().mockResolvedValue(allow)) {
  useNetworkStore.setState({ allowWebRequests: allow, loaded: true, requestAllow, load: vi.fn().mockResolvedValue(undefined) });
  return requestAllow;
}

describe('ideasNeedsWebRequests', () => {
  const base = { semanticAvailable: false, remoteSemanticStatus: onlineStatus };
  it('is true only with no local pack, the online source and web requests known to be off', () => {
    expect(ideasNeedsWebRequests(base, { allowWebRequests: false, loaded: true })).toBe(true);
    expect(ideasNeedsWebRequests(base, { allowWebRequests: true, loaded: true })).toBe(false);
    expect(ideasNeedsWebRequests(base, { allowWebRequests: false, loaded: false })).toBe(false);
    expect(ideasNeedsWebRequests({ ...base, semanticAvailable: true }, { allowWebRequests: false, loaded: true })).toBe(false);
    expect(ideasNeedsWebRequests({ ...base, remoteSemanticStatus: { ...onlineStatus, source: 'offline' } }, { allowWebRequests: false, loaded: true })).toBe(false);
  });
});

describe('useSearchStore - Ideas search with web requests off', () => {
  beforeEach(() => {
    performSearchMock.mockReset();
    semanticSearchExMock.mockReset();
    useSearchStore.setState({
      semanticAvailable: false,
      remoteSemanticStatus: onlineStatus,
      isSemanticMode: false,
      resultsForQuery: 'peace like a river',
      semanticNotice: null,
    });
  });

  it('asks (with the Ideas reason) before switching, and stays in keyword mode when declined', async () => {
    const requestAllow = setNetwork(false);
    await expect(useSearchStore.getState().requestIdeasMode()).resolves.toBe(false);
    expect(requestAllow).toHaveBeenCalledWith(true, 'ideas');
    expect(useSearchStore.getState().isSemanticMode).toBe(false);
    expect(semanticSearchExMock).not.toHaveBeenCalled();
  });

  it('switches to Ideas and runs the query when the user accepts', async () => {
    setNetwork(false, vi.fn().mockImplementation(async () => {
      useNetworkStore.setState({ allowWebRequests: true });
      return true;
    }));
    semanticSearchExMock.mockResolvedValue({ results: [], source: 'remote' });
    await expect(useSearchStore.getState().requestIdeasMode()).resolves.toBe(true);
    expect(useSearchStore.getState().isSemanticMode).toBe(true);
    await vi.waitFor(() => expect(semanticSearchExMock).toHaveBeenCalledTimes(1));
  });

  it('does not ask when the local pack is installed', async () => {
    const requestAllow = setNetwork(false);
    useSearchStore.setState({ semanticAvailable: true });
    semanticSearchExMock.mockResolvedValue({ results: [], source: 'local' });
    await expect(useSearchStore.getState().requestIdeasMode()).resolves.toBe(true);
    expect(requestAllow).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(semanticSearchExMock).toHaveBeenCalledTimes(1));
  });

  it('a search that still runs blocked sets the webBlocked state, stays in Ideas and sends nothing', async () => {
    setNetwork(false);
    useSearchStore.setState({ isSemanticMode: true });
    await useSearchStore.getState().performSemanticSearch('peace like a river');
    const st = useSearchStore.getState();
    expect(st.semanticNotice).toEqual({ kind: 'webBlocked' });
    expect(st.isSemanticMode).toBe(true);
    expect(st.semanticResults).toHaveLength(0);
    expect(semanticSearchExMock).not.toHaveBeenCalled();
  });

  it('switching to keyword clears the blocked state', async () => {
    setNetwork(false);
    useSearchStore.setState({ isSemanticMode: true });
    await useSearchStore.getState().performSemanticSearch('peace like a river');
    useSearchStore.getState().setSemanticMode(false);
    expect(useSearchStore.getState().semanticNotice).toBeNull();
    expect(useSearchStore.getState().isSemanticMode).toBe(false);
  });
});
