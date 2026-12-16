import { logger } from '../../utils/logger.js';
import { DayAggregator, foldDay } from './aggregator.js';
import type { StatsStore } from './store.js';
import type { FoldedDay, RecordInput } from './types.js';
import { DailyUniques } from './uniques.js';

export interface CollectorOptions {
  store: StatsStore;
  k: number;
  site: string;
  retentionDays: number | null;
  restrictedCountries?: ReadonlySet<string>;
  now?: () => Date;
  random?: (n: number) => Buffer;
}

export class UsageCollector {
  private readonly store: StatsStore;
  private readonly k: number;
  private readonly site: string;
  private readonly retentionDays: number | null;
  private readonly restricted: ReadonlySet<string>;
  private readonly now: () => Date;
  private uniques: DailyUniques;
  private agg = new DayAggregator();
  private base: FoldedDay | undefined;
  private day: string;
  private timer: ReturnType<typeof setInterval> | null = null;
  private dirty = false;

  constructor(opts: CollectorOptions) {
    this.store = opts.store;
    this.k = opts.k;
    this.site = opts.site;
    this.retentionDays = opts.retentionDays;
    this.restricted = opts.restrictedCountries ?? new Set();
    this.now = opts.now ?? (() => new Date());
    this.day = this.today();
    this.uniques = new DailyUniques({ day: this.day, random: opts.random });
    this.base = this.safeLoad(this.day);
  }

  private today(): string { return this.now().toISOString().slice(0, 10); }

  private safeLoad(day: string): FoldedDay | undefined {
    try { return this.store.loadDay(day); } catch (err) { this.warn(err); return undefined; }
  }

  private warn(err: unknown): void {
    logger.warn('[usage-stats] flush failed ' + (err instanceof Error ? err.message : ''));
  }

  /**
   * Close a finished day (final write, prune, new aggregator). Never writes today, so it is safe to call
   * before every dashboard read: the day after midnight is final the moment the clock passes it.
   */
  rollover(): void {
    const today = this.today();
    if (today === this.day) return;
    this.writeCurrent();
    if (this.retentionDays != null) {
      const cutoff = new Date(Date.parse(today + 'T00:00:00Z') - this.retentionDays * 86400000)
        .toISOString().slice(0, 10);
      try { this.store.prune(cutoff); } catch (err) { this.warn(err); }
    }
    this.uniques.rollover(today);
    this.agg = new DayAggregator();
    this.day = today;
    this.dirty = false;
    this.base = this.safeLoad(today);
  }

  record(input: RecordInput): void {
    this.rollover();
    // ip/ua are used only for the in-memory HMAC and are not retained.
    const key = this.uniques.visitorKey(input.ip, input.ua, this.site);
    this.agg.record(key, input.place, input.restricted, input.device, input.views, input.events, input.lang, input.referrer);
    this.dirty = true;
  }

  private writeCurrent(): void {
    if (!this.dirty) return;
    try {
      this.store.writeDay(this.day, foldDay(this.agg, { k: this.k, base: this.base, restricted: this.restricted }));
      this.dirty = false;
    } catch (err) {
      this.warn(err);
    }
  }

  flush(): void {
    this.rollover();
    this.writeCurrent();
  }

  start(intervalMs: number): void {
    this.stop();
    this.timer = setInterval(() => this.flush(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.flush();
  }
}
