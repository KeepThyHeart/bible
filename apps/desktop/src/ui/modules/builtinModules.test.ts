/**
 * App-level disable test (task 0113): the desktop renderer's real built-in module
 * list, registered through the real host with a dev override switching a module
 * off, the way a developer boots it with `localStorage['kth.modules'] = '-host'`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import releaseProfiles from '../../../release-profiles.json';
import { installModuleBootHooks, trackHost } from './moduleTestHooks';

installModuleBootHooks(() => import('./builtinModules'));

async function boot(override: string) {
  vi.resetModules();
  window.localStorage.setItem('kth.modules', override);
  const { registerBuiltinModules } = await import('./builtinModules');
  const host = await import('./moduleHost');
  registerBuiltinModules();
  trackHost(host);
  return host;
}

beforeEach(() => window.localStorage.clear());

describe('desktop renderer boot with a module disabled', () => {
  it('registers panels and tiles by default', async () => {
    const { modulePoints } = await boot('');
    expect(modulePoints.panelTypes.list().length).toBeGreaterThan(0);
    expect(modulePoints.newTabTiles.list().length).toBeGreaterThan(0);
  }, 60_000);

  it('drops the disabled module\'s contributions and keeps the other module\'s', async () => {
    const { modulePoints, featureModules } = await boot('-host');
    // Only the host's panel types are gone; migrated feature modules keep theirs.
    expect(modulePoints.panelTypes.has('bible')).toBe(false);
    for (const id of ['genealogy', 'timeline', 'reading-plans', 'quiz']) expect(modulePoints.panelTypes.has(id)).toBe(true);
    expect(modulePoints.newTabTiles.list().length).toBeGreaterThan(0);
    expect(featureModules.list().find((m) => m.id === 'host')).toMatchObject({ enabled: false, offReason: 'override' });
  }, 60_000);
});

describe('release build (base profile)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ships only the core reader and reading plans', async () => {
    vi.stubGlobal('__BIBLE_ENABLED_MODULES__', releaseProfiles.base.enabledModules.join(','));
    const { featureModules } = await boot('');
    const { appRegistry } = await import('../apps/appHost');
    const on = featureModules.list().filter((m) => m.enabled).map((m) => m.id);
    // Every id in the allowlist is a real module, and nothing else is on.
    expect([...on].sort()).toEqual([...releaseProfiles.base.enabledModules].sort());
    expect(appRegistry.has('reading-plans')).toBe(true);
    for (const id of ['present', 'quiz', 'memory', 'timeline']) expect(appRegistry.has(id)).toBe(false);
  }, 60_000);
});

describe('speech module (recite flag)', () => {
  it('is registered and on by default (recite is on in 1.0)', async () => {
    const { featureModules } = await boot('');
    expect(featureModules.list().find((m) => m.id === 'speech')).toMatchObject({ enabled: true });
  }, 60_000);
});

describe('desktop dev runtime off switch', () => {
  it('window.kthModules.disable removes a module\'s app and commands and enable restores them', async () => {
    vi.resetModules();
    const { registerBuiltinModules } = await import('./builtinModules');
    const host = await import('./moduleHost');
    const { appRegistry } = await import('../apps/appHost');
    registerBuiltinModules();
    expect(appRegistry.has('quiz')).toBe(true);
    const k = (window as unknown as { kthModules: { disable(id: string): void; enable(id: string): void } }).kthModules;
    k.disable('quiz');
    expect(appRegistry.has('quiz')).toBe(false);
    k.enable('quiz');
    expect(appRegistry.has('quiz')).toBe(true);
    expect(host.featureModules.isEnabled('quiz')).toBe(true);
  }, 60_000);
});
