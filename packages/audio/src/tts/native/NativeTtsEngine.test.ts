import { describe, it, expect, vi } from 'vitest';
import { encodeWav } from '../../wav';
import { NativeTtsEngine, createNativeTtsFactory, type TtsFilePlugin } from './NativeTtsEngine';
import { decodeWav16 } from './decodeWav16';

const cfg = { id: 'native', enabled: true, assetBase: '', voices: [] };
const wav = (n = 100, rate = 22050) => encodeWav(Float32Array.from({ length: n }, (_, i) => Math.sin(i / 5) * 0.5), rate);

function fake(over: Partial<TtsFilePlugin> = {}) {
  const p = {
    voices: vi.fn(async () => ({ voices: [
      { id: 'a', name: 'Anna', lang: 'en_US', quality: 400 },
      { id: 'b', name: 'Net', lang: 'de-DE', network: true },
      { id: 'c', name: 'Ivan', lang: 'ru-RU', quality: 200 },
    ] })),
    synthesize: vi.fn(async () => ({ path: '/cache/tts/1.wav', sampleRate: 22050 })),
    release: vi.fn(async () => {}),
    ...over,
  };
  return p;
}

describe('decodeWav16', () => {
  it('round-trips encodeWav', () => {
    const { pcm, sampleRate } = decodeWav16(wav(50, 16000));
    expect(sampleRate).toBe(16000);
    expect(pcm.length).toBe(50);
    expect(pcm[10]).toBeCloseTo(Math.sin(2) * 0.5, 2);
  });
  it('rejects junk', () => {
    expect(() => decodeWav16(new ArrayBuffer(4))).toThrow();
  });
});

describe('NativeTtsEngine', () => {
  it('lists device voices, drops network ones, derives languages', async () => {
    const e = new NativeTtsEngine(fake(), async () => wav());
    expect(await e.isSupported()).toBe(true);
    const v = await e.listVoices();
    expect(v.map((x) => x.id)).toEqual(['a', 'c']);
    expect(v[0].language).toBe('en-US');
    expect(v[0].quality).toBe('high');
    expect(e.capabilities.languages).toEqual(['en', 'ru']);
    expect(await e.isVoiceReady()).toBe(true);
  });

  it('is unsupported with no voices or a failing plugin', async () => {
    expect(await new NativeTtsEngine(fake({ voices: async () => ({ voices: [] }) }), async () => wav()).isSupported()).toBe(false);
    expect(await new NativeTtsEngine(fake({ voices: async () => { throw new Error('x'); } }), async () => wav()).isSupported()).toBe(false);
  });

  it('synthesizes, converts the path, and releases the file', async () => {
    const p = fake();
    const read = vi.fn(async () => wav(80));
    const e = new NativeTtsEngine(p, read, { toUrl: (x) => `https://localhost/_file_${x}` });
    const r = await e.synthesize({ text: 'Hi', voiceId: 'a', rate: 1.2 }, new AbortController().signal);
    expect(r.pcm.length).toBe(80);
    expect(r.sampleRate).toBe(22050);
    expect(p.synthesize).toHaveBeenCalledWith({ text: 'Hi', voiceId: 'a', lang: 'en_US', rate: 1.2, id: expect.any(String) });
    expect(read).toHaveBeenCalledWith('https://localhost/_file_/cache/tts/1.wav');
    expect(p.release).toHaveBeenCalledWith({ path: '/cache/tts/1.wav' });
  });

  it('releases the file when reading fails', async () => {
    const p = fake();
    const e = new NativeTtsEngine(p, async () => { throw new Error('boom'); });
    await expect(e.synthesize({ text: 'x', voiceId: 'a', rate: 1 }, new AbortController().signal)).rejects.toMatchObject({ code: 'engine' });
    expect(p.release).toHaveBeenCalledTimes(1);
  });

  it('ignores a late result after abort and still releases', async () => {
    const ac = new AbortController();
    const p = fake({ synthesize: vi.fn(async () => { ac.abort(); return { path: '/p.wav', sampleRate: 1 }; }) });
    const read = vi.fn(async () => wav());
    const e = new NativeTtsEngine(p, read);
    await expect(e.synthesize({ text: 'x', voiceId: 'a', rate: 1 }, ac.signal)).rejects.toMatchObject({ code: 'aborted' });
    expect(read).not.toHaveBeenCalled();
    expect(p.release).toHaveBeenCalledWith({ path: '/p.wav' });
  });

  it('rejects an unknown or network voice without calling the plugin', async () => {
    const p = fake();
    const e = new NativeTtsEngine(p, async () => wav());
    await expect(e.synthesize({ text: 'x', voiceId: 'b', rate: 1 }, new AbortController().signal)).rejects.toMatchObject({ code: 'engine' });
    expect(p.synthesize).not.toHaveBeenCalled();
  });
});

describe('NativeTtsEngine cancel and offline-only', () => {
  it('cancels the native job when the request is aborted', async () => {
    const ac = new AbortController();
    let jobId = '';
    const cancel = vi.fn(async () => {});
    const p = fake({
      cancel,
      synthesize: vi.fn(async (o: { id?: string }) => {
        jobId = o.id ?? '';
        ac.abort();
        throw { code: 'cancelled', message: 'cancelled' };
      }),
    });
    const e = new NativeTtsEngine(p, vi.fn(async () => wav(8)));
    await expect(e.synthesize({ text: 'x', voiceId: 'a', rate: 1 }, ac.signal)).rejects.toMatchObject({ code: 'aborted' });
    expect(jobId).not.toBe('');
    expect(cancel).toHaveBeenCalledWith({ id: jobId });
  });

  it('reports a clear error when no offline voice matches (never a fallback)', async () => {
    const p = fake({ synthesize: vi.fn(async () => { throw { code: 'no-offline-voice', message: 'x' }; }) });
    const e = new NativeTtsEngine(p, vi.fn(async () => wav(8)));
    await expect(e.synthesize({ text: 'x', voiceId: 'a', rate: 1 }, new AbortController().signal)).rejects.toMatchObject({
      code: 'engine',
      message: expect.stringMatching(/offline voice/i),
    });
  });
});

describe('createNativeTtsFactory', () => {
  it('has id native and loads an engine', async () => {
    const f = createNativeTtsFactory(fake(), async () => wav());
    expect(f.id).toBe('native');
    expect(f.capabilities).toMatchObject({ nativeRate: true, backends: [], approxRuntimeBytes: 0, rate: { min: 0.5, max: 2 } });
    expect((await f.load(cfg)).id).toBe('native');
  });
});
