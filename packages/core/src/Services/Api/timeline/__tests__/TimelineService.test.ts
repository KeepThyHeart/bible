import { describe, it, expect, vi } from 'vitest';
import { TimelineService } from '../TimelineService';
import type { ServiceContext } from '../../ServiceContext';

const dataset = { chronologies: [], lanes: [], items: [] };

function make(repo: unknown) {
  const single = vi.fn(() => repo);
  const svc = new TimelineService({ modules: { single }, limits: {} } as unknown as ServiceContext);
  return { svc, single };
}

describe('TimelineService', () => {
  it('returns null and does not memoise it when no module is installed', () => {
    let repo: unknown = null;
    const svc = new TimelineService({ modules: { single: () => repo }, limits: {} } as unknown as ServiceContext);
    expect(svc.getDataset()).toBeNull();
    repo = { getDataset: () => dataset };
    expect(svc.getDataset()).toBe(dataset);
  });

  it('memoises a non-null dataset until reset', () => {
    const getDataset = vi.fn(() => dataset);
    const { svc } = make({ getDataset });
    svc.getDataset();
    svc.getDataset();
    expect(getDataset).toHaveBeenCalledTimes(1);
    svc.reset();
    svc.getDataset();
    expect(getDataset).toHaveBeenCalledTimes(2);
  });
});
