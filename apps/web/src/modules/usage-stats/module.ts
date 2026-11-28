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

export async function activate(ctx: FeatureModuleContext): Promise<void> {
  if (browserAsksNotToTrack() || isOptedOut()) return;

  const q = createBeaconQueue({ getLang: () => i18n.language || 'en' });
  queue = q;
  setUsageSink({
    search: (k) => q.push({ t: 'search', k }),
    feature,
  });
  q.push({ t: 'view' });
  const ref = referrerHost();
  if (ref) q.setRef(ref);

  const subs = ctx.subscriptions;
  subs.push({ dispose: eventBus.on('pane:open', ({ paneId }) => feature(paneId)) });
  // Opting out at runtime: drop everything and stop.
  subs.push({
    dispose: onOptOutChange((out) => {
      if (!out) return;
      setUsageSink(null);
      q.clear();
      q.stop();
      queue = null;
    }),
  });
  subs.push({
    dispose() {
      setUsageSink(null);
      q.flush();
      q.stop();
      if (queue === q) queue = null;
    },
  });
}

export const hooks: FeatureModuleExports['hooks'] = {
  'reader.chapterRendered': ({ book, chapter, module }) => {
    if (!queue || !TRANSLATION.test(module) || book < 1 || book > 66 || chapter < 1 || chapter > 150) return;
    queue.push({ t: 'chapter', b: book, c: chapter, tr: module });
  },
  'app.didActivate': ({ appId }) => feature(appId),
};
