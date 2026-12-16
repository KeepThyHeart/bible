/**
 * The in-memory beacon queue. Events: view, chapter, search, feature. Payload is exactly
 * `{v:1, lang, ref?, events}`; nothing else, nothing persisted, no ids.
 */
import { API_BASE } from '../../utils/apiUrl';

export type UsageEvent =
  | { t: 'view' }
  | { t: 'chapter'; b: number; c: number; tr: string }
  | { t: 'search'; k: string }
  | { t: 'feature'; k: string };

export interface BeaconQueueOptions {
  endpoint?: string;
  now?: () => number;
  send?: (url: string, data: Blob) => boolean;
  intervalMs?: number;
  maxAgeMs?: number;
  max?: number;
  getLang?: () => string;
  isOnline?: () => boolean;
}

export interface BeaconQueue {
  push(event: UsageEvent): void;
  setRef(host: string): void;
  flush(): void;
  clear(): void;
  stop(): void;
}

const PER_BEACON = 50;

export function createBeaconQueue(opts: BeaconQueueOptions = {}): BeaconQueue {
  const endpoint = opts.endpoint ?? `${API_BASE}/api/usage`;
  const now = opts.now ?? (() => Date.now());
  const send = opts.send ?? ((url, data) => navigator.sendBeacon(url, data));
  const intervalMs = opts.intervalMs ?? 15000;
  const maxAgeMs = opts.maxAgeMs ?? 600000;
  const max = opts.max ?? 100;
  const getLang = opts.getLang ?? (() => (typeof navigator !== 'undefined' && navigator.language) || 'en');
  const isOnline = opts.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);

  let queue: { at: number; e: UsageEvent }[] = [];
  let ref: string | null = null;
  let stopped = false;

  const prune = () => {
    const cutoff = now() - maxAgeMs;
    queue = queue.filter((q) => q.at >= cutoff);
    if (queue.length > max) queue = queue.slice(queue.length - max);
  };

  const flush = () => {
    if (stopped) return;
    prune();
    if (queue.length === 0 || !isOnline()) return;
    const lang = (getLang() || 'en').slice(0, 16);
    while (queue.length > 0) {
      const batch = queue.slice(0, PER_BEACON).map((q) => q.e);
      const body: { v: 1; lang: string; ref?: string; events: UsageEvent[] } = { v: 1, lang, events: batch };
      if (ref) body.ref = ref;
      let ok = false;
      try {
        ok = send(endpoint, new Blob([JSON.stringify(body)], { type: 'text/plain' }));
      } catch {
        ok = false;
      }
      if (!ok) return; // keep the rest for the next round
      ref = null; // only on the first beacon of a page load
      queue = queue.slice(batch.length);
    }
  };

  const timer = setInterval(flush, intervalMs);
  const onHide = () => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') return;
    flush();
  };
  const onPageHide = () => flush();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onHide);
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide);

  return {
    push(event) {
      if (stopped) return;
      queue.push({ at: now(), e: event });
      prune();
    },
    setRef(host) { if (!stopped) ref = host; },
    flush,
    clear() { queue = []; ref = null; },
    stop() {
      clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onHide);
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
      queue = [];
      stopped = true;
    },
  };
}
