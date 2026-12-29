/**
 * The Reading plans web binding: entry-chunk code, so only lazy loaders. The app (and with it `@bible/ui`, the plan
 * service and the audio glue) loads through dynamic `import()` when the app opens.
 */
import type { WebFeatureModule } from '../moduleHost';
import { readingPlansManifest } from './manifest';

export const readingPlansModule: WebFeatureModule = {
  manifest: readingPlansManifest,
  binding: {
    id: 'reading-plans',
    load: () => import('./module'),
  },
  apps: [
    {
      id: 'reading-plans',
      load: () => import('./ReadingPlansApp').then((m) => ({ View: m.ReadingPlansApp })),
    },
  ],
};
