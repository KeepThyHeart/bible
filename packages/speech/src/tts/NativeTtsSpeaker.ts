import type { ISpeaker } from '@bible/core/speech';
import { playEarcon, type EarconKind } from './earcons';
import { splitSentences } from './sentences';

/** The slice of `@capacitor-community/text-to-speech` used here (injected, so this package needs no Capacitor dependency). */
export interface NativeTtsPlugin {
  speak(o: { text: string; lang: string; rate?: number; voice?: number; queueStrategy?: number }): Promise<void>;
  stop(): Promise<void>;
  isLanguageSupported(o: { lang: string }): Promise<{ supported: boolean }>;
  getSupportedVoices(): Promise<{ voices: Array<{ voiceURI: string; name: string; lang: string; localService?: boolean }> }>;
}

export interface NativeTtsDeps {
  audioContext?: () => AudioContext;
}

/**
 * ISpeaker over the Android TextToSpeech engine (Web Speech is empty in Android WebView). One native `speak` per
 * sentence, so Stop between sentences is instant and a long passage never exceeds the engine's input limit (~4000 chars).
 */
export class NativeTtsSpeaker implements ISpeaker {
  private ctx?: AudioContext;

  constructor(private readonly plugin: NativeTtsPlugin, private readonly deps: NativeTtsDeps = {}) {}

  async available(lang = 'en'): Promise<boolean> {
    try {
      return (await this.plugin.isLanguageSupported({ lang })).supported;
    } catch {
      return false;
    }
  }

  private async voiceIndex(voiceId?: string): Promise<number | undefined> {
    if (!voiceId) return undefined;
    try {
      const { voices } = await this.plugin.getSupportedVoices();
      const i = voices.findIndex((v) => v.voiceURI === voiceId || v.name === voiceId);
      return i >= 0 ? i : undefined;
    } catch {
      return undefined;
    }
  }

  async speak(text: string, o: { language: string; voiceId?: string; rate?: number }, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    if (!(await this.available(o.language))) throw new Error(`no voice for ${o.language}`);
    const voice = await this.voiceIndex(o.voiceId);
    const onAbort = () => void this.plugin.stop().catch(() => undefined);
    signal.addEventListener('abort', onAbort);
    try {
      for (const chunk of splitSentences(text)) {
        if (signal.aborted) return;
        try {
          await this.plugin.speak({ text: chunk, lang: o.language, rate: o.rate ?? 1, voice, queueStrategy: 1 });
        } catch (e) {
          if (signal.aborted) return; // stop() rejects the pending speak
          throw e;
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async earcon(kind: EarconKind): Promise<void> {
    const make = this.deps.audioContext ?? (() => new AudioContext());
    this.ctx ??= make();
    await playEarcon(this.ctx, kind);
  }
}
