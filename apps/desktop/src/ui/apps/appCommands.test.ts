import { describe, it, expect, vi, beforeEach } from 'vitest';
import { appRegistry } from './appHost';
import { installAppCommands } from './appCommands';
import { usePreferencesStore } from '../stores/usePreferencesStore';

function fakeRegistry() {
  const cmds = new Map<string, { id: string; title: string; shortcut?: { key: string; mac?: string }; handler: () => void }>();
  return {
    cmds,
    register: vi.fn((c: any) => { cmds.set(c.id, c); return { dispose: () => { cmds.delete(c.id); } }; }),
  };
}
const i18n = {
  t: (key: string) => `[${key}]`,
  currentLocale: 'en',
  onDidChangeLocale: () => ({ dispose: vi.fn() }),
  resolve: (v: unknown) => String(v),
};

const desc = (id: string, order: number) => ({
  id, title: { key: `apps.${id}.title`, fallback: id.toUpperCase() }, icon: { kind: 'builtin' as const, name: 'app' },
  order, lifecycle: { keepAlive: 'always' as const, restore: 'reopen' as const },
});

describe('installAppCommands', () => {
  beforeEach(() => {
    for (const d of [...appRegistry.list()]) appRegistry.unregister(d.id);
    usePreferencesStore.setState({ appOrder: [], appHidden: [] });
  });

  it('registers app.open.<id> with Ctrl+Shift+<slot> by order; Study also takes Ctrl+Shift+0 without a duplicate palette entry', () => {
    appRegistry.register(desc('study', 0), { kind: 'builtin', moduleId: 'study' });
    appRegistry.register(desc('b', 20), { kind: 'builtin', moduleId: 'b' });
    const reg = fakeRegistry();
    installAppCommands({ registry: reg as never, i18n: i18n as never });
    expect(reg.cmds.get('app.open.study')!.shortcut).toEqual([
      { key: 'Ctrl+Shift+1', mac: 'Cmd+Shift+1' },
      { key: 'Ctrl+Shift+0', mac: 'Cmd+Shift+0' },
    ]);
    expect(reg.cmds.get('app.open.b')!.shortcut).toEqual({ key: 'Ctrl+Shift+2', mac: 'Cmd+Shift+2' });
    // B-032: one "Apps: Study" palette entry, not two.
    expect(reg.cmds.has('app.goToStudy')).toBe(false);
    expect([...reg.cmds.values()].filter((c) => c.title === 'STUDY')).toHaveLength(1);
    expect(reg.cmds.get('app.open.b')!.title).toBe('B');
  });

  it('registers app.toggleRail only while there is a rail to hide', () => {
    usePreferencesStore.setState({ appSwitcher: 'auto', appRailCollapsed: false });
    appRegistry.register(desc('study', 0), { kind: 'builtin', moduleId: 'study' });
    const reg = fakeRegistry();
    const handle = installAppCommands({ registry: reg as never, i18n: i18n as never });
    expect(reg.cmds.has('app.toggleRail')).toBe(false);
    appRegistry.register(desc('b', 20), { kind: 'builtin', moduleId: 'b' });
    reg.cmds.get('app.toggleRail')!.handler();
    expect(usePreferencesStore.getState().appRailCollapsed).toBe(true);
    reg.cmds.get('app.toggleRail')!.handler();
    expect(usePreferencesStore.getState().appRailCollapsed).toBe(false);
    usePreferencesStore.setState({ appSwitcher: 'none' });
    expect(reg.cmds.has('app.toggleRail')).toBe(false);
    usePreferencesStore.setState({ appSwitcher: 'auto' });
    handle.dispose();
  });

  it('falls back to app.goToStudy when Study is not a listed app', () => {
    appRegistry.register(desc('b', 20), { kind: 'builtin', moduleId: 'b' });
    const reg = fakeRegistry();
    installAppCommands({ registry: reg as never, i18n: i18n as never });
    expect(reg.cmds.get('app.goToStudy')!.shortcut).toEqual({ key: 'Ctrl+Shift+0', mac: 'Cmd+Shift+0' });
  });

  it('disposes the command of an unregistered app and follows the user order', () => {
    appRegistry.register(desc('study', 0), { kind: 'builtin', moduleId: 'study' });
    const b = appRegistry.register(desc('b', 20), { kind: 'builtin', moduleId: 'b' });
    const reg = fakeRegistry();
    const handle = installAppCommands({ registry: reg as never, i18n: i18n as never });
    usePreferencesStore.setState({ appOrder: ['b', 'study'] });
    expect(reg.cmds.get('app.open.b')!.shortcut!.key).toBe('Ctrl+Shift+1');
    b.dispose();
    expect(reg.cmds.has('app.open.b')).toBe(false);
    expect((reg.cmds.get('app.open.study')!.shortcut as unknown as Array<{ key: string }>)[0].key).toBe('Ctrl+Shift+1');
    handle.dispose();
    expect(reg.cmds.size).toBe(0);
  });
});
