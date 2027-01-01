/**
 * The plans followed in this browser, in `localStorage` under one key: `{ v: 1, current, plans, announce }`. Another tab's
 * changes arrive through the `storage` event; every change is made on a fresh read, so two tabs do not undo
 * each other. With storage blocked (private mode) the plans last as long as the page.
 */
import { ReadingPlans } from '@bible/core/browser';
import { PLANS_STORAGE_KEY } from './storageKey';
import { readSavedPlan } from './savedPlan';
import type { SavedPlan } from './savedPlan';

interface Saved {
  current: string | null;
  plans: Record<string, SavedPlan>;
  /** The book and chapter are said before each reading. */
  announce: boolean;
}

export const todayIso = (): ReadingPlans.IsoDate => ReadingPlans.readingDate(new Date());

function parse(raw: string | null): Saved {
  const out: Saved = { current: null, plans: {}, announce: true };
  try {
    const d = JSON.parse(raw ?? 'null') as { v?: unknown; current?: unknown; plans?: unknown } | null;
    if (d?.v !== 1 || typeof d.plans !== 'object' || d.plans === null) return out;
    out.announce = (d as { announce?: unknown }).announce !== false;
    for (const p of Object.values(d.plans)) {
      const plan = readSavedPlan(p);
      if (plan) out.plans[plan.key] = plan;
    }
    if (typeof d.current === 'string' && out.plans[d.current]) out.current = d.current;
  } catch { /* damaged: start empty */ }
  return out;
}

export class PlanStore {
  private state: Saved;
  private blocked = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: Storage | null = safeStorage()) {
    this.state = this.read();
  }

  /** The plan last opened or listened to. */
  get current(): SavedPlan | null {
    return this.state.current ? this.state.plans[this.state.current] ?? null : null;
  }

  get(key: string): SavedPlan | undefined {
    return this.state.plans[key];
  }

  list(): SavedPlan[] {
    return Object.values(this.state.plans);
  }

  get announce(): boolean {
    return this.state.announce;
  }

  setAnnounce(on: boolean): void {
    this.change((s) => { s.announce = on; });
  }

  /** Save a plan and make it the current one. */
  put(plan: SavedPlan): void {
    this.change((s) => { s.plans = { ...s.plans, [plan.key]: plan }; s.current = plan.key; });
  }

  /** Change a plan that is still followed; nothing happens for one that was removed. */
  update(key: string, fn: (plan: SavedPlan) => SavedPlan): void {
    this.change((s) => {
      const plan = s.plans[key];
      if (!plan) return;
      s.plans = { ...s.plans, [key]: fn(plan) };
      s.current = key;
    });
  }

  remove(key: string): void {
    this.change((s) => {
      const { [key]: _gone, ...rest } = s.plans;
      s.plans = rest;
      if (s.current === key) s.current = Object.keys(rest)[0] ?? null;
    });
  }

  subscribe(fn: () => void): () => void {
    if (this.listeners.size === 0) globalThis.addEventListener?.('storage', this.onStorage);
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0) globalThis.removeEventListener?.('storage', this.onStorage);
    };
  }

  private readonly onStorage = (e: StorageEvent): void => {
    if (e.key !== PLANS_STORAGE_KEY && e.key !== null) return;
    this.state = this.read();
    this.notify();
  };

  private read(): Saved {
    try { return parse(this.storage?.getItem(PLANS_STORAGE_KEY) ?? null); } catch { return parse(null); }
  }

  private change(fn: (s: Saved) => void): void {
    const next = this.blocked || !this.storage ? { ...this.state } : this.read();
    fn(next);
    this.state = next;
    try {
      this.storage?.setItem(PLANS_STORAGE_KEY, JSON.stringify({ v: 1, ...next }));
      this.blocked = false;
    } catch { this.blocked = true; }
    this.notify();
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

function safeStorage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export const planStore = new PlanStore();
