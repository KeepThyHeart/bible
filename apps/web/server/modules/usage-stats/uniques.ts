import { createHmac, randomBytes } from 'node:crypto';

/**
 * Per-UTC-day visitor key. The salt lives only in memory and is replaced at
 * rollover, so keys cannot be linked across days (or recomputed after the
 * salt is gone). Keys are never returned outside the collector or persisted.
 */
export class DailyUniques {
  private salt: Buffer;
  private day: string;
  private readonly random: (n: number) => Buffer;

  constructor(opts: { day: string; random?: (n: number) => Buffer; now?: () => Date }) {
    this.random = opts.random ?? randomBytes;
    this.day = opts.day;
    this.salt = this.random(32);
  }

  get currentDay(): string { return this.day; }

  visitorKey(ip: string, ua: string, site: string): string {
    return createHmac('sha256', this.salt)
      .update(ip + '\n' + ua + '\n' + site)
      .digest()
      .subarray(0, 16)
      .toString('latin1');
  }

  /** New salt for a new day; the old one is dropped. */
  rollover(day: string): void {
    this.salt = this.random(32);
    this.day = day;
  }
}
