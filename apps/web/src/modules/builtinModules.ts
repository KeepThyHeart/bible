/**
 * The built-in feature modules of the web app, added to the host at boot.
 * Manifests are data; bindings only hold lazy loaders and (at most) a cheap
 * boot probe. Add a module here (one line) when it is created.
 */
import type { FeatureModuleBinding, FeatureModuleManifest } from '@bible/core/browser';
import { hostPanesModules } from './host/panes';
import { hostUiManifest } from './host/ui';
import { addWebModule, reconcileModules } from './moduleHost';
import type { WebFeatureModule } from './moduleHost';
import { presentModule } from './present/binding';
import { genealogyModule } from './genealogy/binding';
import { timelineModule } from './timeline/binding';
import { quizModule } from './quiz/binding';
import { exploreModule } from './explore/binding';
import { xrefGraphModule } from './xref-graph/binding';
import { wordStudyModule } from './word-study/binding';
import { similarModule } from './similar/binding';
import { measuresModule } from './measures/binding';
import { keywordMarksModule } from './keyword-marks/binding';
import { audioModule } from './audio/binding';
import { downloadsModule } from './downloads/binding';
import { notificationsModule } from './notifications/binding';
import { gamesModule } from './games/binding';
import { annotationsModule } from './annotations/binding';
import { memoryWebModule } from './memory/binding';
import { accountsModule } from './accounts/binding';
import { usageStatsModule } from './usage-stats/binding';

const plain = ([manifest, binding]: readonly [FeatureModuleManifest, FeatureModuleBinding?]): WebFeatureModule => ({ manifest, binding });

export const BUILTIN_MODULES: readonly WebFeatureModule[] = [
  ...hostPanesModules.map(plain),
  { manifest: hostUiManifest },
  presentModule,
  genealogyModule,
  timelineModule,
  quizModule,
  exploreModule,
  xrefGraphModule,
  wordStudyModule,
  similarModule,
  measuresModule,
  keywordMarksModule,
  audioModule,
  downloadsModule,
  notificationsModule,
  gamesModule,
  annotationsModule,
  usageStatsModule,
  memoryWebModule, // flag `localUserDb` (off by default): web Memory needs the local user database
  accountsModule,
];

/** Let modules take handoff secrets out of the URL before anything else runs (see `WebFeatureModule.takeUrl`). */
export function takeModuleUrlHandoffs(): void {
  for (const entry of activeBuiltinModules()) {
    try {
      entry.takeUrl?.();
    } catch (err) {
      console.warn(`[modules] ${entry.manifest.id}: takeUrl failed`, err);
    }
  }
}

/**
 * Modules left out of the Android build (task 0279): Present (with hymns) and games need the server, and the phone
 * app sends no usage statistics.
 */
const PHONE_HIDDEN = new Set(['present', 'games', usageStatsModule.manifest.id]);

/** The built-in modules this build offers. */
export function activeBuiltinModules(): readonly WebFeatureModule[] {
  if (import.meta.env.MODE !== 'android') return BUILTIN_MODULES;
  return BUILTIN_MODULES.filter((entry) => !PHONE_HIDDEN.has(entry.manifest.id));
}

let registered = false;

/** Add every built-in module and register the enabled ones' contributions. Loads no module code. */
export function registerBuiltinModules(): void {
  if (registered) return;
  registered = true;
  for (const entry of activeBuiltinModules()) addWebModule(entry);
  reconcileModules();
}
