/** The web audio session: saving the place, and reopening the player after a reload or from a marked URL. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { audioStore } from '../audioStore';
import { bibleStore } from '../../../stores/bibleStore';
import { buildUiRig, flush, openChapter } from './uiRig';
import type { UiRig } from './uiRig';
import { AUDIO_SESSION_STORAGE_KEY, installAudioSession } from './audioSession';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: k => m.get(k) ?? null,
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    clear: () => m.clear(),
    key: i => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

let rig: UiRig;
let storage: Storage;
let undo: (() => void) | null = null;

beforeEach(async () => {
  audioStore.reset();
  await openChapter(43, 3);
  rig = buildUiRig({ recordings: true });
  storage = memoryStorage();
  bibleStore.listenRequest = null;
});
afterEach(() => { undo?.(); undo = null; audioStore.reset(); rig.player.dispose(); vi.restoreAllMocks(); });

const saved = () => JSON.parse(storage.getItem(AUDIO_SESSION_STORAGE_KEY) ?? 'null');

/** A reload: the audio store starts over (same tabs, as the reader's session keeps their ids). */
function reload(): void {
  undo?.(); undo = null;
  audioStore.reset();
  rig.player.dispose();
  rig = buildUiRig({ recordings: true });
}

describe('audio session', () => {
  it('saves the verse being read and the open player', async () => {
    undo = installAudioSession(storage);
    const tabId = bibleStore.activeTabId!;
    await audioStore.play(tabId);
    await flush();
    rig.out.tick(25);
    await flush();
    expect(saved().player).toMatchObject({ kind: 'resume', tabId, book: 43, chapter: 3, verse: 3 });
    expect(saved().tabs[tabId]).toMatchObject({ book: 43, chapter: 3, verse: 3 });
  });

  it('after a reload, the player is open and paused at the saved verse, and the URL names it', async () => {
    undo = installAudioSession(storage);
    const tabId = bibleStore.activeTabId!;
    await audioStore.play(tabId);
    await flush();
    rig.out.tick(25);
    await flush();
    reload();
    undo = installAudioSession(storage);
    expect(audioStore.status).toBe('idle');
    expect(audioStore.resumeOffer).toMatchObject({ tabId, verse: 3, reason: 'restored' });
    expect(audioStore.playerOpen).toBe(true);
    expect(window.location.hash).toBe('#/KJV/43/3/3/listen');
    expect(bibleStore.getActiveTab()!.studyVerse).toBe(43003003);
    await audioStore.resumeFromOffer();
    await flush();
    expect(rig.player.state.current).toMatchObject({ chapter: 3, verse: 3 });
  });

  it('a stopped player is not reopened, but Listen still resumes from the saved place', async () => {
    undo = installAudioSession(storage);
    const tabId = bibleStore.activeTabId!;
    await audioStore.play(tabId);
    await flush();
    rig.out.tick(25);
    await flush();
    audioStore.stop();
    await flush();
    expect(saved().player).toBeNull();
    reload();
    undo = installAudioSession(storage);
    expect(audioStore.resumeOffer).toBeNull();
    expect(audioStore.playerOpen).toBe(false);
    expect(audioStore.bookmarkFor(tabId)).toMatchObject({ verse: 3 });
  });

  it('a marked URL wins over the saved player', async () => {
    const tabId = bibleStore.activeTabId!;
    storage.setItem(AUDIO_SESSION_STORAGE_KEY, JSON.stringify({
      v: 1, tabs: {}, player: { kind: 'resume', tabId, moduleAbbr: 'KJV', book: 43, chapter: 3, verse: 2 },
    }));
    await bibleStore.navigateFromHash('#/KJV/43/3/5/listen');
    undo = installAudioSession(storage);
    expect(audioStore.resumeOffer).toMatchObject({ tabId, verse: 5 });
    expect(window.location.hash).toBe('#/KJV/43/3/5/listen');
  });

  it('a marked URL opened while the app runs opens the player', async () => {
    undo = installAudioSession(storage);
    await bibleStore.navigateFromHash('#/KJV/43/2/4/listen');
    await flush();
    expect(audioStore.resumeOffer).toMatchObject({ chapter: 2, verse: 4 });
    expect(audioStore.playerOpen).toBe(true);
  });

  it('a marked URL for a translation with no audio is ignored', async () => {
    vi.spyOn(audioStore, 'availability').mockReturnValue('none');
    await bibleStore.navigateFromHash('#/KJV/43/3/5/listen');
    undo = installAudioSession(storage);
    expect(audioStore.resumeOffer).toBeNull();
    expect(window.location.hash).toBe('#/KJV/43/3/5');
  });

  it('drops saved places of tabs that no longer exist', () => {
    storage.setItem(AUDIO_SESSION_STORAGE_KEY, JSON.stringify({
      v: 1, tabs: { gone: { moduleAbbr: 'KJV', book: 43, chapter: 1, verse: 2 } }, player: null,
    }));
    undo = installAudioSession(storage);
    expect(audioStore.bookmarkFor('gone')).toBeNull();
  });
});
