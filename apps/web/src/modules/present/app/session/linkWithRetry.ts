import { presentStore } from '../../stores/presentStore';
import { linkScreen, type LinkOutcome } from '../../lib/screenLink';
import { retryControllerSession } from './ensureSession';

/**
 * Link a waiting screen. A saved session can have ended on the server since it was stored (the
 * link then answers 'ended'): drop it, start a fresh one and link once more, so the person
 * never has to notice.
 */
export async function linkScreenWithRetry(code: string): Promise<LinkOutcome | 'start-failed'> {
  const held = presentStore.session;
  if (!held) return 'start-failed';
  const outcome = await linkScreen(held, code);
  if (outcome !== 'ended') return outcome;
  presentStore.leave();
  await retryControllerSession();
  const fresh = presentStore.session;
  return fresh ? linkScreen(fresh, code) : 'start-failed';
}
