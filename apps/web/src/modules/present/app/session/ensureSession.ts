import { useEffect, useState } from 'preact/hooks';
import { presentStore } from '../../stores/presentStore';
import { goLive } from '../presenterSink';

/**
 * The controller always has a session: there is no "Go live" step. Opening the
 * Presenter as a controller restores the saved session or starts a new one,
 * seeded from whatever was prepared on the local, offline copy (`goLive` replays
 * it). Without a connection the local session keeps working (the preview), and
 * the Displays tab says so with a Try again.
 *
 * Idempotent: a second call while one is running shares its promise, and a call
 * with a session already held does nothing.
 */
export type SessionPhase = 'idle' | 'starting' | 'failed' | 'ended';

export interface SessionStatus {
  phase: SessionPhase;
  /** Why the last start failed (only with `phase: 'failed'`). */
  error: string | null;
}

type Listener = () => void;

let status: SessionStatus = { phase: 'idle', error: null };
let inflight: Promise<SessionStatus> | null = null;
const listeners = new Set<Listener>();

function set(next: SessionStatus): SessionStatus {
  status = next;
  listeners.forEach(fn => fn());
  return status;
}

export function getSessionStatus(): SessionStatus {
  return status;
}

export function subscribeSessionStatus(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Re-render on any change of the status. */
export function useSessionStatus(): SessionStatus {
  const [, setTick] = useState(0);
  useEffect(() => subscribeSessionStatus(() => setTick(n => n + 1)), []);
  return status;
}

/**
 * Make sure this device holds a session. `force` starts a new one even after
 * the presentation was ended on purpose (the "Start a new presentation" and
 * "Try again" buttons); without it an ended presentation stays ended.
 */
export function ensureControllerSession(opts: { force?: boolean } = {}): Promise<SessionStatus> {
  if (presentStore.session) return Promise.resolve(set({ phase: 'idle', error: null }));
  if (inflight) return inflight;
  if (status.phase === 'ended' && !opts.force) return Promise.resolve(status);

  presentStore.restore(null);
  if (presentStore.session) return Promise.resolve(set({ phase: 'idle', error: null }));

  set({ phase: 'starting', error: null });
  inflight = (async () => {
    try {
      const ok = await goLive();
      return ok
        ? set({ phase: 'idle', error: null })
        : set({ phase: 'failed', error: presentStore.error ?? 'Could not start a session.' });
    } catch {
      return set({ phase: 'failed', error: presentStore.error ?? 'Could not start a session.' });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** The Try again / Start a new presentation buttons. */
export function retryControllerSession(): Promise<SessionStatus> {
  return ensureControllerSession({ force: true });
}

/** End the session for every screen; the Displays tab then offers a new one. */
export async function endPresentation(): Promise<void> {
  await presentStore.end();
  set({ phase: 'ended', error: null });
}

/** Tests: forget everything. */
export function resetSessionStatusForTests(): void {
  inflight = null;
  status = { phase: 'idle', error: null };
}
