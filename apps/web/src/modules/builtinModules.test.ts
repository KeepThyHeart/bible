/**
 * App-level disable test (task 0113): the web app's real built-in module list,
 * registered through the real host with a dev override switching modules off,
 * the way a developer boots it with `localStorage['kth.modules'] = '-host-panes'`.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { resolvePhoneView } from './host/panes';

async function boot(override: string) {
  vi.resetModules();
  localStorage.setItem('kth.modules', override);
  const { registerBuiltinModules } = await import('./builtinModules');
  const host = await import('./moduleHost');
  registerBuiltinModules();
  return host;
}

beforeEach(() => localStorage.clear());

describe('web app boot with a module disabled', () => {
  it('boots with every built-in module on by default', async () => {
    const { modulePoints, featureModules } = await boot('');
    expect(modulePoints.paneModes.list().map((p) => p.id)).toContain('study');
    expect(featureModules.list().every((m) => m.enabled || m.offReason)).toBe(true);
  }, 60_000);

  it('drops the disabled module\'s panes and phone views and keeps the rest', async () => {
    const { modulePoints, featureModules } = await boot('-host-panes');
    expect(modulePoints.paneModes.list().map((p) => p.id)).toEqual(['wordStudy', 'similar']); // the other modules' panes stay
    expect(modulePoints.newTabTiles.list().length).toBeGreaterThan(0); // host-ui is unaffected
    expect(featureModules.list().find((m) => m.id === 'host-panes')).toMatchObject({ enabled: false, offReason: 'override' });
    // The phone shell then has no study/commentary view: it lands on the reader, not on a blank screen.
    const phoneViews = new Set(modulePoints.paneModes.list().filter((p) => p.phoneView).map((p) => p.id));
    expect(resolvePhoneView('commentary', phoneViews)).toBe('bible');
  }, 60_000);
});

/**
 * 1.0.2-beta.1 showed Presenter, Word Study and Games on a site that had them off
 * whenever /api/config failed or timed out: no config read as "nothing is off".
 */
describe('web app boot without the site config', () => {
  const HIDDEN = ['present', 'games', 'word-study', 'xref-graph', 'keyword-marks', 'measures'];

  async function bootWith(cfg: Record<string, unknown> | null) {
    vi.resetModules();
    const { setClientConfig } = await import('../utils/clientConfig');
    setClientConfig(cfg);
    const { registerBuiltinModules } = await import('./builtinModules');
    const host = await import('./moduleHost');
    const { appRegistry } = await import('../host/appHost');
    registerBuiltinModules();
    const enabled = host.featureModules.list().filter((m) => m.enabled).map((m) => m.id);
    return { enabled, apps: appRegistry.list().map((a) => a.id), core: host.CORE_MODULE_IDS };
  }

  it('shows only the core modules when this browser never got a config', async () => {
    const { enabled, apps, core } = await bootWith(null);
    expect([...enabled].sort()).toEqual([...core].sort());
    expect(apps).not.toContain('present');
    expect(apps).not.toContain('games');
  }, 60_000);

  it('keeps switched-off modules off after a boot that had the config', async () => {
    const online = await bootWith({ modules: { disabled: HIDDEN } });
    for (const id of HIDDEN) expect(online.enabled).not.toContain(id);
    const offline = await bootWith(null);
    expect([...offline.enabled].sort()).toEqual([...online.enabled].sort());
  }, 60_000);

  it('keeps a module the site has on available offline', async () => {
    await bootWith({ modules: { disabled: HIDDEN.filter((id) => id !== 'games') } });
    const { enabled } = await bootWith(null);
    expect(enabled).toContain('games');
    expect(enabled).not.toContain('present');
  }, 60_000);
});
