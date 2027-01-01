/**
 * Web release profiles: an allowlist of feature-module ids, the web counterpart of
 * desktop's `apps/desktop/release-profiles.json`.
 *
 * Any module NOT named in the active profile, including one added later, is off: the
 * server does not load it, and `/api/config` hands the list to the browser
 * (`modules.enabledOnly`), which switches off every client module not on it. A listed
 * module still needs its own feature flag, if it has one, and a site config can still
 * switch it off (`featureModules`); neither can switch on a module the profile leaves out.
 *
 * Selected with `BIBLE_RELEASE_PROFILE` (`base` | `full`). Unset: `base` when
 * NODE_ENV is production (every real deployment; see deploy/systemd/kth-web.service),
 * `full` otherwise (development and the end-to-end suites). An unknown name falls back
 * to `base`: when in doubt, ship less.
 *
 * To ship a module on the web, add its id to `base`.
 */
import { logger } from './utils/logger.js';

export type EnabledModules = '*' | readonly string[];

export const WEB_RELEASE_PROFILES: Readonly<Record<string, { readonly enabledModules: EnabledModules }>> = {
  full: { enabledModules: '*' },
  base: {
    // What the web shipped in 1.0.1 (flagged ones stay behind their flags), and Reading plans. Left out on
    // purpose until they ship: `annotations`, `memory` and `accounts` (the web stays
    // read-only until accounts).
    enabledModules: [
      'host-panes', 'host-ui', 'downloads', 'notifications', 'similar',
      'present', 'games', 'word-study', 'xref-graph', 'measures', 'keyword-marks',
      'genealogy', 'timeline', 'quiz', 'audio', 'usage-stats', 'reading-plans',
    ],
  },
};

export interface ResolvedWebReleaseProfile {
  readonly name: string;
  readonly enabledModules: EnabledModules;
}

export function resolveWebReleaseProfile(env: NodeJS.ProcessEnv = process.env): ResolvedWebReleaseProfile {
  const requested = env.BIBLE_RELEASE_PROFILE?.trim();
  const name = requested || (env.NODE_ENV === 'production' ? 'base' : 'full');
  const profile = WEB_RELEASE_PROFILES[name];
  if (!profile) {
    logger.error(`BIBLE_RELEASE_PROFILE="${name}" is not a web release profile (known: ${Object.keys(WEB_RELEASE_PROFILES).join(', ')}); using "base".`);
    return { name: 'base', enabledModules: WEB_RELEASE_PROFILES.base!.enabledModules };
  }
  return { name, enabledModules: profile.enabledModules };
}

/** Whether the profile lets a module be on at all. */
export function releaseAllows(enabledModules: EnabledModules, id: string): boolean {
  return enabledModules === '*' || enabledModules.includes(id);
}
