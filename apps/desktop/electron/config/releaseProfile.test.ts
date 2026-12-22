import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { parseEnabledModules, releaseModuleOverrides, RELEASE_ENABLED_MODULES, RELEASE_EXTENSIONS_ENABLED } from './releaseProfile';
import { MAIN_MODULES } from '../modules/mainModules';

const profiles = JSON.parse(readFileSync(resolve(__dirname, '../../release-profiles.json'), 'utf8'));

describe('releaseProfile', () => {
  it('parses the define: a list, "*" or nothing', () => {
    expect(parseEnabledModules(' host, ,reading-plans,')).toEqual(['host', 'reading-plans']);
    expect(parseEnabledModules('*')).toBeNull();
    expect(parseEnabledModules(undefined)).toBeNull();
    expect(parseEnabledModules('')).toEqual([]); // an empty allowlist allows nothing
  });

  it('turns every module that is not allowed off, and never forces one on', () => {
    expect(releaseModuleOverrides(['host', 'quiz', 'brand-new'], ['host'])).toEqual({ quiz: false, 'brand-new': false });
    expect(releaseModuleOverrides(['host', 'quiz'], null)).toEqual({});
  });

  it('is a full build (every module allowed) when no profile is baked in', () => {
    expect(RELEASE_ENABLED_MODULES).toBeNull();
    expect(RELEASE_EXTENSIONS_ENABLED).toBe(true);
  });

  it('release-profiles.json: full allows everything, base only the core reader and reading plans', () => {
    expect(profiles.full).toEqual({ enabledModules: '*', extensions: true });
    expect(profiles.base).toEqual({ enabledModules: ['host', 'host-ui', 'downloads', 'reading-plans'], extensions: false });
  });

  it('base leaves reading plans as the only main-process module', () => {
    const ids = MAIN_MODULES.map((m) => m.manifest.id);
    const off = releaseModuleOverrides(ids, profiles.base.enabledModules);
    expect(ids.filter((id) => off[id] !== false)).toEqual(['reading-plans']);
  });
});
