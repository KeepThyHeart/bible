// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { installForegroundSync } from './foregroundSync';

function setup(throttleMs = 30_000) {
  const app: Array<(s: { isActive: boolean }) => void> = [];
  const doc: { vis: string; handlers: Array<() => void> } = { vis: 'hidden', handlers: [] };
  let t = 1_000_000;
  const syncNow = vi.fn(async () => undefined);
  const remove = vi.fn();
  const off = installForegroundSync({
    syncNow, throttleMs, now: () => t,
    app: { addListener: (_e, cb) => { app.push(cb); return { remove }; } },
    doc: {
      addEventListener: (_n: string, h: never) => { doc.handlers.push(h); },
      removeEventListener: (_n: string, h: never) => { doc.handlers = doc.handlers.filter((x) => x !== h); },
      get visibilityState() { return doc.vis as DocumentVisibilityState; },
    },
  });
  return { app, doc, syncNow, off, remove, advance: (ms: number) => { t += ms; } };
}

describe('installForegroundSync', () => {
  it('syncs on resume, never on background, and throttles a double event', () => {
    const s = setup();
    s.app[0]!({ isActive: false });
    expect(s.syncNow).not.toHaveBeenCalled();
    s.app[0]!({ isActive: true });
    s.doc.vis = 'visible'; s.doc.handlers[0]!(); // the WebView also reports visibility
    expect(s.syncNow).toHaveBeenCalledTimes(1);
    s.advance(31_000);
    s.app[0]!({ isActive: true });
    expect(s.syncNow).toHaveBeenCalledTimes(2);
  });

  it('a hidden visibilitychange does not sync, and dispose detaches', () => {
    const s = setup();
    s.doc.vis = 'hidden'; s.doc.handlers[0]!();
    expect(s.syncNow).not.toHaveBeenCalled();
    s.off();
    expect(s.doc.handlers).toHaveLength(0);
    expect(s.remove).toHaveBeenCalled();
    s.app[0]!({ isActive: true });
    expect(s.syncNow).not.toHaveBeenCalled();
  });

  it('survives a syncNow that rejects', async () => {
    const s = setup();
    s.syncNow.mockRejectedValueOnce(new Error('x'));
    s.app[0]!({ isActive: true });
    await Promise.resolve();
    expect(s.syncNow).toHaveBeenCalledTimes(1);
  });
});
