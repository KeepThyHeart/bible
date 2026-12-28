import { afterEach, describe, expect, it } from 'vitest';
import { exposeProbe } from './probe';
import { TESTING_STORAGE_KEY } from './exploreService';

type W = { __exploreProbe?: boolean; __exploreQ?: unknown };
const w = window as unknown as W;

describe('the browser-check probe', () => {
  afterEach(() => { localStorage.removeItem(TESTING_STORAGE_KEY); delete w.__exploreProbe; delete w.__exploreQ; });

  it('exposes nothing while the testing switch is off', () => {
    w.__exploreProbe = true;
    exposeProbe({ id: 'x' });
    expect(w.__exploreQ).toBeUndefined();
  });
  it('needs the hook flag as well as the switch', () => {
    localStorage.setItem(TESTING_STORAGE_KEY, '1');
    exposeProbe({ id: 'x' });
    expect(w.__exploreQ).toBeUndefined();
  });
  it('exposes the question with the switch on and the hook set', () => {
    localStorage.setItem(TESTING_STORAGE_KEY, '1');
    w.__exploreProbe = true;
    exposeProbe({ id: 'x' });
    expect(w.__exploreQ).toEqual({ id: 'x' });
  });
});
