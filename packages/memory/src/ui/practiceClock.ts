/**
 * The practice clock of a timed run (task 0287). It counts only time a practice screen is open and the
 * window is visible: `resume` when a practice screen opens (or the window shows), `pause` when it is left
 * (or the window hides). A mutable object on purpose: a run's flow value is copied from verse to verse,
 * and every copy must see the same clock. DOM-free; `now` always arrives as an argument.
 */
export class PracticeClock {
  private used = 0;
  private since: number | null = null;

  constructor(
    /** What this chunk may use, in ms. */
    readonly budgetMs: number,
  ) {}

  get running(): boolean {
    return this.since !== null;
  }

  resume(now: number): void {
    if (this.since === null) this.since = now;
  }

  pause(now: number): void {
    if (this.since === null) return;
    this.used += Math.max(0, now - this.since);
    this.since = null;
  }

  /** Practice time so far, in ms. */
  usedAt(now: number): number {
    return this.used + (this.since === null ? 0 : Math.max(0, now - this.since));
  }

  remainingAt(now: number): number {
    return Math.max(0, this.budgetMs - this.usedAt(now));
  }

  /** True once the budget is spent. The verse in progress still finishes; nothing new starts. */
  expiredAt(now: number): boolean {
    return this.usedAt(now) >= this.budgetMs;
  }
}
