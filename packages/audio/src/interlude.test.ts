import { describe, it, expect, vi } from 'vitest';
import { PARAGRAPH_PAUSE_S, SECTION_PAUSE_S, SilenceFactory } from './interlude';

const api = () => ({ createObjectURL: vi.fn((_b: Blob) => `blob:${Math.random()}`), revokeObjectURL: vi.fn() });

describe('SilenceFactory', () => {
  it('a section pause is a little longer than a paragraph pause', () => {
    expect(SECTION_PAUSE_S).toBeGreaterThan(PARAGRAPH_PAUSE_S);
  });

  it('makes a WAV of the requested length and reuses one blob per length', async () => {
    const u = api();
    const f = new SilenceFactory(u);
    const a = f.silence(3);
    const b = f.silence(3);
    expect(a.duration).toBeCloseTo(3, 5);
    expect(a.url).toBe(b.url);
    expect(a.id).not.toBe(b.id);
    expect(u.createObjectURL).toHaveBeenCalledTimes(1);
    const blob = u.createObjectURL.mock.calls[0][0];
    const buf = new Uint8Array(await blob.arrayBuffer());
    expect(String.fromCharCode(...buf.slice(0, 4))).toBe('RIFF');
    expect(buf.slice(44).every(x => x === 0)).toBe(true);
  });

  it('scales for a player-side rate so the pause lasts the same in real time', () => {
    const f = new SilenceFactory(api());
    expect(f.silence(3, 1.5).duration).toBeCloseTo(4.5, 5);
  });

  it('dispose revokes every URL', () => {
    const u = api();
    const f = new SilenceFactory(u);
    f.silence(1); f.silence(2);
    f.dispose();
    expect(u.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
});
