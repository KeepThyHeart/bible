import { resolve } from 'path';
import { existsSync, readFileSync } from 'fs';
import { createRequire } from 'module';
import type { SiteSettings } from '@bible/core';

// ─── Types and helpers (moved to @bible/core: Services/Api/modules/siteSettingsModel) ───

export type {
  ModuleEntry,
  ModuleSection,
  ModuleTypeConfig,
  SiteSettings,
} from '@bible/core';

// `@bible/core` is CJS: values come through `require`, like server/core.ts does.
const core = createRequire(import.meta.url)('@bible/core') as typeof import('@bible/core');
export const { getSettingsKey, isModuleActive, getModuleEntry, buildSortOrders, buildDescriptions } = core;

// ─── Loader ──────────────────────────────────────────────────────────────

/**
 * Load settings.json from the data directory.
 * Returns null if the file doesn't exist (fail-safe: no modules visible).
 *
 * @deprecated Prefer using SiteConfig which loads the unified site-config.json
 * and falls back to this loader for legacy compatibility. This function is
 * called internally by SiteConfig and should not be used directly.
 */
export function loadSiteSettings(dataDir: string): SiteSettings | null {
  const settingsPath = resolve(dataDir, 'settings.json');
  if (!existsSync(settingsPath)) {
    console.warn('[Server] No settings.json found — no modules will be visible (fail-safe).');
    return null;
  }
  try {
    const raw = readFileSync(settingsPath, 'utf-8');
    return JSON.parse(raw) as SiteSettings;
  } catch (err: any) {
    console.error(`[Server] Failed to load settings.json: ${err.message}`);
    return null;
  }
}
