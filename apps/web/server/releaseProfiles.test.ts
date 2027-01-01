import { describe, it, expect } from 'vitest';
import { releaseAllows, resolveWebReleaseProfile, WEB_RELEASE_PROFILES } from './releaseProfiles';

describe('web release profiles', () => {
  it('production defaults to base, everything else to full', () => {
    expect(resolveWebReleaseProfile({ NODE_ENV: 'production' }).name).toBe('base');
    expect(resolveWebReleaseProfile({ NODE_ENV: 'development' }).name).toBe('full');
    expect(resolveWebReleaseProfile({}).enabledModules).toBe('*');
  });

  it('BIBLE_RELEASE_PROFILE wins; an unknown name falls back to base', () => {
    expect(resolveWebReleaseProfile({ NODE_ENV: 'production', BIBLE_RELEASE_PROFILE: 'full' }).name).toBe('full');
    expect(resolveWebReleaseProfile({ BIBLE_RELEASE_PROFILE: 'nope' }).name).toBe('base');
  });

  it('base keeps every module the web shipped in 1.0.1 and leaves the unreleased ones out', () => {
    const base = WEB_RELEASE_PROFILES.base!.enabledModules;
    for (const id of [
      'host-panes', 'host-ui', 'downloads', 'notifications', 'similar', 'present', 'games', 'word-study',
      'xref-graph', 'measures', 'keyword-marks', 'genealogy', 'timeline', 'quiz', 'audio', 'usage-stats', 'reading-plans',
    ]) expect(releaseAllows(base, id)).toBe(true);
    for (const id of ['annotations', 'memory', 'accounts', 'some-future-module']) expect(releaseAllows(base, id)).toBe(false);
  });
});
