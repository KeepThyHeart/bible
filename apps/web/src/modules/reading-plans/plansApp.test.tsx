/** The plan pages and the reader's strip, with the real stores; only listening itself is replaced. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { ReadingPlans as RP } from '@bible/core/browser';

const host = vi.hoisted(() => ({ openApp: vi.fn(async () => {}), mobile: true, audio: true }));
vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, o?: unknown) => (typeof o === 'string' ? o : o && Object.keys(o).length ? `${key} ${Object.values(o).join(' ')}` : key),
    i18n: { language: 'en' },
  }),
}));
vi.mock('../../host/appHost', async (original) => ({ ...(await original<typeof import('../../host/appHost')>()), openApp: host.openApp, prefetchApp: vi.fn() }));
vi.mock('../../host/useIsMobile', () => ({ useIsMobile: () => host.mobile }));
vi.mock('./listening', async (original) => ({
  ...(await original<typeof import('./listening')>()), listenToDay: vi.fn(async () => {}), openReading: vi.fn(async () => {}), canListen: () => host.audio,
}));

import { PlansApp } from './PlansApp';
import { DesktopPlanStrip, PhonePlanStrip } from './components/PlanStrip';
import { HomePlanCard } from './components/HomePlanCard';
import { dayForText } from './components/DayPicker';
import { listenSession, listenToDay, openReading } from './listening';
import { planStore, todayIso } from './planStore';
import { contentOf, markDays, readingFinished, startPlan } from './savedPlan';
import type { SavedPlan } from './savedPlan';

const MCHEYNE = { key: 'mcheyne', version: RP.getStockPlan('stock:mcheyne')!.version };
const content = contentOf(MCHEYNE)!;
const ago = (days: number) => RP.addDays(todayIso(), -days);
const go = (route: string) => { history.replaceState(null, '', `#/@plans${route ? `/${route}` : ''}`); };
const open = (route = '') => { go(route); return render(<PlansApp />); };
const follow = (p: SavedPlan = startPlan(MCHEYNE, 1, todayIso())) => { planStore.put(p); return p; };
const button = (name: RegExp | string) => screen.getByRole('button', { name });
const click = (el: Element) => { act(() => { fireEvent.click(el); }); };

beforeEach(() => { host.audio = true; host.mobile = true; vi.clearAllMocks(); });
afterEach(() => {
  cleanup();
  for (const p of planStore.list()) planStore.remove(p.key);
  planStore.setAnnounce(true);
  listenSession.set({ kind: 'idle' });
});

describe('choosing and starting', () => {
  it('lists every plan; viewing one saves nothing until it is begun', () => {
    open();
    click(button(/viewNamed readingPlans.stock.mcheyne.name|viewNamed M.Cheyne/));
    expect(location.hash).toBe('#/@plans/mcheyne');
    expect(planStore.list()).toEqual([]);
    click(screen.getByTestId('rp-begin'));
    expect(planStore.current).toMatchObject({ key: 'mcheyne', startDay: 1, anchor: { date: todayIso(), day: 1 } });
    expect(screen.getByTestId('rp-day').textContent).toBe('readingPlans.dayOf 1 365');
  });

  it('followed plans come first, and not again among the others', () => {
    follow();
    open('all');
    expect(screen.getAllByTestId('rp-mine')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /viewNamed M.Cheyne/ })).toBeNull();
  });
});

describe('the day', () => {
  it('listens from the first reading not done, and opens a reading', () => {
    follow({ ...startPlan(MCHEYNE, 5, todayIso()), done: { 5: [0, 1] } });
    open();
    click(screen.getByTestId('rp-listen'));
    expect(listenToDay).toHaveBeenCalledWith('mcheyne', 5, 2);
    expect(screen.getByTestId('rp-listen').textContent).toContain('continueDay');
    click(screen.getAllByRole('button', { name: /openNamed/ })[1]);
    expect(openReading).toHaveBeenCalledWith('mcheyne', 5, 1);
  });

  it('checking the last reading keeps the day on screen until the reader goes on', () => {
    follow({ ...startPlan(MCHEYNE, 5, todayIso()), done: { 5: [0, 1, 2] } });
    open();
    click(screen.getAllByTestId('rp-check')[3]);
    expect(planStore.current!.done[5]).toEqual([0, 1, 2, 3]);
    expect(screen.getByTestId('rp-day').textContent).toContain('dayOf 5');
    click(button('readingPlans.goOn 6'));
    expect(screen.getByTestId('rp-day').textContent).toContain('dayOf 6');
  });

  it('the last reading heard can be taken back', () => {
    follow(readingFinished(startPlan(MCHEYNE, 1, todayIso()), { day: 1, reading: 0 }, todayIso()));
    open();
    expect(screen.getByTestId('rp-last')).toBeTruthy();
    click(button('readingPlans.undo'));
    expect(planStore.current!.done).toEqual({});
    expect(screen.queryByTestId('rp-last')).toBeNull();
  });

  it('without audio on the site the plan is for reading', () => {
    host.audio = false;
    follow();
    open();
    expect(screen.queryByTestId('rp-listen')).toBeNull();
    expect(screen.queryByTestId('rp-announce')).toBeNull();
    expect(screen.getAllByTestId('rp-check')).toHaveLength(4);
  });

  it('a plan that changed since it was started is explained', () => {
    follow(startPlan({ key: 'mcheyne', version: 99 }, 1, todayIso()));
    open();
    expect(screen.getByRole('alert').textContent).toBe('readingPlans.changed');
  });
});

describe('catching up', () => {
  const behind = () => follow({ ...startPlan(MCHEYNE, 1, ago(3)) });
  it('offers the missed days to hear', () => {
    behind();
    open('mcheyne');
    click(screen.getByTestId('rp-catch-up'));
    expect(location.hash).toBe('#/@plans/mcheyne/catch-up');
    click(button(/playMissed 1/));
    expect(listenToDay).toHaveBeenCalledWith('mcheyne', 1, 0);
  });
  it('can move the dates, or mark the days', () => {
    behind();
    open('mcheyne/catch-up');
    click(button(/moveDates 1/));
    expect(planStore.current).toMatchObject({ anchor: { date: todayIso(), day: 1 }, done: {} });
    cleanup();
    behind();
    open('mcheyne/catch-up');
    click(button(/markMissed 3/));
    expect(Object.keys(planStore.current!.done)).toEqual(['1', '2', '3']);
  });
});

describe('the day picker', () => {
  it('reads a number or a passage', () => {
    expect(dayForText(content, ' 47 ', 'en')).toBe(47);
    expect(dayForText(content, '366', 'en')).toBeNull();
    expect(dayForText(content, 'Genesis 2', 'en')).toBe(2);
    expect(dayForText(content, 'zzz', 'en')).toBeNull();
  });
  it('finds a day, and choosing it goes on from there', () => {
    follow();
    open('mcheyne/days');
    fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Genesis 2' } });
    click(button('readingPlans.findGo'));
    expect(screen.getByText('readingPlans.findFound 2')).toBeTruthy();
    click(document.querySelector('[data-day="2"] button')!);
    expect(planStore.current).toMatchObject({ startDay: 2, anchor: { day: 2 } });
    expect(location.hash).toBe('#/@plans/mcheyne');
  });
});

describe('a link', () => {
  const link = `s/mcheyne/${MCHEYNE.version}/12/x`;
  it('starts the plan at its day, once: the address no longer holds the link', () => {
    open(link);
    expect(planStore.current).toMatchObject({ key: 'mcheyne', startDay: 12, pacing: 'flexible' });
    expect(location.hash).toBe('#/@plans/mcheyne');
  });
  it('asks which place to keep when this browser has another', () => {
    follow(markDays(startPlan(MCHEYNE, 1, todayIso()), content, [1, 2], todayIso()));
    open(link);
    expect(screen.getByText(/whichPlaceText 3 12/)).toBeTruthy();
    click(button('readingPlans.useLink 12'));
    expect(planStore.current!.startDay).toBe(12);
  });
  it.each([['c/broken', 'linkBad'], ['s/no-such-plan/1/1/x', 'linkUnknown']])('%s is explained', (route, message) => {
    open(route);
    expect(screen.getByRole('alert').textContent).toBe(`readingPlans.${message}`);
    expect(planStore.list()).toEqual([]);
  });
});

it('removing a plan asks first', () => {
  follow();
  open('mcheyne');
  click(button('readingPlans.remove'));
  expect(planStore.list()).toHaveLength(1);
  click(button('readingPlans.removeConfirm'));
  expect(planStore.list()).toEqual([]);
});

it('Home offers the next day, and nothing without a plan', () => {
  const { container, rerender } = render(<HomePlanCard />);
  expect(container.textContent).toBe('');
  act(() => { follow(startPlan(MCHEYNE, 48, todayIso())); });
  rerender(<HomePlanCard />);
  click(screen.getByTestId('rp-home'));
  expect(screen.getByTestId('rp-home').textContent).toContain('continueHome 48');
  expect(host.openApp).toHaveBeenCalledWith('reading-plans', 'mcheyne');
});

describe('the strip in the reader', () => {
  const at = { key: 'mcheyne', day: 1 };
  const strip = () => screen.queryByTestId('rp-strip');

  it('shows nothing while there is nothing to say, and on a wide window only the desktop strip', () => {
    follow();
    render(<PhonePlanStrip />);
    expect(strip()).toBeNull();
    act(() => listenSession.set({ kind: 'starting', ...at }));
    expect(strip()!.textContent).toBe('readingPlans.starting 1');
    cleanup();
    render(<DesktopPlanStrip />);
    expect(strip()).toBeNull();
    host.mobile = false;
    cleanup();
    render(<DesktopPlanStrip />);
    expect(strip()).not.toBeNull();
  });

  it('names the translation without audio, with Listen and Close', () => {
    follow();
    render(<PhonePlanStrip />);
    act(() => listenSession.set({ kind: 'noAudio', ...at, translation: 'ASV' }));
    expect(strip()!.textContent).toContain('readingPlans.noAudio ASV');
    click(screen.getByTestId('rp-strip-listen'));
    expect(listenToDay).toHaveBeenCalledWith('mcheyne', 1, 0);
    click(button('readingPlans.close'));
    expect(strip()).toBeNull();
  });

  it('names the readings without audio', () => {
    follow({ ...startPlan(MCHEYNE, 1, todayIso()), done: { 1: [0, 2] } });
    render(<PhonePlanStrip />);
    act(() => listenSession.set({ kind: 'missing', ...at, translation: 'KJV', readings: [1, 3] }));
    const names = [1, 3].map((i) => content.day(1)![i]).map((r) => RP.splitVid(r.start).chapter);
    expect(strip()!.textContent).toMatch(new RegExp(`missingAudio KJV .*${names[0]}; .*${names[1]}`));
    click(screen.getByTestId('rp-strip-listen'));
    expect(listenToDay).toHaveBeenCalledWith('mcheyne', 1, 1);
  });

  it('a day listened to can be undone, or followed by the next', () => {
    follow({ ...startPlan(MCHEYNE, 1, todayIso()), done: { 1: [0, 1, 2, 3] }, tentative: { day: 1, reading: 3 } });
    render(<PhonePlanStrip />);
    act(() => listenSession.set({ kind: 'dayFinished', ...at }));
    click(screen.getByTestId('rp-strip-listen'));
    expect(listenToDay).toHaveBeenCalledWith('mcheyne', 2, 0);
    click(button('readingPlans.undo'));
    expect(planStore.current!.done).toEqual({ 1: [0, 1, 2] });
    expect(strip()).toBeNull();
  });
});
