import { describe, expect, it, vi } from 'vitest';
import type { ParsedReference } from '@bible/core/browser';
import { handleIntent, installIntentIn, routeIntent, type IntentInPlugin } from './intentIn';

const john316: ParsedReference = { isValid: true, book: 43, chapter: 3, verse: 16, originalText: 'John 3:16' };
const parser = {
  parse: (t: string): ParsedReference =>
    /^john 3:16$/i.test(t) ? john316
    : /^jon 3$/i.test(t) ? { isValid: true, book: 43, chapter: 3, fuzzyMatch: true, originalText: t }
    : { isValid: false, originalText: t },
};

describe('routeIntent', () => {
  it('opens a ref payload as a passage', () => {
    expect(routeIntent({ kind: 'ref', value: ' John 3:16 ' }, parser)).toEqual({ type: 'ref', ref: john316 });
  });
  it('shared text that parses as a reference opens the passage', () => {
    expect(routeIntent({ kind: 'text', value: 'john 3:16' }, parser)).toMatchObject({ type: 'ref' });
  });
  it('other shared text searches', () => {
    expect(routeIntent({ kind: 'text', value: 'love your enemies' }, parser)).toEqual({ type: 'search', query: 'love your enemies' });
  });
  it('a fuzzy match in shared text is searched, not opened', () => {
    expect(routeIntent({ kind: 'text', value: 'Jon 3' }, parser)).toMatchObject({ type: 'search' });
  });
  it('an unparsable ref payload falls back to search', () => {
    expect(routeIntent({ kind: 'ref', value: 'Zzz 9' }, parser)).toEqual({ type: 'search', query: 'Zzz 9' });
  });
  it('trims to 500 characters and never parses a long text as a reference', () => {
    const spy = vi.fn(parser.parse);
    const r = routeIntent({ kind: 'text', value: 'a'.repeat(900) }, { parse: spy });
    expect(r).toMatchObject({ type: 'search' });
    expect((r as { query: string }).query).toHaveLength(500);
    expect(spy).not.toHaveBeenCalled();
  });
  it('ignores empty or unknown payloads', () => {
    expect(routeIntent({}, parser)).toEqual({ type: 'none' });
    expect(routeIntent({ kind: 'text', value: '   ' }, parser)).toEqual({ type: 'none' });
    expect(routeIntent(null, parser)).toEqual({ type: 'none' });
  });
});

describe('installIntentIn', () => {
  const setup = (pending: object) => {
    let cb: ((p: object) => void) | undefined;
    const plugin: IntentInPlugin = {
      takePending: async () => pending as never,
      addListener: (_e, c) => { cb = c as never; return { remove: vi.fn() }; },
    };
    const openRef = vi.fn();
    const openSearch = vi.fn();
    return { plugin, openRef, openSearch, emit: (p: object) => cb?.(p), deps: { parser, openRef, openSearch } };
  };
  it('consumes the cold-start intent then live events', async () => {
    const s = setup({ kind: 'text', value: 'grace' });
    installIntentIn(s.deps, s.plugin);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.openSearch).toHaveBeenCalledWith('grace');
    s.emit({ kind: 'ref', value: 'John 3:16' });
    expect(s.openRef).toHaveBeenCalledWith(john316);
  });
  it('empty pending does nothing; dispose stops events; no plugin is a no-op', async () => {
    const s = setup({});
    const off = installIntentIn(s.deps, s.plugin);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.openRef).not.toHaveBeenCalled();
    off();
    s.emit({ kind: 'text', value: 'x' });
    expect(s.openSearch).not.toHaveBeenCalled();
    expect(installIntentIn(s.deps, null)()).toBeUndefined();
    expect(handleIntent(null, s.deps)).toEqual({ type: 'none' });
  });
});
