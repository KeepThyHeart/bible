/** The Reading plans web module through the real host: manifest, the `readingPlans` flag (needs `localUserDb`), the app. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { validateBuiltinManifest } from '@bible/core/browser';
import { readingPlansManifest } from '../manifest';

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => localStorage.clear());

async function boot(features: Record<string, boolean>) {
  vi.resetModules();
  localStorage.setItem('kth.modules', '');
  const { setClientConfig } = await import('../../../utils/clientConfig');
  setClientConfig({ features } as never);
  const { registerBuiltinModules } = await import('../../builtinModules');
  const host = await import('../../moduleHost');
  const apps = await import('../../../host/appHost');
  registerBuiltinModules();
  return { ...host, ...apps };
}

describe('the Reading plans web manifest', () => {
  it('validates, is web-only and carries the flag and the deep link', () => {
    expect(validateBuiltinManifest(readingPlansManifest)).toEqual([]);
    expect(readingPlansManifest.flag).toBe('readingPlans');
    expect(readingPlansManifest.platforms).toEqual(['web']);
    expect(readingPlansManifest.contributes.apps?.[0]).toMatchObject({
      id: 'reading-plans', deepLink: { segment: 'reading-plans' }, platforms: ['web'],
    });
  });
});

describe('the Reading plans module', () => {
  it('is registered but off by default, contributing no app', async () => {
    const h = await boot({});
    expect(h.featureModules.list().find((m) => m.id === 'reading-plans')).toMatchObject({ enabled: false, offReason: 'flag' });
    expect(h.appRegistry.get('reading-plans')).toBeUndefined();
  });

  it('stays off while localUserDb is off (the flag requires it)', async () => {
    const h = await boot({ readingPlans: true });
    expect(h.appRegistry.get('reading-plans')).toBeUndefined();
  });

  it('adds its app to the launcher with both flags on', async () => {
    const h = await boot({ readingPlans: true, localUserDb: true });
    expect(h.featureModules.isEnabled('reading-plans')).toBe(true);
    expect(h.appRegistry.get('reading-plans')).toMatchObject({ id: 'reading-plans', deepLink: { segment: 'reading-plans' } });
  });
});
