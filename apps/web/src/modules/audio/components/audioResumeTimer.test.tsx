/** The resume and finished offers in the players, the stop timer UI and the speed slider. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/preact';

vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}${JSON.stringify(opts)}` : key),
    i18n: { language: 'en' },
  }),
}));

import { audioStore } from '../audioStore';
import { bibleStore } from '../../../stores/bibleStore';
import { moduleStore } from '../../../stores/moduleStore';
import { buildUiRig, flush, openChapter } from '../lib/uiRig';
import type { UiRig } from '../lib/uiRig';
import { AudioPlayerScreen } from './AudioPlayerScreen';
import { AudioPlayerPopup } from './AudioPlayerPopup';
import { AudioMiniPlayer } from './AudioMiniPlayer';
import { AudioTransportBar } from './AudioTransportBar';
import { AudioTimerPanel } from './AudioTimer';
import { AudioSpeedControl } from './AudioSpeedControl';

let rig: UiRig;

async function start(layout: 'desktop' | 'phone') {
  rig = buildUiRig({ recordings: true, layout });
  await openChapter();
  await flush();
}

async function playNow() {
  const p = audioStore.play();
  await flush();
  await p;
  await flush();
}

const at = (verse: number, chapter = 3) => ({ moduleAbbr: 'KJV', book: 43, chapter, verse });

beforeEach(() => { audioStore.reset(); });
afterEach(() => { cleanup(); audioStore.reset(); rig?.player.dispose(); vi.restoreAllMocks(); });

describe('resume offer', () => {
  it('phone: the full player opens on the offer; Resume plays from the verse', async () => {
    await start('phone');
    audioStore.offerResume(bibleStore.activeTabId!, at(4), { reason: 'restored', open: true });
    render(<AudioPlayerScreen />);
    expect(screen.getByTestId('audio-offer')).toBeTruthy();
    expect(screen.getByTestId('audio-player-screen').textContent).toContain('John 3:4');
    expect(screen.queryByTestId('audio-playlist')).toBeNull();
    fireEvent.click(screen.getByTestId('audio-offer-resume'));
    await waitFor(() => expect(rig.player.state.current).toMatchObject({ chapter: 3, verse: 4 }));
  });

  it('phone: closing the full player leaves the strip; its cross closes the player', async () => {
    await start('phone');
    audioStore.offerResume(bibleStore.activeTabId!, at(4), { reason: 'restored', open: true });
    audioStore.closePlayer();
    render(<AudioMiniPlayer />);
    expect(screen.getByTestId('audio-resume').textContent).toContain('John 3:4');
    fireEvent.click(screen.getByTestId('audio-resume-close'));
    expect(audioStore.resumeOffer).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('audio-resume')).toBeNull());
  });

  it('after the timer: says where it stopped and resumes at the next verse', async () => {
    await start('phone');
    audioStore.offerResume(bibleStore.activeTabId!, at(3), { reason: 'timer', open: true, stoppedAfter: 2 });
    render(<AudioPlayerScreen />);
    expect(screen.getByTestId('audio-offer').textContent).toContain('audio.resume.stoppedAfter{"ref":"John 3:2"}');
    expect(screen.getByTestId('audio-offer-resume').textContent).toContain('audio.resume.playAt{"ref":"John 3:3"}');
  });

  it('desktop: the pop-up shows it; its close button closes the offer', async () => {
    await start('desktop');
    audioStore.offerResume(bibleStore.activeTabId!, at(4), { reason: 'restored', open: true });
    render(<><AudioPlayerPopup /><AudioTransportBar /></>);
    expect(screen.getByTestId('audio-offer')).toBeTruthy();
    expect(screen.queryByTestId('audio-resume')).toBeNull(); // not repeated in the bar
    fireEvent.click(screen.getByTestId('audio-close'));
    await waitFor(() => expect(screen.queryByTestId('audio-popup')).toBeNull());
    expect(audioStore.resumeOffer).toBeNull();
  });
});

describe('finished chapter in the open player', () => {
  it('offers the next chapter and the same one again', async () => {
    await start('phone');
    const tabId = bibleStore.activeTabId!;
    audioStore.finished = { tabId, moduleAbbr: 'KJV', book: 43, chapter: 2, verse: 5 };
    audioStore.openPlayer();
    vi.spyOn(moduleStore, 'getBookByNumber').mockImplementation(n => ({ chapter_count: n === 43 ? 21 : 10 }) as ReturnType<typeof moduleStore.getBookByNumber>);
    const nav = vi.spyOn(bibleStore, 'navigateTo');
    render(<AudioPlayerScreen />);
    expect(screen.getByTestId('audio-offer-next').textContent).toContain('"ref":"John 3"');
    fireEvent.click(screen.getByTestId('audio-offer-again'));
    await waitFor(() => expect(nav).toHaveBeenCalledWith(43, 2, undefined, { tabId }));
  });
});

describe('stop timer panel', () => {
  it('picks a time from the list, stops at paragraphs by default, and turns off', async () => {
    await start('desktop');
    await playNow();
    audioStore.setContinueAfterChapter(false);
    render(<AudioTimerPanel />);
    const unit = screen.getByTestId('audio-timer-unit') as HTMLSelectElement;
    expect(unit.value).toBe('paragraph');
    expect(screen.getByTestId('audio-timer-off').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('audio-timer-15'));
    expect(audioStore.timer.minutes).toBe(15);
    expect(audioStore.prefs.continueAfterChapter).toBe('next-chapter'); // a timer reads on
    expect(screen.getByTestId('audio-timer-15').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('audio-timer-15').textContent).toBe('15');
    fireEvent.input(unit, { target: { value: 'chapter' } });
    expect(audioStore.prefs.timerUnit).toBe('chapter');
    fireEvent.click(screen.getByTestId('audio-timer-off'));
    expect(audioStore.timer.minutes).toBeNull();
  });

  it('"…": a box set to 20 replaces the list; Start sets it; ✕ goes back', async () => {
    await start('desktop');
    await playNow();
    render(<AudioTimerPanel />);
    fireEvent.click(screen.getByTestId('audio-timer-custom'));
    expect(screen.queryByTestId('audio-timer-15')).toBeNull();
    const box = screen.getByTestId('audio-timer-minutes') as HTMLInputElement;
    expect(box.value).toBe('20');
    expect(audioStore.timer.minutes).toBeNull(); // nothing until Start
    fireEvent.input(box, { target: { value: '25' } });
    fireEvent.click(screen.getByTestId('audio-timer-set'));
    expect(audioStore.timer.minutes).toBe(25);
    expect(audioStore.timer.remaining).toBe(1500);
    fireEvent.click(screen.getByTestId('audio-timer-custom-close'));
    expect(audioStore.timer.minutes).toBeNull();
    fireEvent.click(screen.getByTestId('audio-timer-15'));
    expect(audioStore.timer.minutes).toBe(15);
  });

  it('picking a time or Set closes the panel', async () => {
    await start('desktop');
    await playNow();
    const done = vi.fn();
    render(<AudioTimerPanel onDone={done} />);
    fireEvent.click(screen.getByTestId('audio-timer-30'));
    expect(done).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('audio-timer-done')).toBeNull();
    fireEvent.click(screen.getByTestId('audio-timer-custom'));
    fireEvent.click(screen.getByTestId('audio-timer-set'));
    expect(done).toHaveBeenCalledTimes(2);
    expect(audioStore.timer.minutes).toBe(20);
  });

  it('the player shows a Timer tile, usable before the reading starts', async () => {
    await start('phone');
    audioStore.offerResume(bibleStore.activeTabId!, at(4), { reason: 'restored', open: true });
    render(<AudioPlayerScreen />);
    expect((screen.getByTestId('audio-timer-button') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('speed slider', () => {
  it('sets speeds between the presets', async () => {
    await start('desktop');
    await playNow();
    render(<AudioSpeedControl />);
    fireEvent.click(screen.getByTestId('audio-speed-button'));
    const slider = await screen.findByTestId('audio-speed-slider') as HTMLInputElement;
    expect(slider.step).toBe('0.1'); // the source's own step
    slider.value = '1.1';
    fireEvent.input(slider);
    expect(audioStore.prefs.rate).toBe(1.1);
    expect(screen.getByTestId('audio-speed-button').textContent).toContain('1.1×');
  });
});
