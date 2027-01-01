import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanStore, todayIso } from './planStore';
import { PLANS_STORAGE_KEY } from './storageKey';
import { markReading, startPlan } from './savedPlan';
import type { SavedPlan } from './savedPlan';

const plan = (key: string, day = 1): SavedPlan => startPlan({ key, version: 1 }, day, '2027-01-01');
const saved = () => JSON.parse(localStorage.getItem(PLANS_STORAGE_KEY) ?? 'null');

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('PlanStore', () => {
  it('starts empty and keeps what it is given for the next page load', () => {
    const store = new PlanStore();
    expect(store.list()).toEqual([]);
    expect(store.current).toBeNull();
    store.put(plan('mcheyne', 3));
    store.update('mcheyne', (p) => markReading(p, { day: 3, reading: 1 }, true, '2027-01-02'));
    store.setAnnounce(false);
    const later = new PlanStore();
    expect(later.current).toMatchObject({ key: 'mcheyne', startDay: 3, done: { 3: [1] }, last: '2027-01-02' });
    expect(later.announce).toBe(false);
  });

  it('the plan last put or changed is the current one; removing it goes back to another', () => {
    const store = new PlanStore();
    store.put(plan('a'));
    store.put(plan('b'));
    expect(store.current?.key).toBe('b');
    store.update('a', (p) => p);
    expect(store.current?.key).toBe('a');
    store.remove('a');
    expect(store.current?.key).toBe('b');
    store.remove('b');
    expect(store.current).toBeNull();
  });

  it('does not bring back a removed plan when something late changes it', () => {
    const store = new PlanStore();
    store.put(plan('a'));
    store.remove('a');
    store.update('a', (p) => ({ ...p, startDay: 9 }));
    expect(store.list()).toEqual([]);
  });

  it('two tabs do not undo each other: a change is made on what is stored now', () => {
    const one = new PlanStore();
    const two = new PlanStore();
    one.put(plan('a'));
    two.put(plan('b'));
    expect(Object.keys(saved().plans)).toEqual(['a', 'b']);
  });

  it("hears another tab's change while someone listens, and not after", () => {
    const store = new PlanStore();
    const heard = vi.fn();
    const off = store.subscribe(heard);
    new PlanStore().put(plan('a'));
    window.dispatchEvent(new StorageEvent('storage', { key: 'something-else' }));
    expect(heard).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent('storage', { key: PLANS_STORAGE_KEY }));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(store.get('a')).toBeDefined();
    off();
    window.dispatchEvent(new StorageEvent('storage', { key: PLANS_STORAGE_KEY }));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it.each(['not json', '[]', '{"v":2,"plans":{}}', '{"v":1,"plans":null}', '{"v":1,"plans":{"a":{"key":"a"}},"current":"a"}'])('starts empty from %s', (raw) => {
    localStorage.setItem(PLANS_STORAGE_KEY, raw);
    const store = new PlanStore();
    expect(store.list()).toEqual([]);
    expect(store.current).toBeNull();
    expect(store.announce).toBe(true);
  });

  it('drops only the damaged plan, and a current plan that is gone', () => {
    localStorage.setItem(PLANS_STORAGE_KEY, JSON.stringify({ v: 1, current: 'bad', plans: { a: plan('a'), bad: { key: 'bad' } } }));
    const store = new PlanStore();
    expect(store.list().map((p) => p.key)).toEqual(['a']);
    expect(store.current).toBeNull();
  });

  it('with storage refused, changes last as long as the page and do not undo each other', () => {
    const refuse = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } } as unknown as Storage;
    const store = new PlanStore(refuse);
    store.put(plan('a'));
    store.put(plan('b'));
    expect(store.list().map((p) => p.key)).toEqual(['a', 'b']);
    const none = new PlanStore(null);
    none.put(plan('a'));
    none.setAnnounce(false);
    expect(none.get('a')).toBeDefined();
    expect(none.announce).toBe(false);
  });

  it('today is a local calendar date', () => {
    expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
