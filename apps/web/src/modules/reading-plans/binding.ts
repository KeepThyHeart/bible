/**
 * The Reading Plans web binding: entry-chunk code, so only lazy loaders and the boot probe. The module itself
 * (what Home and the reader show about a plan) loads only for a reader who follows one here.
 */
import type { WebFeatureModule } from '../moduleHost';
import { READING_PLANS_APP_ID, readingPlansManifest } from './manifest';
import { PLANS_STORAGE_KEY } from './storageKey';

function followsPlan(): boolean {
  try { return localStorage.getItem(PLANS_STORAGE_KEY) !== null; } catch { return false; }
}

export const readingPlansModule: WebFeatureModule = {
  manifest: readingPlansManifest,
  binding: { id: 'reading-plans', load: () => import('./module') },
  apps: [{ id: READING_PLANS_APP_ID, load: () => import('./PlansApp').then((m) => ({ View: m.PlansApp })) }],
  probe: () => ({ activate: followsPlan() }),
};
