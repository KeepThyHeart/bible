/**
 * Android's own TextToSpeech as an audio-player engine. The Capacitor plugin (`TtsFilePlugin`) writes
 * one WAV per call; this reads it back as PCM. Nothing here imports Capacitor: the app injects the
 * plugin and a file reader.
 */

import type {
  AudioVoice, ITtsEngine, LoadProgress, SynthesisRequest, SynthesisResult, TtsEngineCapabilities, TtsEngineConfig, TtsEngineFactory,
} from '@bible/core/browser';
import { abortedError, toTtsError } from '../ttsErrors';
import { decodeWav16 } from './decodeWav16';

export interface NativeVoice {
  id: string;
  name: string;
  lang: string;
  quality?: number | string;
  network?: boolean;
}

export interface TtsFilePlugin {
  voices(): Promise<{ voices: NativeVoice[] }>;
  /** `id` names the job so `cancel` can drop it from the native queue. Rejects with code `no-offline-voice` when the voice is gone. */
  synthesize(o: { text: string; voiceId: string; lang: string; rate: number; id?: string }): Promise<{ path: string; sampleRate: number }>;
  /** Drops a queued synthesis or stops the running one. Optional: an older plugin lacks it. */
  cancel?(o: { id: string }): Promise<void>;
  release(o: { path: string }): Promise<void>;
}

export interface NativeTtsOptions {
  /** Maps a plugin file path to what `readFile` takes (e.g. `Capacitor.convertFileSrc`). Default: as is. */
  toUrl?: (path: string) => string;
}

const BASE_CAPABILITIES: TtsEngineCapabilities = {
  rate: { min: 0.5, max: 2, step: 0.1 },
  nativeRate: true,
  languages: [],
  backends: [],
  approxRuntimeBytes: 0,
};

function qualityOf(q: NativeVoice['quality']): AudioVoice['quality'] {
  if (typeof q === 'string') return q === 'low' || q === 'medium' || q === 'high' ? q : undefined;
  if (typeof q !== 'number') return undefined;
  // Android Voice.QUALITY_*: 100 very low, 200 low, 300 normal, 400 high, 500 very high.
  return q >= 400 ? 'high' : q >= 300 ? 'medium' : 'low';
}

let jobSeq = 0;

export class NativeTtsEngine implements ITtsEngine {
  readonly id = 'native';
  readonly label = 'Device voice';
  capabilities: TtsEngineCapabilities = { ...BASE_CAPABILITIES };
  private voices: Promise<NativeVoice[]> | null = null;

  constructor(
    private readonly plugin: TtsFilePlugin,
    private readonly readFile: (path: string) => Promise<ArrayBuffer>,
    private readonly opts: NativeTtsOptions = {},
  ) {}

  private load(): Promise<NativeVoice[]> {
    if (!this.voices) {
      this.voices = this.plugin.voices().then(
        (r) => {
          const list = (r?.voices ?? []).filter((v) => !v.network);
          const langs = [...new Set(list.map((v) => v.lang.split(/[-_]/)[0].toLowerCase()).filter(Boolean))];
          this.capabilities = { ...BASE_CAPABILITIES, languages: langs };
          return list;
        },
        (e) => {
          this.voices = null; // allow a retry
          throw e;
        },
      );
    }
    return this.voices;
  }

  async isSupported(): Promise<boolean> {
    try {
      return (await this.load()).length > 0;
    } catch {
      return false;
    }
  }

  async listVoices(): Promise<AudioVoice[]> {
    const list = await this.load();
    return list.map((v) => ({ id: v.id, label: v.name, language: v.lang.replace('_', '-'), quality: qualityOf(v.quality) }));
  }

  async isVoiceReady(): Promise<boolean> {
    return true;
  }

  async pendingBytes(): Promise<number> {
    return 0;
  }

  async prepare(_voiceId: string, _onProgress: (p: LoadProgress) => void, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw abortedError();
  }

  async synthesize(req: SynthesisRequest, signal: AbortSignal): Promise<SynthesisResult> {
    if (signal.aborted) throw abortedError();
    const list = await this.load();
    const voice = list.find((v) => v.id === req.voiceId);
    if (!voice) throw { code: 'engine', message: 'This voice is not available on the device.', retryable: false };
    let path: string | null = null;
    const id = `j${++jobSeq}-${Math.random().toString(36).slice(2, 10)}`;
    // An aborted request (skip, seek) must not keep its slot in the serial native queue.
    const onAbort = (): void => void this.plugin.cancel?.({ id })?.catch?.(() => {});
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const out = await this.plugin.synthesize({ text: req.text, voiceId: voice.id, lang: voice.lang, rate: req.rate, id });
      path = out.path;
      if (signal.aborted) throw abortedError();
      const buf = await this.readFile(this.opts.toUrl ? this.opts.toUrl(path) : path);
      if (signal.aborted) throw abortedError();
      const { pcm, sampleRate } = decodeWav16(buf);
      return { pcm, sampleRate: sampleRate || out.sampleRate };
    } catch (e) {
      if (signal.aborted) throw abortedError();
      if ((e as { code?: unknown } | null)?.code === 'no-offline-voice') {
        throw { code: 'engine', message: 'No offline voice is installed for this language.', retryable: false };
      }
      throw toTtsError(e);
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (path) await this.plugin.release({ path }).catch(() => {});
    }
  }

  async evictVoice(): Promise<void> {}

  dispose(): void {
    this.voices = null;
  }
}

/** Registry entry (id `native`); the app supplies the plugin and file reader. */
export function createNativeTtsFactory(
  plugin: TtsFilePlugin,
  readFile: (path: string) => Promise<ArrayBuffer>,
  opts?: NativeTtsOptions,
): TtsEngineFactory {
  return {
    id: 'native',
    label: 'Device voice',
    capabilities: BASE_CAPABILITIES,
    async load(_config: TtsEngineConfig) {
      return new NativeTtsEngine(plugin, readFile, opts);
    },
  };
}
