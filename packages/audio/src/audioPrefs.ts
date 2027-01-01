/**
 * The listener's audio preferences: what is stored, how it is validated, and
 * how the speed actually used is derived from the wish.
 *
 * Stored under its own key, separate from `settingsStore`, so resetting the
 * reading settings does not wipe them and so this file has no dependencies. A
 * stored value is a wish, never trusted: every field is validated on load and a
 * bad one falls back to its default, so a hand-edited or older payload can never
 * put the feature in a state the UI cannot represent.
 */

import type { AudioCapabilities, AudioPrefs, AudioSourceChoice, RateRange } from '@bible/core/browser';

import type { PassageLoop } from './passageQueue';

export const AUDIO_PREFS_KEY = 'bible-audio-prefs';
const VERSION = 1;

/** Speed limits that hold whatever the provider (providers narrow this further). */
export const GLOBAL_RATE = { min: 0.5, max: 2 } as const;

const MAX_PER_TRANSLATION = 200;
const SOURCE_PATTERN = /^(auto|recorded|tts:[a-z0-9_-]+)$/;

/** Where the desktop player lives: docked under the toolbar, or in a floating pop-up. */
export type PlayerStyle = 'bar' | 'popup';
/** The app's preferences: the core contract plus UI-only fields the resolver never sees. */
/** Where the stop timer ends the reading: at a paragraph or a chapter boundary. */
export type TimerUnit = 'paragraph' | 'chapter';
export type AudioUiPrefs = AudioPrefs & {
  playerStyle: PlayerStyle; passageLoop: PassageLoop; passageShuffle: boolean; timerUnit: TimerUnit;
  /** Volume evening (web only; see `volumeEvening.ts`). */
  evenVolume: boolean;
};

/** The speeds the on-screen stepper walks through (each is clamped to what the source supports). */
export const RATE_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export const DEFAULT_AUDIO_PREFS: AudioUiPrefs = {
  source: 'auto',
  perTranslation: {},
  voiceByEngineLang: {},
  rate: 1,
  followAlong: true,
  autoScroll: true,
  continueAfterChapter: 'next-chapter',
  readChapterIntro: false,
  phoneBatteryNoticeSeen: {},
  // Desktop opens the simple player (the bar); its ⤢ button opens the full player and is remembered.
  playerStyle: 'bar',
  passageLoop: 'once',
  passageShuffle: false,
  timerUnit: 'paragraph',
  evenVolume: false,
};

export function defaultAudioPrefs(): AudioUiPrefs {
  return {
    ...DEFAULT_AUDIO_PREFS,
    perTranslation: {},
    voiceByEngineLang: {},
    phoneBatteryNoticeSeen: {},
  };
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

export const isSourceChoice = (x: unknown): x is AudioSourceChoice =>
  typeof x === 'string' && SOURCE_PATTERN.test(x);

/** Validate an unknown payload into prefs. Never throws. */
export function sanitizeAudioPrefs(raw: unknown): AudioUiPrefs {
  const out = defaultAudioPrefs();
  if (!isObject(raw)) return out;

  if (isSourceChoice(raw.source)) out.source = raw.source;

  if (isObject(raw.perTranslation)) {
    let kept = 0;
    for (const [module, value] of Object.entries(raw.perTranslation)) {
      if (kept >= MAX_PER_TRANSLATION) break;
      if (!isObject(value)) continue;
      const entry: { source?: AudioSourceChoice; voiceId?: string } = {};
      if (isSourceChoice(value.source)) entry.source = value.source;
      if (typeof value.voiceId === 'string' && value.voiceId) entry.voiceId = value.voiceId;
      if (Object.keys(entry).length > 0) { out.perTranslation[module] = entry; kept++; }
    }
  }

  if (isObject(raw.voiceByEngineLang)) {
    for (const [key, id] of Object.entries(raw.voiceByEngineLang)) {
      if (typeof id === 'string' && id) out.voiceByEngineLang[key] = id;
    }
  }

  if (typeof raw.rate === 'number' && Number.isFinite(raw.rate)) {
    out.rate = Math.min(GLOBAL_RATE.max, Math.max(GLOBAL_RATE.min, raw.rate));
  }
  if (typeof raw.followAlong === 'boolean') out.followAlong = raw.followAlong;
  if (typeof raw.autoScroll === 'boolean') out.autoScroll = raw.autoScroll;
  if (raw.continueAfterChapter === 'next-chapter' || raw.continueAfterChapter === 'stop') {
    out.continueAfterChapter = raw.continueAfterChapter;
  }
  if (typeof raw.readChapterIntro === 'boolean') out.readChapterIntro = raw.readChapterIntro;
  if (typeof raw.passageShuffle === 'boolean') out.passageShuffle = raw.passageShuffle;
  if (raw.passageLoop === 'once' || raw.passageLoop === 'list' || raw.passageLoop === 'passage') out.passageLoop = raw.passageLoop;
  if (raw.playerStyle === 'bar' || raw.playerStyle === 'popup') out.playerStyle = raw.playerStyle;
  if (raw.timerUnit === 'paragraph' || raw.timerUnit === 'chapter') out.timerUnit = raw.timerUnit;
  if (typeof raw.evenVolume === 'boolean') out.evenVolume = raw.evenVolume;

  if (isObject(raw.phoneBatteryNoticeSeen)) {
    for (const [engine, seen] of Object.entries(raw.phoneBatteryNoticeSeen)) {
      if (seen === true) out.phoneBatteryNoticeSeen[engine] = true;
    }
  }
  return out;
}

export function loadAudioPrefs(storage: Pick<Storage, 'getItem'> | null = safeStorage()): AudioUiPrefs {
  try {
    const text = storage?.getItem(AUDIO_PREFS_KEY);
    if (!text) return defaultAudioPrefs();
    return sanitizeAudioPrefs(JSON.parse(text));
  } catch {
    return defaultAudioPrefs();
  }
}

export function saveAudioPrefs(prefs: AudioUiPrefs, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(AUDIO_PREFS_KEY, JSON.stringify({ v: VERSION, ...prefs }));
  } catch { /* storage unavailable or full: the prefs simply do not persist */ }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // some privacy modes throw on access
  }
}

/**
 * The speed actually used: the wish clamped to the provider's range and snapped
 * to its step. A provider with no range has no speed control, so 1.
 */
export function effectiveRate(wish: number, caps: Pick<AudioCapabilities, 'rate'>): number {
  const range = caps.rate;
  if (!range) return 1;
  const clamped = Math.min(range.max, Math.max(range.min, wish));
  const steps = Math.round((clamped - range.min) / range.step + 1e-9);
  const snapped = range.min + steps * range.step;
  return Math.round(Math.min(range.max, Math.max(range.min, snapped)) * 100) / 100;
}

/**
 * The next speed preset above or below `current`, inside the source's range.
 * `null` at the bound, or when the source has no speed control.
 */
export function stepRate(current: number, dir: 1 | -1, range: RateRange | null | undefined): number | null {
  if (!range) return null;
  const eps = 1e-9;
  const inRange = RATE_PRESETS.filter(r => r >= range.min - eps && r <= range.max + eps);
  const next = dir === 1 ? inRange.find(r => r > current + eps) : [...inRange].reverse().find(r => r < current - eps);
  return next ?? null;
}
