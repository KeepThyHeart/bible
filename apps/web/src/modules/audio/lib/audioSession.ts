/**
 * The web app's memory of the audio player, so listening picks up where it left off after a reload,
 * a phone discarding the page, or opening the installed app (which starts with no URL hash).
 *
 * Saved in `localStorage` under its own key (the audio chunk owns it; the reader's session does not
 * know about audio): `{ v: 1, tabs: { [tabId]: AudioBookmark }, player: SavedPlayer | null }`.
 * Tab ids survive a reload (the reader's session keeps them), so each place finds its tab again.
 *
 * On load, in order (the first that applies wins):
 * 1. a URL with the audio marker (`#/KJV/23/5/12/listen`): the player opens, paused, at that verse;
 * 2. the saved player (it was reading, paused, or offering the next chapter): the same, where it was;
 * 3. nothing: Listen still resumes each tab from its saved place.
 * The player never starts sound by itself: browsers allow that only after a tap.
 */
import { MAX_CHAPTERS } from '@bible/core/browser';
import type { AudioBookmark } from '@bible/audio';
import { bibleStore } from '../../../stores/bibleStore';
import { audioStore } from '../audioStore';
import type { SavedPlayer } from '../audioStore';

export const AUDIO_SESSION_STORAGE_KEY = 'bible-audio-session';
const VERSION = 1;

interface SavedAudioSession {
  v: number;
  tabs: Record<string, AudioBookmark>;
  player: SavedPlayer | null;
}

const chapterCount = (book: number): number => MAX_CHAPTERS[book] ?? 0;

export function serializeAudioSession(): SavedAudioSession {
  const tabs: Record<string, AudioBookmark> = {};
  for (const [id, mark] of audioStore.allBookmarks()) tabs[id] = mark;
  return { v: VERSION, tabs, player: audioStore.playerSnapshot() };
}

function readSaved(storage: Storage): { tabs: Record<string, unknown>; player: unknown } | null {
  try {
    const raw = storage.getItem(AUDIO_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<SavedAudioSession>;
    if (d?.v !== VERSION || !d.tabs || typeof d.tabs !== 'object' || Array.isArray(d.tabs)) return null;
    return { tabs: d.tabs as Record<string, unknown>, player: d.player ?? null };
  } catch {
    return null;
  }
}

/** A marked URL asks for the player at a verse; nothing happens while something already plays. */
function applyListenRequest(): void {
  const req = bibleStore.takeListenRequest();
  if (!req || audioStore.status !== 'idle') return;
  const tab = bibleStore.tabs.find(t => t.id === req.tabId);
  if (!tab) return;
  const at = {
    moduleAbbr: tab.moduleAbbr,
    book: Math.floor(req.verseId / 1_000_000),
    chapter: Math.floor(req.verseId / 1_000) % 1_000,
    verse: req.verseId % 1_000,
  };
  audioStore.offerResume(tab.id, at, { reason: 'restored', open: true });
}

/**
 * A translation with no audio at all: the marker is ignored (the verse is still open). Its
 * availability may not be known yet at load, so the offer is withdrawn once the answer is "none".
 */
function withdrawIfNoAudio(): () => void {
  const check = (): boolean => {
    const r = audioStore.resumeOffer;
    if (!r) return true;
    const a = audioStore.availability(r.moduleAbbr);
    if (a === 'none') { audioStore.dismissResume(); return true; }
    return a === 'ok';
  };
  if (check()) return () => {};
  const off = audioStore.subscribe(() => { if (check()) off(); });
  return off;
}

/**
 * Restore what was saved, then keep saving. Call once audio is initialised. Returns the undo.
 * `storage` is for tests.
 */
export function installAudioSession(storage: Storage = localStorage): () => void {
  const saved = readSaved(storage);
  if (saved) {
    // Only tabs that still exist: an old entry for a tab closed long ago is dropped here.
    const tabs: Record<string, unknown> = {};
    for (const [id, mark] of Object.entries(saved.tabs)) if (bibleStore.tabs.some(t => t.id === id)) tabs[id] = mark;
    audioStore.restoreBookmarks(tabs, chapterCount);
  }
  if (bibleStore.listenRequest) applyListenRequest();
  else if (saved?.player) audioStore.restorePlayer(saved.player, chapterCount);
  let offWithdraw = withdrawIfNoAudio();

  // A marked link opened while the app runs (pasted, or Back/Forward onto one).
  const offBible = bibleStore.subscribe(() => {
    if (!bibleStore.listenRequest) return;
    applyListenRequest();
    offWithdraw();
    offWithdraw = withdrawIfNoAudio();
  });

  // Saving: coalesced to one write per task; each verse read moves the place, which is cheap to write.
  let queued = false;
  const write = (): void => {
    queued = false;
    try { storage.setItem(AUDIO_SESSION_STORAGE_KEY, JSON.stringify(serializeAudioSession())); } catch { /* full or private mode */ }
  };
  const save = (): void => {
    if (queued) return;
    queued = true;
    queueMicrotask(write);
  };
  // A phone may kill the page while it is hidden, with no other warning.
  const onHide = (): void => { if (document.visibilityState === 'hidden') write(); };
  const offs = [
    audioStore.subscribe(save),
    audioStore.bookmarksChanged.subscribe(save),
    audioStore.follow.subscribe(save),
  ];
  window.addEventListener('pagehide', write);
  document.addEventListener('visibilitychange', onHide);

  return () => {
    offBible();
    offWithdraw();
    for (const off of offs) off();
    window.removeEventListener('pagehide', write);
    document.removeEventListener('visibilitychange', onHide);
  };
}
