/**
 * The Explore web binding: entry-chunk code, so only a lazy loader. The app (and with it every page,
 * the styles and the data layer) loads when Explore first opens. Never import it statically.
 */
import type { WebFeatureModule } from '../moduleHost';
import { exploreManifest } from './manifest';

export const exploreModule: WebFeatureModule = {
  manifest: exploreManifest,
  apps: [{ id: 'explore', load: () => import('./ExploreApp').then((m) => ({ View: m.ExploreApp })) }],
};
