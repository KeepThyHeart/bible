/**
 * Main-process feature-module registry (task 0113). Production list: one entry per
 * migrated feature (Phase 2); each entry is the module's data-only
 * manifest plus a lazy `load()` of its main-process code. The code is imported
 * only when the module is enabled AND its activation event fires; the main
 * registry opts every entry into `onStartupFinished` (IPC handlers must exist
 * before the renderer asks), so a manifest listing it in `activationEvents`
 * activates at registration.
 */

import {
  createFeatureModuleHost,
  createFeatureFlags,
  parseFeatureModuleOverrides,
  parseFlagOverrides,
  disposeAll,
  type Disposable,
  type FeatureModuleHost,
  type FeatureModuleManifest,
} from '@bible/core/browser';
import type { FeatureMainModule, MainModuleDeps } from './FeatureMainModule';
import { releaseModuleOverrides } from '../config/releaseProfile';
import { createModuleIpc, type IpcMainLike } from './moduleIpc';
import { timelineMainManifest } from './timeline/manifest';
import { quizMainManifest } from './quiz/manifest';
import { readingPlansMainManifest } from './reading-plans/manifest';
import { xrefGraphMainManifest } from './xref-graph/manifest';
import { similarMainManifest } from './similar/manifest';
import { wordStudyMainManifest } from './word-study/manifest';
import { keywordMarksMainManifest } from './keyword-marks/manifest';
import { notificationsMainManifest } from './notifications/manifest';
import { memoryManifest } from '@bible/memory/manifest';
import { speechMainManifest } from './speech/manifest';
import { presentMainManifest } from './present/manifest';
import { accountsMainManifest } from './accounts/manifest';
import { audioMainManifest } from './audio/manifest';

export interface MainModuleEntry {
  readonly manifest: FeatureModuleManifest;
  readonly load: () => Promise<{ default: FeatureMainModule }>;
}

/** Production table: one line per migrated module. */
export const MAIN_MODULES: readonly MainModuleEntry[] = [
  { manifest: timelineMainManifest, load: () => import('./timeline/module') },
  { manifest: quizMainManifest, load: () => import('./quiz') },
  { manifest: readingPlansMainManifest, load: () => import('./reading-plans') },
  { manifest: xrefGraphMainManifest, load: () => import('./xref-graph') },
  { manifest: similarMainManifest, load: () => import('./similar') },
  { manifest: wordStudyMainManifest, load: () => import('./word-study') },
  { manifest: keywordMarksMainManifest, load: () => import('./keyword-marks') },
  { manifest: notificationsMainManifest, load: () => import('./notifications') },
  // Scripture memory (0114): registers its handlers at startup; the core loads on the first call.
  { manifest: memoryManifest, load: () => import('./memory') },
  // Speech engine bridge (0151): behind the `recite` flag; the engine itself runs in the renderer.
  { manifest: speechMainManifest, load: () => import('./speech') },
  // Presenter (0198): handlers only; the screen server starts when the controller presses Start.
  { manifest: presentMainManifest, load: () => import('./present') },
  // Accounts + end-to-end encrypted sync (0150): flag `accounts`, off by default.
  { manifest: accountsMainManifest, load: () => import('./accounts') },
  // Audio Bible (0223): flag `audio`, off by default. Serves kth-audio:// and describes the Piper assets.
  { manifest: audioMainManifest, load: () => import('./audio') },
];

export interface RegisterMainModulesOptions {
  /** Table to use; default `MAIN_MODULES`. */
  readonly modules?: readonly MainModuleEntry[];
  /** True in packaged builds: `KTH_MODULES` is ignored. */
  readonly packaged: boolean;
  /** Raw `KTH_MODULES` value; default `process.env.KTH_MODULES`. */
  readonly overrideText?: string;
  /**
   * Raw flag override (`'audio,-pwa'` or JSON); default `process.env.KTH_FLAGS`.
   * The main-process twin of the renderer's dev `localStorage['kth.flags']`, so a
   * flagged module can be switched on in both processes in a dev build. Ignored when packaged.
   */
  readonly flagOverrideText?: string;
  /** Flags baked in at build time (`VITE_KTH_FLAGS`, see electron.vite.config.ts); default the build's value. Applies to packaged builds too. */
  readonly buildFlagText?: string;
  /** Per-module activation timeout in ms (default 10 s): a hung module is reported and skipped, never blocks startup. */
  readonly activationTimeoutMs?: number;
}

export const DEFAULT_MAIN_MODULE_TIMEOUT_MS = 10_000;

/** Resolve `promise`, or reject after `ms` with a timeout error naming `what`. */
function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

interface Running {
  host: FeatureModuleHost;
  disposables: Disposable[];
  closers: Array<() => void | Promise<void>>;
}

let running: Running | null = null;

declare const __BIBLE_BUILD_FLAGS__: string | undefined;
/** The build's baked-in flags ('' in release builds and in tests, where the define is absent). */
const BUILD_FLAG_TEXT = typeof __BIBLE_BUILD_FLAGS__ === 'string' ? __BIBLE_BUILD_FLAGS__ : '';

function safeFlags(text: string): Record<string, boolean> {
  try {
    return parseFlagOverrides(text);
  } catch {
    return {};
  }
}

/** Add every table entry to a host and fire `onStartupFinished`. Resolves when enabled modules are active. */
export async function registerMainModules(
  ipcMain: IpcMainLike,
  deps: MainModuleDeps,
  options: RegisterMainModulesOptions,
): Promise<void> {
  if (running) throw new Error('registerMainModules called twice');
  const table = options.modules ?? MAIN_MODULES;
  const flags = createFeatureFlags({
    site: safeFlags(options.buildFlagText ?? BUILD_FLAG_TEXT),
    overrides: options.packaged ? {} : parseFlagOverrides(options.flagOverrideText ?? process.env.KTH_FLAGS),
  });
  const timeoutMs = options.activationTimeoutMs ?? DEFAULT_MAIN_MODULE_TIMEOUT_MS;
  // Release-profile removals apply to every build; KTH_MODULES layers on top in unpackaged builds only.
  const overrides = {
    ...releaseModuleOverrides(table.map((entry) => entry.manifest.id)),
    ...(options.packaged ? {} : parseFeatureModuleOverrides(options.overrideText ?? process.env.KTH_MODULES)),
  };
  const state: Running = { host: undefined as unknown as FeatureModuleHost, disposables: [], closers: [] };
  state.host = createFeatureModuleHost({
    platform: 'desktop',
    points: [],
    isFlagEnabled: (flag) => flags.isEnabled(flag),
    overrides: () => overrides,
    onWarning: (m, e) => deps.log.warn(`[modules] ${m}`, e ?? ''),
  });
  running = state;
  for (const entry of table) {
    state.host.add(
      { ...entry.manifest, activationEvents: [...new Set([...(entry.manifest.activationEvents ?? []), 'onStartupFinished' as const])] },
      {
      id: entry.manifest.id,
      load: async () => {
        const mod = (await withTimeout(entry.load(), timeoutMs, `main module "${entry.manifest.id}" load`)).default;
        return {
          activate: () => {
            const ipc = createModuleIpc(mod.id, ipcMain, deps);
            let returned: void | Disposable;
            try {
              returned = mod.registerIpc(ipc, deps);
            } catch (err) {
              ipc.dispose();
              throw err;
            }
            state.disposables.push({
              dispose() {
                ipc.dispose();
                if (returned) returned.dispose();
              },
            });
            if (mod.close) state.closers.push(() => mod.close!());
          },
        };
      },
      },
    );
  }
  state.host.reconcile();
  await state.host.fire('onStartupFinished');
}

/** Remove every module's channels and call `close()` on each (errors are collected, then the first rethrown). */
export async function closeMainModules(): Promise<void> {
  const state = running;
  if (!state) return;
  running = null;
  state.host.dispose();
  let first: unknown;
  let failed = false;
  try {
    disposeAll(state.disposables.reverse());
  } catch (err) {
    first = err;
    failed = true;
  }
  for (const close of state.closers.reverse()) {
    try {
      await close();
    } catch (err) {
      if (!failed) first = err;
      failed = true;
    }
  }
  if (failed) throw first;
}
