/**
 * "Listen to today's reading": a plan day's unread readings as one listening session, and the question asked
 * afterwards. Nothing is ticked here. What was heard is kept on this device (never synced) so the question is still
 * there after a lock, a reload or a dropped connection; the app shows it and ticks only what the user confirms.
 */
import { ReadingPlans } from '@bible/core/browser';
import type { AudioStore } from './AudioStore';
import type { AudioPassage } from './passageQueue';

export const PENDING_LISTEN_KEY = 'kth.readingPlans.pendingListen';
const MAX_READINGS = ReadingPlans.MAX_LISTEN_ITEMS;
const MAX_LABEL = 120;

export interface PendingListenReading {
  /** Index of the reading within the plan day. */
  reading: number;
  label: string;
  heard: boolean;
}

/** What a listening session leaves behind until the user answers. */
export interface PendingListen {
  v: 1;
  enrollmentId: string;
  planName: string;
  day: number;
  startedAt: string;
  /** Set when the last reading finished. */
  endedAt?: string;
  readings: PendingListenReading[];
}

export type PendingStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const isIso = (s: unknown): s is string => typeof s === 'string' && s.length <= 40 && !Number.isNaN(Date.parse(s));
const text = (s: unknown, max: number): string | null => (typeof s === 'string' && s.length > 0 && s.length <= max ? s : null);

/** Strict: anything unexpected means no record. Never throws. */
export function sanitizePending(raw: unknown): PendingListen | null {
  try {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (r.v !== 1) return null;
    const enrollmentId = text(r.enrollmentId, 80);
    const planName = text(r.planName, MAX_LABEL) ?? '';
    if (!enrollmentId || !Number.isInteger(r.day) || (r.day as number) < 1 || (r.day as number) > 100000) return null;
    if (!isIso(r.startedAt) || (r.endedAt !== undefined && !isIso(r.endedAt))) return null;
    if (!Array.isArray(r.readings) || r.readings.length === 0 || r.readings.length > MAX_READINGS) return null;
    const readings: PendingListenReading[] = [];
    for (const x of r.readings) {
      if (!x || typeof x !== 'object') return null;
      const o = x as Record<string, unknown>;
      const label = text(o.label, MAX_LABEL);
      if (!Number.isInteger(o.reading) || (o.reading as number) < 0 || (o.reading as number) > 1000 || !label || typeof o.heard !== 'boolean') return null;
      readings.push({ reading: o.reading as number, label, heard: o.heard });
    }
    return {
      v: 1, enrollmentId, planName, day: r.day as number, startedAt: r.startedAt,
      ...(r.endedAt ? { endedAt: r.endedAt as string } : {}), readings,
    };
  } catch {
    return null;
  }
}

export class PendingListenStore {
  constructor(private readonly storage: PendingStorage, private readonly key = PENDING_LISTEN_KEY) {}

  load(): PendingListen | null {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return null;
      const p = sanitizePending(JSON.parse(raw));
      if (!p) this.clear();
      return p;
    } catch {
      this.clear();
      return null;
    }
  }

  save(p: PendingListen): void {
    try { this.storage.setItem(this.key, JSON.stringify(p)); } catch { /* storage full or blocked: the question is lost, never a tick */ }
  }

  clear(): void {
    try { this.storage.removeItem(this.key); } catch { /* ignore */ }
  }
}

/** Something to ask about: a reading was heard to its end, or the day's list finished. */
export function worthAsking(p: PendingListen | null): p is PendingListen {
  return !!p && (!!p.endedAt || p.readings.some(r => r.heard));
}

export interface PlanListenStart {
  tabId: string;
  view: ReadingPlans.TodayView;
  /** The words for one reading, as the plan screens show it ("Job 1:1-12"). */
  formatReading: (r: ReadingPlans.Reading) => string;
}

/** Starts a listening session on the audio store and keeps the pending record up to date. Ticks nothing. */
export class PlanListenController {
  private off: (() => void) | null = null;

  constructor(
    private readonly audio: AudioStore,
    private readonly pending: PendingListenStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * `nothing`: nothing to listen to today. `pending`: an earlier listening still has an unanswered "Mark as done?"
   * question; nothing starts (and nothing is overwritten) until it is answered or dismissed.
   */
  async start(o: PlanListenStart): Promise<'started' | 'nothing' | 'pending'> {
    const items = ReadingPlans.listenItemsFor(o.view);
    if (items.length === 0) return 'nothing';
    if (worthAsking(this.pending.load())) return 'pending';
    const passages: AudioPassage[] = [];
    const labels: string[] = [];
    const owner: number[] = []; // list index -> index in `items`
    items.forEach((it, i) => {
      const reading = o.view.readings.find(r => r.index === it.reading)!.reading;
      for (const p of it.passages) { passages.push(p); labels.push(o.formatReading(reading)); owner.push(i); }
    });
    const day = items[0].day;
    const session = `${o.view.enrollmentId}:${day}:${this.now().getTime()}`;
    const record = (heard: ReadonlySet<number>, ended: boolean, prev?: PendingListen): PendingListen => ({
      v: 1, enrollmentId: o.view.enrollmentId, planName: o.view.planName.slice(0, MAX_LABEL), day,
      startedAt: prev?.startedAt ?? this.now().toISOString(),
      ...(ended ? { endedAt: prev?.endedAt ?? this.now().toISOString() } : {}),
      readings: items.map((it, i) => ({
        reading: it.reading,
        label: labels[owner.indexOf(i)].slice(0, MAX_LABEL),
        // A reading counts as heard only when every passage of it was.
        heard: owner.every((own, idx) => own !== i || heard.has(idx)),
      })),
    });
    this.off?.();
    const initial = record(new Set(), false);
    this.pending.save(initial);
    let last = initial;
    this.off = this.audio.subscribe(() => {
      const s = this.audio.listSession;
      if (!s || s.id !== session) return;
      const next = record(new Set(s.heard), s.ended, last);
      if (JSON.stringify(next) !== JSON.stringify(last)) { last = next; this.pending.save(next); }
    });
    await this.audio.playPassages(o.tabId, passages, 0, { announce: 'always', labels, session });
    return 'started';
  }

  dispose(): void {
    this.off?.();
    this.off = null;
  }
}
