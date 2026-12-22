/**
 * Build-time release profile: which optional features this build ships.
 *
 * `electron.vite.config.ts` resolves `BIBLE_RELEASE_PROFILE` against
 * `release-profiles.json` and bakes the result in as two defines. With no
 * profile the defines are '*' / 'on' and every module is allowed, so dev builds
 * and tests behave exactly as before.
 *
 * Dependency-free (no `electron` import) so the main process, the preload and
 * the renderer can all use it, like `appConfig.ts`.
 */

declare const __BIBLE_ENABLED_MODULES__: string | undefined;
declare const __BIBLE_EXTENSIONS__: string | undefined;

/** Parse the define: `null` = every module ('*' or no define), else the allowed module ids. */
export function parseEnabledModules(text: string | undefined): string[] | null {
  if (text === undefined || text.trim() === '*') return null;
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Module ids the build ships, or `null` for all of them (a full build). */
export const RELEASE_ENABLED_MODULES: readonly string[] | null = parseEnabledModules(
  typeof __BIBLE_ENABLED_MODULES__ === 'string' ? __BIBLE_ENABLED_MODULES__ : undefined,
);

/** False when the build ships without the extension host, marketplace and Extensions preferences. */
export const RELEASE_EXTENSIONS_ENABLED: boolean =
  typeof __BIBLE_EXTENSIONS__ === 'string' ? __BIBLE_EXTENSIONS__ !== 'off' : true;

/**
 * Feature-module overrides (`{ id: false }`) for the module hosts: every id in `moduleIds` that the
 * allowlist does not name. Applies in every build, packaged or not. Allowed modules get no override
 * (never `true`), so their own feature flag still decides.
 */
export function releaseModuleOverrides(
  moduleIds: Iterable<string>,
  enabled: readonly string[] | null = RELEASE_ENABLED_MODULES,
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!enabled) return out;
  for (const id of moduleIds) if (!enabled.includes(id)) out[id] = false;
  return out;
}
