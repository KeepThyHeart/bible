/**
 * The phone build's native TTS engine factory. Loaded only through a dynamic import behind `isPhoneBuild()` (see
 * `modules/audio/lib/initAudio.ts`), so the website and desktop bundles never contain the native engine. Capacitor is
 * reached through its global, so the web package has no dependency on it.
 */
import { createNativeTtsFactory } from '@bible/audio';
import type { TtsFilePlugin } from '@bible/audio';
import type { TtsEngineFactory } from '@bible/core/browser';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  registerPlugin?: <T>(name: string) => T;
  convertFileSrc?: (path: string) => string;
}

function capacitor(): CapacitorGlobal | undefined {
  return (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

/** The "TtsFile" Java plugin, or null outside the native app. */
export function getTtsFilePlugin(): TtsFilePlugin | null {
  const c = capacitor();
  return c?.isNativePlatform?.() && c.registerPlugin ? c.registerPlugin<TtsFilePlugin>('TtsFile') : null;
}

/** Reads a synthesized WAV through the WebView's file URL for it. */
export async function readFileUrl(url: string, fetchFn: typeof fetch = fetch): Promise<ArrayBuffer> {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`could not read synthesized audio (${res.status})`);
  return res.arrayBuffer();
}

/** The native engine factory, or null when the TtsFile plugin is not there (not the native app). */
export function createPhoneNativeFactory(): TtsEngineFactory | null {
  const plugin = getTtsFilePlugin();
  if (!plugin) return null;
  const toUrl = (path: string): string => capacitor()?.convertFileSrc?.(path) ?? path;
  return createNativeTtsFactory(plugin, (url) => readFileUrl(url), { toUrl });
}
