/**
 * Pauses inside the played stream.
 *
 * A pause between readings, or before a chapter starts again, is real silent audio played through the same
 * `<audio>` element as the reading, not a timer: a locked phone throttles timers but keeps playing audio, and a
 * browser lets the next audio start without a new tap only while the previous one ends.
 */

import type { AudioSegment } from '@bible/core/browser';
import { wavBlob } from './wav';

/**
 * A paragraph pause in the recordings is about 2.4 s (verse to verse is about 1.1 s); a new section (the next
 * reading, or a chapter or passage that repeats) waits slightly longer.
 */
export const PARAGRAPH_PAUSE_S = 2.4;
export const SECTION_PAUSE_S = 3.0;
/** After a spoken reference made by a voice, before the reading itself. */
export const AFTER_REFERENCE_PAUSE_S = 1.3;

const RATE_HZ = 8000;
const STEP_S = 0.1;

export type UrlApi = { createObjectURL(b: Blob): string; revokeObjectURL(u: string): void };

/** Makes silent WAV segments, cached by length (100 ms steps). `dispose()` revokes every blob URL. */
export class SilenceFactory {
  private readonly urls = new Map<number, string>();
  private n = 0;

  constructor(private readonly api: UrlApi = URL) {}

  /** `seconds` of silence (at least 0.1 s). With a player-side rate above 1 the length is scaled so it lasts `seconds` of real time. */
  silence(seconds: number, rate = 1): AudioSegment {
    const steps = Math.max(1, Math.round((seconds * (rate > 0 ? rate : 1)) / STEP_S));
    let url = this.urls.get(steps);
    if (!url) {
      url = this.api.createObjectURL(wavBlob(new Float32Array(Math.round(steps * STEP_S * RATE_HZ)), RATE_HZ));
      this.urls.set(steps, url);
    }
    return { id: `silence-${steps}-${this.n++}`, url, mime: 'audio/wav', offset: 0, duration: steps * STEP_S, verses: [] };
  }

  dispose(): void {
    for (const u of this.urls.values()) { try { this.api.revokeObjectURL(u); } catch { /* gone */ } }
    this.urls.clear();
  }
}
