import { describe, expect, it } from 'vitest';
import { NativeTtsSpeaker, type NativeTtsPlugin } from './NativeTtsSpeaker';

function fake(opts: { supported?: boolean; speakGate?: () => Promise<void> } = {}) {
  const spoken: Array<{ text: string; lang: string; rate?: number; voice?: number }> = [];
  let stops = 0;
  let rejectPending: ((e: Error) => void) | null = null;
  const plugin: NativeTtsPlugin = {
    async speak(o) {
      spoken.push(o);
      if (opts.speakGate) await new Promise<void>((res, rej) => { rejectPending = rej; opts.speakGate!().then(res); });
    },
    async stop() { stops++; rejectPending?.(new Error('stopped')); },
    async isLanguageSupported() { return { supported: opts.supported ?? true }; },
    async getSupportedVoices() { return { voices: [{ voiceURI: 'a', name: 'Anna', lang: 'hi-IN' }, { voiceURI: 'b', name: 'Bob', lang: 'ar' }] }; },
  };
  return { plugin, spoken, stops: () => stops };
}

describe('NativeTtsSpeaker', () => {
  it('speaks sentence by sentence with the chosen voice and rate', async () => {
    const f = fake();
    await new NativeTtsSpeaker(f.plugin).speak('For God so loved the world. That he gave his only Son.', { language: 'en', voiceId: 'Bob', rate: 0.9 }, new AbortController().signal);
    expect(f.spoken.length).toBeGreaterThanOrEqual(1);
    expect(f.spoken[0]).toMatchObject({ lang: 'en', rate: 0.9, voice: 1 });
    expect(f.spoken.map((s) => s.text).join(' ')).toContain('only Son');
  });

  it('reports a missing language and refuses to speak', async () => {
    const s = new NativeTtsSpeaker(fake({ supported: false }).plugin);
    expect(await s.available('hi')).toBe(false);
    await expect(s.speak('x', { language: 'hi' }, new AbortController().signal)).rejects.toThrow('no voice for hi');
  });

  it('abort stops the engine and ends quietly', async () => {
    let release!: () => void;
    const f = fake({ speakGate: () => new Promise<void>((r) => { release = r; }) });
    const ac = new AbortController();
    const p = new NativeTtsSpeaker(f.plugin).speak('One. Two. Three.', { language: 'en' }, ac.signal);
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    await p;
    expect(f.stops()).toBe(1);
    expect(f.spoken.length).toBe(1);
    release?.();
  });
});
