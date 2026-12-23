/**
 * Unified updates (task 0250): the app and the installed modules, checked
 * together, listed together and installed together.
 *
 * ## Checking
 *
 * `checkAll` is the one "Check for updates": it refreshes every enabled module
 * catalog (the main process then marks installed modules with a newer catalog
 * version) and asks the app's update host whether a newer release exists - in
 * parallel, each failing on its own without hiding the other's result. It
 * contacts nothing while "Allow web requests" is off. `refreshModuleUpdates`
 * re-reads the module updates the last refresh found, with no network at all,
 * so the header badge is right from launch.
 *
 * ## Installing
 *
 * `installSelected` never runs on its own: only the user's "Update all" /
 * "Install selected" calls it. Module updates go first, through the background
 * install manager (each new version is downloaded and verified before it
 * replaces the old one, and user data is kept); a module that fails is marked
 * failed and the rest carry on. The app update goes last, because applying it
 * restarts the app: it is downloaded and then waits for "Restart now".
 *
 * Whether the app row exists at all, and whether it can be installed here, is
 * decided by `resolveAppUpdateMode` alone (a store install has no app row).
 */

import { create } from 'zustand';
import { IpcResultError, unwrap } from '../services/ipcResult';
import { moduleAPI, type InstallJob, type ModuleUpdateCandidate } from './module/moduleAPI';
import { useModuleStore } from './module/useModuleStore';
import { useNetworkStore } from './useNetworkStore';
import { resolveAppUpdateMode, type AppUpdateMode } from '../services/updates/appUpdateMode';

/** Where one item is. `updated` and `failed` end a run; `ready-to-restart` is a downloaded app update. */
export type UpdateItemStatus =
  | 'available'
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'updated'
  | 'failed'
  | 'ready-to-restart';

/** Why an item failed, when the UI has a translated sentence for it; otherwise `error` carries the message. */
export type UpdateErrorKind = 'blocked' | 'unsupported' | 'cancelled' | 'unavailable' | 'network' | 'other';

export interface ModuleUpdateItem {
  kind: 'module';
  /** Stable list key. */
  key: string;
  installedModuleId: number;
  name: string;
  abbreviation: string;
  moduleType: string;
  fromVersion: string;
  toVersion: string;
  sizeBytes: number;
  selected: boolean;
  status: UpdateItemStatus;
  /** 0-100 while downloading with a known size. */
  percent?: number;
  error?: string;
  errorKind?: UpdateErrorKind;
  /** Part of the run in progress (or the last one), for the combined progress. */
  inRun?: boolean;
}

export interface AppUpdateItem {
  kind: 'app';
  key: 'app';
  fromVersion: string;
  toVersion: string;
  releaseNotes: string;
  releaseUrl: string;
  /** `in-app` installs with the rest; `download-page` only links to the release. */
  mode: Exclude<AppUpdateMode, 'store'>;
  selected: boolean;
  status: UpdateItemStatus;
  percent?: number;
  error?: string;
  errorKind?: UpdateErrorKind;
  inRun?: boolean;
}

export type UpdateItem = AppUpdateItem | ModuleUpdateItem;

export type UpdatesPhase = 'idle' | 'checking' | 'ready' | 'installing' | 'finished';

export interface UpdatesState {
  phase: UpdatesPhase;
  /** ISO time of the last completed `checkAll`, this session. */
  checkedAt: string | null;
  /** "Allow web requests" was off when a check was asked for. */
  offline: boolean;
  /** The app check failed (the module list may still be fine). */
  appCheckError: string | null;
  /** Refreshing the catalogs failed (the list shows what the cached catalogs say). */
  catalogError: string | null;
  /** The host the app check contacts, shown before any check (local info, no request). */
  appHost: string | null;
  /** The running app version (local info). */
  currentVersion: string | null;
  /** How this install is updated; `store` means no app row. */
  appMode: AppUpdateMode | null;
  app: AppUpdateItem | null;
  modules: ModuleUpdateItem[];

  /** Local facts for the view (app host and version, update mode) and the cached module updates. No network. */
  loadInfo: () => Promise<void>;
  /** Re-read module updates from the cached catalogs. No network. */
  refreshModuleUpdates: () => Promise<void>;
  /**
   * Refresh the catalogs and check the app, together. `startup` is the opt-in
   * launch check: it skips the extension blocklist, which is fetched only when
   * the user asks.
   */
  checkAll: (options?: { startup?: boolean }) => Promise<void>;
  setSelected: (key: string, selected: boolean) => void;
  setAllSelected: (selected: boolean) => void;
  /** Install the ticked items: modules first, then the app (downloaded, waiting for a restart). */
  installSelected: () => Promise<void>;
  /** Quit and apply a downloaded app update. */
  restartToUpdate: () => void;
}

/** How often a run polls the install jobs. */
export const UPDATE_POLL_MS = 400;
/** Give up on a run's polling after this many failed job lists in a row... */
export const UPDATE_POLL_MAX_FAILURES = 10;
/** ...or when it has been polling this long (the jobs are then settled from the catalogs). */
export const UPDATE_POLL_MAX_MS = 30 * 60 * 1000;

const ACTIVE_STAGES = new Set(['queued', 'downloading', 'verifying', 'installing']);

interface UpdatesBridge {
  getInfo: () => Promise<unknown>;
  check: (opts?: { skipBlocklist?: boolean }) => Promise<unknown>;
  canInstall: () => Promise<unknown>;
  download: () => Promise<unknown>;
  install: () => Promise<unknown>;
  onDownloadProgress: (cb: (progress: { percent: number }) => void) => () => void;
}

interface AppInfo { host: string; currentVersion: string; configured: boolean; offline: boolean }
type AppOutcome =
  | { status: 'up-to-date'; currentVersion: string; latestVersion: string }
  | { status: 'update-available'; currentVersion: string; latestVersion: string; releaseNotes: string; releaseUrl: string }
  | { status: 'offline' }
  | { status: 'not-configured' }
  | { status: 'error'; message: string };
type DownloadOutcome =
  | { status: 'downloaded'; version: string }
  | { status: 'blocked' }
  | { status: 'unsupported'; reason: string }
  | { status: 'error'; reason: 'unavailable' | 'network' | 'other'; message: string };

function updatesBridge(): UpdatesBridge | undefined {
  return (window as unknown as { electron?: { updates?: UpdatesBridge } }).electron?.updates;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function toModuleItem(candidate: ModuleUpdateCandidate, previous?: ModuleUpdateItem): ModuleUpdateItem {
  return {
    kind: 'module',
    key: `module:${candidate.moduleUuid || candidate.abbreviation}`,
    installedModuleId: candidate.installedModuleId,
    name: candidate.name,
    abbreviation: candidate.abbreviation,
    moduleType: candidate.moduleType,
    fromVersion: candidate.installedVersion,
    toVersion: candidate.availableVersion,
    sizeBytes: candidate.downloadSizeBytes,
    selected: previous?.selected ?? true,
    status: 'available',
  };
}

/**
 * Merge a fresh list of module updates into the current one. Ticks the user
 * changed are kept; items a finished run updated stay listed (as updated) so
 * the result is still there to read.
 */
function mergeModules(current: ModuleUpdateItem[], candidates: ModuleUpdateCandidate[]): ModuleUpdateItem[] {
  const byKey = new Map(current.map((item) => [item.key, item]));
  const next = candidates.map((c) => {
    const fresh = toModuleItem(c, byKey.get(`module:${c.moduleUuid || c.abbreviation}`));
    const previous = byKey.get(fresh.key);
    // A failed item stays failed (with its reason) until it is tried again.
    return previous?.status === 'failed' ? { ...fresh, status: previous.status, error: previous.error, errorKind: previous.errorKind, inRun: previous.inRun } : fresh;
  });
  const keys = new Set(next.map((item) => item.key));
  const kept = current.filter((item) => !keys.has(item.key) && item.status === 'updated');
  return [...next, ...kept];
}

function stageToStatus(stage: InstallJob['stage']): UpdateItemStatus {
  switch (stage) {
    case 'queued':
    case 'downloading':
    case 'verifying':
    case 'installing':
      return stage;
    case 'done':
      return 'updated';
    default:
      return 'failed';
  }
}

/** Items still waiting for the user: every listed update not yet applied. */
export function selectPendingCount(state: Pick<UpdatesState, 'app' | 'modules'>): number {
  const modules = state.modules.filter((m) => m.status !== 'updated').length;
  const app = state.app && state.app.status !== 'updated' ? 1 : 0;
  return modules + app;
}

/** Items "Update all" / "Install selected" would install now. */
export function selectInstallable(state: Pick<UpdatesState, 'app' | 'modules'>): UpdateItem[] {
  const installable: UpdateItem[] = state.modules.filter(
    (m) => m.selected && (m.status === 'available' || m.status === 'failed')
  );
  const { app } = state;
  if (app && app.mode === 'in-app' && app.selected && (app.status === 'available' || app.status === 'failed')) {
    installable.push(app);
  }
  return installable;
}

/** Combined progress of the current (or last) run, 0-100; null when nothing has run. */
export function selectRunProgress(state: Pick<UpdatesState, 'app' | 'modules'>): number | null {
  const items: UpdateItem[] = [...state.modules, ...(state.app ? [state.app] : [])].filter((i) => i.inRun);
  if (items.length === 0) return null;
  const weight = (item: UpdateItem): number => {
    switch (item.status) {
      case 'updated':
      case 'failed':
      case 'ready-to-restart':
        return 100;
      case 'downloading':
        return Math.min(85, ((item.percent ?? 0) * 85) / 100);
      case 'verifying':
        return 90;
      case 'installing':
        return 95;
      default:
        return 0;
    }
  };
  return Math.round(items.reduce((sum, item) => sum + weight(item), 0) / items.length);
}

export const useUpdatesStore = create<UpdatesState>((set, get) => {
  const patchModule = (installedModuleId: number, patch: Partial<ModuleUpdateItem>) =>
    set((state) => ({
      modules: state.modules.map((m) => (m.installedModuleId === installedModuleId ? { ...m, ...patch } : m)),
    }));
  const patchApp = (patch: Partial<AppUpdateItem>) =>
    set((state) => ({ app: state.app ? { ...state.app, ...patch } : state.app }));

  /** Ask main how this install is updated (no network). */
  const resolveMode = async (bridge: UpdatesBridge): Promise<AppUpdateMode> => {
    try {
      return resolveAppUpdateMode(
        (await unwrap(bridge.canInstall() as never)) as { supported: boolean; reason?: string }
      );
    } catch {
      return 'download-page';
    }
  };

  const checkModules = async (): Promise<void> => {
    try {
      await moduleAPI.refreshAllCatalogs();
      set({ catalogError: null });
    } catch (error) {
      set({ catalogError: messageOf(error) });
    }
    // Even after a failed refresh the cached catalogs still say something useful.
    await get().refreshModuleUpdates();
  };

  const checkApp = async (startup: boolean): Promise<void> => {
    const bridge = updatesBridge();
    if (!bridge) return;
    const mode = await resolveMode(bridge);
    set({ appMode: mode });
    if (mode === 'store') {
      set({ app: null, appCheckError: null });
      return;
    }
    try {
      const info = (await unwrap(bridge.getInfo() as never)) as AppInfo;
      set({ appHost: info.host, currentVersion: info.currentVersion });
      if (!info.configured) {
        set({ app: null, appCheckError: null });
        return;
      }
      const outcome = (await unwrap(bridge.check(startup ? { skipBlocklist: true } : undefined) as never)) as AppOutcome;
      if (outcome.status === 'update-available') {
        const previous = get().app;
        set({
          appCheckError: null,
          app: {
            kind: 'app',
            key: 'app',
            fromVersion: outcome.currentVersion,
            toVersion: outcome.latestVersion,
            releaseNotes: outcome.releaseNotes,
            releaseUrl: outcome.releaseUrl,
            mode,
            selected: mode === 'in-app' ? (previous?.selected ?? true) : false,
            // A download already waiting for a restart is not offered again.
            status: previous?.status === 'ready-to-restart' && previous.toVersion === outcome.latestVersion
              ? 'ready-to-restart'
              : 'available',
          },
        });
      } else if (outcome.status === 'error') {
        set({ appCheckError: outcome.message });
      } else {
        set({ app: null, appCheckError: null });
      }
    } catch (error) {
      set({ appCheckError: messageOf(error) });
    }
  };

  /** Run the selected module updates; resolves once every one has finished. */
  const runModuleUpdates = async (items: ModuleUpdateItem[]): Promise<void> => {
    const jobs = new Map<number, number>(); // jobId -> installedModuleId
    for (const item of items) {
      try {
        const job = await moduleAPI.startUpdate(item.installedModuleId);
        jobs.set(job.jobId, item.installedModuleId);
        patchModule(item.installedModuleId, { status: stageToStatus(job.stage), percent: job.percent });
      } catch (error) {
        if (error instanceof IpcResultError && error.code === 'not_found') {
          // The module has no update any more: it was updated elsewhere.
          patchModule(item.installedModuleId, { status: 'updated', percent: 100, error: undefined, errorKind: undefined });
        } else {
          patchModule(item.installedModuleId, { status: 'failed', error: messageOf(error), errorKind: 'other' });
        }
      }
    }

    const open = new Set(jobs.keys());
    let missingRounds = 0;
    let failedPolls = 0;
    const startedAt = Date.now();
    while (open.size > 0) {
      await sleep(UPDATE_POLL_MS);
      if (Date.now() - startedAt > UPDATE_POLL_MAX_MS) break;
      let list: InstallJob[];
      try {
        list = await moduleAPI.getInstallJobs();
        failedPolls = 0;
      } catch {
        failedPolls += 1;
        if (failedPolls >= UPDATE_POLL_MAX_FAILURES) break;
        continue;
      }
      const byId = new Map(list.map((job) => [job.jobId, job]));
      let missing = 0;
      for (const jobId of [...open]) {
        const installedModuleId = jobs.get(jobId)!;
        const job = byId.get(jobId);
        if (!job) {
          missing += 1;
          continue;
        }
        if (ACTIVE_STAGES.has(job.stage)) {
          patchModule(installedModuleId, { status: stageToStatus(job.stage), percent: job.percent });
          continue;
        }
        open.delete(jobId);
        if (job.stage === 'done') {
          patchModule(installedModuleId, { status: 'updated', percent: 100, error: undefined, errorKind: undefined });
          void moduleAPI.dismissInstall(jobId).catch(() => undefined);
        } else {
          patchModule(installedModuleId, {
            status: 'failed',
            error: job.error,
            errorKind: job.stage === 'cancelled' ? 'cancelled' : 'other',
          });
        }
      }
      // A finished job can be dismissed elsewhere (the Module Manager's own
      // poller) before this loop sees it. Give it a few rounds, then settle
      // what is left by what the catalogs now say.
      missingRounds = missing > 0 && missing === open.size ? missingRounds + 1 : 0;
      if (missingRounds >= 3) break;
    }

    if (open.size > 0) {
      // Unknown (the registry could not be asked either) counts as failed:
      // never report an update that may not have happened.
      let stillOffered: Set<number> | null;
      try {
        stillOffered = new Set((await moduleAPI.getUpdates()).map((u) => u.installedModuleId));
      } catch {
        stillOffered = null;
      }
      for (const jobId of open) {
        const installedModuleId = jobs.get(jobId)!;
        if (!stillOffered || stillOffered.has(installedModuleId)) {
          patchModule(installedModuleId, { status: 'failed', errorKind: 'other' });
        } else {
          patchModule(installedModuleId, { status: 'updated', percent: 100 });
        }
      }
    }
  };

  const runAppUpdate = async (): Promise<void> => {
    const bridge = updatesBridge();
    if (!bridge) {
      patchApp({ status: 'failed', errorKind: 'unsupported' });
      return;
    }
    patchApp({ status: 'downloading', percent: 0 });
    const unsubscribe = bridge.onDownloadProgress((progress) => patchApp({ percent: Math.round(progress.percent) }));
    try {
      const outcome = (await unwrap(bridge.download() as never)) as DownloadOutcome;
      if (outcome.status === 'downloaded') {
        patchApp({ status: 'ready-to-restart', percent: 100, error: undefined, errorKind: undefined });
      } else if (outcome.status === 'blocked') {
        patchApp({ status: 'failed', errorKind: 'blocked' });
      } else if (outcome.status === 'unsupported') {
        patchApp({ status: 'failed', errorKind: 'unsupported' });
      } else {
        patchApp({ status: 'failed', errorKind: outcome.reason, error: outcome.message });
      }
    } catch (error) {
      patchApp({ status: 'failed', errorKind: 'other', error: messageOf(error) });
    } finally {
      unsubscribe();
    }
  };

  return {
    phase: 'idle',
    checkedAt: null,
    offline: false,
    appCheckError: null,
    catalogError: null,
    appHost: null,
    currentVersion: null,
    appMode: null,
    app: null,
    modules: [],

    loadInfo: async () => {
      const bridge = updatesBridge();
      if (bridge) {
        const mode = await resolveMode(bridge);
        set({ appMode: mode });
        if (mode !== 'store') {
          try {
            const info = (await unwrap(bridge.getInfo() as never)) as AppInfo;
            set({ appHost: info.configured ? info.host : null, currentVersion: info.currentVersion });
          } catch {
            /* the view still works without the host line */
          }
        }
      }
      await get().refreshModuleUpdates();
    },

    refreshModuleUpdates: async () => {
      // Never reshuffle the list under a run in progress.
      if (get().phase === 'installing') return;
      try {
        const candidates = await moduleAPI.getUpdates();
        set((state) => ({ modules: mergeModules(state.modules, candidates) }));
      } catch {
        /* keep what is listed */
      }
    },

    checkAll: async (options) => {
      if (get().phase === 'checking' || get().phase === 'installing') return;
      const network = useNetworkStore.getState(); // allow-getstate: store action
      await network.load();
      if (!useNetworkStore.getState().allowWebRequests) { // allow-getstate: store action
        set({ offline: true });
        return;
      }
      set({ phase: 'checking', offline: false, appCheckError: null, catalogError: null });
      // Results of an earlier run are cleared: this is a new look at what is out there.
      set((state) => ({
        modules: state.modules
          .filter((m) => m.status !== 'updated')
          .map((m) => ({ ...m, inRun: false })),
        app: state.app?.status === 'updated' ? null : state.app ? { ...state.app, inRun: false } : null,
      }));
      await Promise.allSettled([checkModules(), checkApp(options?.startup ?? false)]);
      set({ phase: 'ready', checkedAt: new Date().toISOString() });
      // The Module Manager's badges and filter read `update_available`, which the refresh just set.
      void useModuleStore.getState().loadInstalledModules(); // allow-getstate: store action
    },

    setSelected: (key, selected) =>
      set((state) => ({
        app: state.app && state.app.key === key && state.app.mode === 'in-app' ? { ...state.app, selected } : state.app,
        modules: state.modules.map((m) => (m.key === key ? { ...m, selected } : m)),
      })),

    setAllSelected: (selected) =>
      set((state) => ({
        app: state.app && state.app.mode === 'in-app' ? { ...state.app, selected } : state.app,
        modules: state.modules.map((m) => ({ ...m, selected })),
      })),

    installSelected: async () => {
      if (get().phase === 'installing' || get().phase === 'checking') return;
      const items = selectInstallable(get());
      if (items.length === 0) return;
      // Installing contacts the network (downloads), so it honours the switch like a check does.
      await useNetworkStore.getState().load(); // allow-getstate: store action
      if (!useNetworkStore.getState().allowWebRequests) { // allow-getstate: store action
        set({ offline: true });
        return;
      }
      // A second click while the switch was being read must not start a second run.
      if (get().phase === 'installing' || get().phase === 'checking') return;
      const moduleItems = items.filter((i): i is ModuleUpdateItem => i.kind === 'module');
      const includeApp = items.some((i) => i.kind === 'app');
      const runKeys = new Set(items.map((i) => i.key));

      set((state) => ({
        phase: 'installing',
        modules: state.modules.map((m) =>
          runKeys.has(m.key)
            ? { ...m, inRun: true, status: 'queued', percent: undefined, error: undefined, errorKind: undefined }
            : { ...m, inRun: false }
        ),
        app: state.app
          ? includeApp
            ? { ...state.app, inRun: true, status: 'queued', percent: undefined, error: undefined, errorKind: undefined }
            : { ...state.app, inRun: false }
          : null,
      }));

      try {
        // Modules first: the app update restarts the app.
        if (moduleItems.length > 0) {
          await runModuleUpdates(moduleItems);
          // Reloading the installed list tells every open pane which modules
          // changed, so they reload the new content; it also clears the badges.
          await useModuleStore.getState().loadInstalledModules(); // allow-getstate: store action
        }
        if (includeApp) await runAppUpdate();
      } finally {
        set({ phase: 'finished' });
      }
    },

    restartToUpdate: () => {
      void updatesBridge()?.install();
    },
  };
});

// Keep the module list in step with the registry: an install, uninstall or
// catalog refresh anywhere reloads the installed modules, and with them what
// is offered. Local only (no network).
useModuleStore.subscribe((state, previous) => {
  if (state.installedModules !== previous.installedModules) {
    void useUpdatesStore.getState().refreshModuleUpdates(); // allow-getstate: store subscription
  }
});
