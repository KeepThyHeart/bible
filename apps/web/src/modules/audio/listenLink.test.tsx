/** The "listen on your phone" link on the web: taken out of the URL, strict, opens the player without sound. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/preact';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en', resolvedLanguage: 'en' } }),
}));

import { encodePassages } from '@bible/audio';
import { audioStore } from './audioStore';
import { setListenHashForTests, takeListenHash, takeListenUrl } from './listenLink';
import { linkedListen, openTakenListenLink } from './listenLinkOpen';
import { ListenLinkBanner } from './components/ListenLinkBanner';
import { buildUiRig, flush, openChapter } from './lib/uiRig';
import type { UiRig } from './lib/uiRig';

const VALID = `#/@listen/1/KJV/${encodePassages([{ book: 43, chapter: 3 }, { book: 19, chapter: 23 }])}/12/3`; // plan 3: chronological-1y

describe('listen link', () => {
  let rig: UiRig;
  beforeEach(async () => {
    audioStore.reset();
    rig = buildUiRig({ recordings: true });
    audioStore.enabled = true;
    await openChapter(43, 3);
    setListenHashForTests(null);
    linkedListen.set(null);
    document.querySelectorAll('[data-testid=listen-link-notice]').forEach((n) => n.remove());
  });
  afterEach(() => { cleanup(); audioStore.reset(); history.replaceState(null, '', '/'); });

  it('takeUrl keeps the hash in memory and clears the address bar', () => {
    history.replaceState(null, '', `/${VALID}`);
    takeListenUrl();
    expect(location.hash).toBe('');
    expect(takeListenHash()).toBe(VALID);
    expect(takeListenHash()).toBeNull();
  });

  it('ignores other hashes', () => {
    history.replaceState(null, '', '/#/@memory');
    takeListenUrl();
    expect(location.hash).toBe('#/@memory');
    expect(takeListenHash()).toBeNull();
  });

  it('a valid link opens the player on its passages and plays nothing', async () => {
    setListenHashForTests(VALID);
    await openTakenListenLink();
    await flush();
    expect(audioStore.playerOpen).toBe(true);
    expect(audioStore.status).toBe('idle');
    expect(rig.out.loaded).toEqual([]);
    expect(audioStore.resumeOffer).not.toBeNull();
    expect(audioStore.resumeOffer?.reason).toBe('linked'); // the player says Play, not Resume
    const bookmark = audioStore.bookmarkFor(audioStore.resumeOffer!.tabId);
    expect(bookmark?.queue).toMatchObject({ kind: 'list', passages: [{ book: 43, chapter: 3 }, { book: 19, chapter: 23 }] });
    expect(linkedListen.current).toEqual({ day: 12, plan: 'chronological-1y' });
    expect(audioStore.listSession).toBeNull(); // no session: nothing is tracked, no pending record
    expect(localStorage.getItem('kth.readingPlans.pendingListen')).toBeNull();
  });

  it('sound starts only from the tap on Play', async () => {
    setListenHashForTests(VALID);
    await openTakenListenLink();
    await flush();
    expect(rig.out.loaded).toEqual([]);
    await audioStore.resumeFromOffer();
    await flush();
    expect(rig.out.loaded.length).toBeGreaterThan(0);
    expect(audioStore.listSession).toBeNull();
  });

  it('an invalid link is ignored with a notice', async () => {
    setListenHashForTests('#/@listen/1/KJV/99.1');
    await openTakenListenLink();
    await waitFor(() => expect(screen.getAllByTestId('listen-link-notice').map((n) => n.textContent).join(' ')).toContain('This listening link is not valid.'));
    expect(audioStore.playerOpen).toBe(false);
    expect(audioStore.resumeOffer).toBeNull();
    expect(rig.out.loaded).toEqual([]);
    expect(linkedListen.current).toBeNull();
  });

  it('the banner says progress is not saved and names the day', async () => {
    linkedListen.set({ day: 12, plan: 'chronological-1y' });
    render(<ListenLinkBanner />);
    const banner = await screen.findByTestId('listen-link-banner');
    expect(banner.textContent).toContain('Listening only. Your progress is not saved.');
    expect(banner.textContent).toContain('Chronological, 1 year, day 12');
  });

  it('no banner without a link', () => {
    render(<ListenLinkBanner />);
    expect(screen.queryByTestId('listen-link-banner')).toBeNull();
  });
});
