import { describe, it, expect, vi, afterEach } from 'vitest';
import { installTestService, uninstallTestService } from './ReadingPlans/testSupport';
import { useReadingPlanStore } from './useReadingPlanStore';

afterEach(() => { uninstallTestService(); vi.useRealTimers(); });

describe('useReadingPlanStore day rollover', () => {
  it('refreshes on window focus and at the rollover boundary', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date(2026, 9, 1, 12, 0));
    const { service } = installTestService();
    const spy = vi.spyOn(service, 'todayViews');
    await useReadingPlanStore.getState().refresh();
    expect(spy).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(spy).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(16 * 3600_000);
    expect(spy).toHaveBeenCalledTimes(3);
  });
});

describe('useReadingPlanStore after account sync', () => {
  it('refreshes when a sync pull applied changes, and stops after reset', async () => {
    const listeners: Array<() => void> = [];
    vi.resetModules();
    vi.doMock('./syncApplied', () => ({ onSyncApplied: (l: () => void) => { listeners.push(l); return () => { listeners.splice(listeners.indexOf(l), 1); }; } }));
    const support = await import('./ReadingPlans/testSupport');
    const { useReadingPlanStore: store, resetReadingPlanStoreForTests } = await import('./useReadingPlanStore');
    const { service } = support.installTestService();
    const spy = vi.spyOn(service, 'todayViews');
    await store.getState().refresh();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(listeners).toHaveLength(1);
    listeners[0]();
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    resetReadingPlanStoreForTests();
    expect(listeners).toHaveLength(0);
    support.uninstallTestService();
    vi.doUnmock('./syncApplied');
  });
});
