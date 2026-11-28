/**
 * Lazy half of the usage-stats module. Does nothing at all when the browser sends GPC / DNT or the
 * visitor opted out. Otherwise it queues anonymous events (view, chapter + translation, search type,
 * feature id) and beacons them; see `beacon.ts`. No text, ids or account data ever enter the queue.
 */
import i18n from 'i18next';
import type { FeatureModuleContext, FeatureModuleExports } from '@bible/core/browser';
import { eventBus } from '../../events/eventBus';
import { createBeaconQueue } from './beacon';
import type { BeaconQueue } from './beacon';
import { browserAsksNotToTrack, isOptedOut, onOptOutChange } from './optOut';
import { setUsageSink } from './signal';
import { bibleStore } from '../../stores/bibleStore';
import { appHost } from '../../host/appHost';

const FEATURE_ID = /^[a-z][a-z0-9-]{0,31}$/;
const TRANSLATION = /^[A-Za-z0-9_.-]{1,24}$/;

let queue: BeaconQueue | null = null;

/** camelCase / snake ids become the server's kebab-case allow-list shape; anything else is dropped. */
function featureId(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const k = id.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[_.:\s]+/g, '-').toLowerCase();
  return FEATURE_ID.test(k) ? k : null;
}

function referrerHost(): string | null {
  try {
    if (!document.referrer) return null;
    const u = new URL(document.referrer);
    return u.origin === window.location.origin ? null : u.hostname || null;
  } catch {
    return null;
  }
}

function feature(id: unknown): void {
  const k = featureId(id);
  if (k && queue) queue.push({ t: 'feature', k });
}

/** Seeds (current chapters / app at activation) so the late-activating module neither misses nor double counts them. */
const seededChapters = new Set<string>();
let seedApp: string | null = null;
/** The reader lives in the Study app; a chapter in a background tab of another app is not being read. */
const READER_APP = 'study';

function seedFromState(): void {
  let activeId: string | null = null;
  try { activeId = appHost.getSnapshot().activeId || null; } catch { /* host not ready */ }
  if (activeId === READER_APP) {
    try {
      const tab = bibleStore.getActiveTab();
      if (tab && tab.book && tab.chapter && tab.moduleAbbr) {
        const ok = chapterEvent(tab.book, tab.chapter, tab.moduleAbbr);
        if (ok) seededChapters.add(`${tab.moduleAbbr}:${tab.book}:${tab.chapter}`);
      }
    } catch { /* store not ready: the hook will report later chapters */ }
  }
  if (activeId) {
    seedApp = activeId;
    feature(activeId);
  }
}

function chapterEvent(book: number, chapter: number, module: string): boolean {
  if (!queue || !TRANSLATION.test(module) || book < 1 || book > 66 || chapter < 1 || chapter > 150) return false;
  queue.push({ t: 'chapter', b: book, c: chapter, tr: module });
  return true;
}

function start(): BeaconQueue {
  const q = createBeaconQueue({ getLang: () => i18n.language || 'en' });
  queue = q;
  setUsageSink({
    search: (k) => q.push({ t: 'search', k }),
    feature,
  });
  q.push({ t: 'view' });
  const ref = referrerHost();
  if (ref) q.setRef(ref);
  seedFromState();
  return q;
}

function stop(q: BeaconQueue): void {
  setUsageSink(null);
  q.clear();
  q.stop();
  if (queue === q) queue = null;
  seededChapters.clear();
  seedApp = null;
}

export async function activate(ctx: FeatureModuleContext): Promise<void> {
  if (browserAsksNotToTrack()) return;

  let q: BeaconQueue | null = isOptedOut() ? null : start();

  const subs = ctx.subscriptions;
  subs.push({ dispose: eventBus.on('pane:open', ({ paneId }) => feature(paneId)) });
  // Opting out at runtime drops everything and stops; opting back in restarts sending.
  subs.push({
    dispose: onOptOutChange((out) => {
      if (out) {
        if (q) stop(q);
        q = null;
      } else if (!q) {
        q = start();
      }
    }),
  });
  subs.push({
    dispose() {
      if (!q) return;
      const last = q;
      setUsageSink(null);
      last.flush();
      last.stop();
      if (queue === last) queue = null;
      q = null;
    },
  });
}

export const hooks: FeatureModuleExports['hooks'] = {
  'reader.chapterRendered': ({ book, chapter, module }) => {
    if (!queue) return;
    const key = `${module}:${book}:${chapter}`;
    if (seededChapters.delete(key)) return; // already counted from the seed; skipped once
    chapterEvent(book, chapter, module);
  },
  'app.didActivate': ({ appId }) => {
    if (!queue) return;
    if (seedApp !== null) {
      const seeded = seedApp === appId;
      seedApp = null;
      if (seeded) return;
    }
    queue.push({ t: 'view' }); // an app switch is a view too
    feature(appId);
  },
};
