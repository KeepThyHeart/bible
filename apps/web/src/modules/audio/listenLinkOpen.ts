/**
 * Lazy half of the listen link (audio module chunk): parse the taken hash strictly, then open the player on its
 * passages WITHOUT starting sound. The player shows a "resume" offer for the first passage whose Play button starts the
 * whole list; sound begins only from that tap. The linked state feeds the banner ("Listening only. Your progress is
 * not saved."). No sign-in, no account call, no progress tracking and no pending record for this listening.
 */
import { parseListenLink, Store } from '@bible/audio';
import type { ListenLink } from '@bible/audio';
import { audioStore } from './audioStore';
import { bibleStore } from '../../stores/bibleStore';
import { moduleStore } from '../../stores/moduleStore';
import { showLinkNotice, takeListenHash } from './listenLink';

/** What the player banner shows: the link's plan day, while linked listening is on screen. */
export interface LinkedListen { day?: number; plan?: string }

class LinkedStore extends Store {
  current: LinkedListen | null = null;
  set(v: LinkedListen | null): void {
    this.current = v;
    this.notify();
  }
}
export const linkedListen = new LinkedStore();

/** Wait (briefly) until the tab has its chapter, then run `fn`. */
function whenTabReady(tabId: string, fn: () => void): void {
  const ready = () => { const t = bibleStore.tabs.find((x) => x.id === tabId); return !!t && !t.loading && t.book != null; };
  if (ready()) { fn(); return; }
  let off = () => {};
  const timer = setTimeout(() => off(), 15_000);
  off = bibleStore.subscribe(() => {
    if (!ready()) return;
    clearTimeout(timer);
    off();
    fn();
  });
}

/** Open the player on a parsed link (no sound). Returns false when there is no tab to play in. */
export async function openListenLink(link: ListenLink): Promise<boolean> {
  const tab = bibleStore.getActiveTab();
  if (!tab || !audioStore.enabled) return false;
  const known = moduleStore.getBibleModules().some((m) => m.abbreviation === link.translation);
  if (known && tab.moduleAbbr !== link.translation) await bibleStore.setTabTranslation(tab.id, link.translation);
  else if (!known) void showLinkNotice('translation', { translation: tab.moduleAbbr });
  const first = link.passages[0];
  whenTabReady(tab.id, () => {
    const moduleAbbr = bibleStore.tabs.find((x) => x.id === tab.id)?.moduleAbbr ?? tab.moduleAbbr;
    audioStore.offerResume(
      tab.id,
      { moduleAbbr, book: first.book, chapter: first.chapter, verse: first.verse ?? 1 },
      { reason: 'restored', open: true, queue: { kind: 'list', passages: link.passages, index: 0 } },
    );
    linkedListen.set({ day: link.day, plan: link.plan });
    // The banner ends with the linked listening: once the player is closed and idle, or the list is replaced.
    const off = audioStore.subscribe(() => {
      const still = audioStore.queue?.kind === 'list' || audioStore.resumeOffer !== null;
      if ((!audioStore.playerOpen && audioStore.status === 'idle') || (audioStore.status === 'idle' && !still)) {
        off();
        linkedListen.set(null);
      }
    });
  });
  return true;
}

/** At audio start-up: use the link taken at boot, if any. */
export async function openTakenListenLink(): Promise<void> {
  const hash = takeListenHash();
  if (hash === null) return;
  const link = parseListenLink(hash);
  if (!link) { void showLinkNotice('invalid'); return; }
  await openListenLink(link);
}
