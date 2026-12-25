import { describe, expect, it } from 'vitest';
import { parseAudioSiteConfig } from '@bible/core/browser';
import { PHONE_CLIENT_CONFIG } from './phoneConfig';

describe('phone audio config', () => {
  it('turns audio on with the native engine only and no recordings without a server', () => {
    expect((PHONE_CLIENT_CONFIG.features as Record<string, unknown>).audio).toBe(true);
    const cfg = parseAudioSiteConfig(PHONE_CLIENT_CONFIG.audio);
    expect(cfg.engines.map((e) => e.id)).toEqual(['native']);
    expect(cfg.recorded).toBe(!!import.meta.env.VITE_SERVER_URL);
  });
});
