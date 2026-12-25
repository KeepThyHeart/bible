import { describe, it, expect } from 'vitest';
import { createServices } from '../registry';
import { dispatch } from '../rpc';
import type { ServiceContext } from '../ServiceContext';

const ctx = { modules: { list: () => [], repo: () => null, single: () => null, dictionary: () => null }, limits: {} } as unknown as ServiceContext;

describe('createServices', () => {
  it('builds every group lazily and caches it', () => {
    const s = createServices(ctx);
    for (const k of ['bible','commentary','dictionary','interlinear','strongs','xref','topical','tagGraph','studyOverview','modules','wordStudy','quiz','timeline','xrefGraph'] as const) {
      expect(s[k]).toBeDefined();
      expect(s[k]).toBe(s[k]);
    }
  });
  it('dispatch reaches a service method', () => {
    const r = dispatch(createServices(ctx), { id: 1, svc: 'quiz', op: 'getCatalog', args: [] });
    expect(r.ok).toBe(false); // no quiz module: not_found, not a crash
  });
});
