import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReadingPlans } from '@bible/core/browser';
import { enT, enLocalizer } from '../../../testing/enCatalog';
import { installTestService, uninstallTestService } from './testSupport';
import { useReadingPlanNavStore, resetReadingPlanNavForTests } from '../useReadingPlanNavStore';
import { resetStartBlocksForTests } from './ReadingBlocks';
import ReadingPlanVerseBlocks from './ReadingPlanVerseBlocks';
import { openPlanReading, readerReadingOf, resetActiveReadingForTests, useActiveReadingStore } from '../useActiveReadingStore';

vi.mock('../../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => enT(k, p), locale: 'en', localizer: enLocalizer }),
}));
const openApp = vi.fn().mockResolvedValue(undefined);
vi.mock('../../../apps/appHost', async (importOriginal) => ({ ...(await importOriginal<object>()), openApp: (...a: unknown[]) => openApp(...a) }));
vi.mock('../../../services/electronAPI', () => ({ bibleAPI: { getAllBooks: vi.fn().mockResolvedValue([]) } }));
const navigate = vi.fn();
vi.mock('../../../stores/crossStoreBridge', () => ({ navigateToVerseInPrimary: (...a: unknown[]) => navigate(...a) }));

const { vid } = ReadingPlans;

/** The reader's loop in miniature: before / after blocks around each verse of a chapter. */
const Chapter = ({ ids }: { ids: number[] }) => (
  <div>
    {ids.map((id, i) => (
      <React.Fragment key={id}>
        <ReadingPlanVerseBlocks verseId={id} prevVerseId={ids[i - 1] ?? null} nextVerseId={ids[i + 1] ?? null} position="before" inParagraph={false} />
        <p data-testid={`v${id}`}>verse {id}</p>
        <ReadingPlanVerseBlocks verseId={id} prevVerseId={ids[i - 1] ?? null} nextVerseId={ids[i + 1] ?? null} position="after" inParagraph={false} />
      </React.Fragment>
    ))}
  </div>
);
import React from 'react';

const seq = (b: number, c: number, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => vid(b, c, from + i));

async function setup() {
  const { service } = installTestService();
  // A one-passage-per-day plan and a two-passage day, started today (flexible).
  const plan = await service.createPlan({ name: 'Mid', scope: [{ start: vid(1, 1, 3), end: vid(1, 1, 9) }, { start: vid(43, 3, 1), end: vid(43, 3, 4) }], order: 'as-listed', pace: { by: 'days', days: 2 }, split: 'verse' });
  const e = await service.startPlan(plan.key);
  return { service, e, plan };
}

describe('start / end of reading blocks', () => {
  beforeEach(() => { navigate.mockClear(); });
  afterEach(() => { resetStartBlocksForTests(); uninstallTestService(); resetActiveReadingForTests(); resetReadingPlanNavForTests(); });

  it('shows nothing when no reading was opened from a plan', async () => {
    await setup();
    render(<Chapter ids={seq(1, 1, 1, 10)} />);
    expect(screen.queryByTestId('reading-plan-start-block')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reading-plan-end-block')).not.toBeInTheDocument();
  });

  it('puts the start block before the mid-chapter first verse and the end block after the last', async () => {
    const { e, plan } = await setup();
    const reading = plan.days[0].readings[0];
    openPlanReading({ enrollmentId: e.id, day: 1, index: 0, reading });
    const start = await screen.findByTestId('reading-plan-start-block').catch(() => null);
    expect(start).toBeNull(); // not rendered before a chapter is drawn
    render(<Chapter ids={seq(1, 1, 1, 12)} />);
    const startBlock = await screen.findByTestId('reading-plan-start-block');
    expect(within(startBlock).getByTestId('reading-plan-mark')).toBeInTheDocument();
    expect(startBlock).toHaveTextContent(/Today's reading \(Mid\): Genesis 1:3/);
    expect(startBlock.nextElementSibling).toHaveAttribute('data-testid', `v${reading.start}`);
    const endBlock = await screen.findByTestId('reading-plan-end-block');
    expect(endBlock.previousElementSibling).toHaveAttribute('data-testid', `v${reading.end}`);
    expect(navigate).toHaveBeenCalledWith(reading.start);
  });

  it('the start block links back to the Reading plans app, with no reading highlighted', async () => {
    const { e, plan } = await setup();
    openPlanReading({ enrollmentId: e.id, day: 1, index: 0, reading: plan.days[0].readings[0] });
    openApp.mockClear();
    render(<Chapter ids={seq(1, 1, 1, 12)} />);
    const start = await screen.findByTestId('reading-plan-start-block');
    await userEvent.setup().click(within(start).getByRole('button', { name: 'Back to reading plans' }));
    expect(openApp).toHaveBeenCalledWith('reading-plans');
    expect(useReadingPlanNavStore.getState().request).toBeNull();
  });

  it('last reading of the day: Mark as read, then "Day 1 done" and a Read ahead link; Undo unmarks it', async () => {
    const { service, e, plan } = await setup();
    openPlanReading({ enrollmentId: e.id, day: 1, index: 0, reading: plan.days[0].readings[0] });
    render(<Chapter ids={seq(1, 1, 1, 12)} />);
    const user = userEvent.setup();
    // One way to mark it: the button, with no checkbox beside it.
    await screen.findByRole('button', { name: 'Mark as read' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('reading-plan-end-block')).getByText(/^Genesis 1:3/)).toBeInTheDocument();
    // Rendering never ticks.
    expect(await service.dayProgress(e.id, 1)).toEqual([]);
    expect(screen.queryByText('Day 1 done')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Read ahead/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark as read' }));
    await waitFor(async () => expect(await service.dayProgress(e.id, 1)).toEqual([0]));
    expect(await within(screen.getByTestId('reading-plan-end-block')).findByText('Marked as read')).toBeInTheDocument();
    expect(screen.getByTestId('reading-plan-start-block')).toHaveTextContent('Marked as read');
    expect(await screen.findByText('Day 1 done')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read ahead: Day 2' })).toBeInTheDocument();
    // The button is gone: focus must sit on the block, not fall to <body> (the reader would scroll to the top).
    expect(screen.getByTestId('reading-plan-end-block')).toHaveFocus();
    await user.click(within(screen.getByTestId('reading-plan-end-block')).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await service.dayProgress(e.id, 1)).toEqual([]));
    expect(await screen.findByRole('button', { name: 'Mark as read' })).toBeInTheDocument();
    expect(screen.getByTestId('reading-plan-end-block')).toHaveFocus();
  });

  it('is drawn for a reading of today even when none was opened from the plan, ticked or not', async () => {
    const { service, e, plan } = await setup();
    expect(useActiveReadingStore.getState().info).toBeNull();
    render(<Chapter ids={seq(1, 1, 1, 12)} />);
    const reading = plan.days[0].readings[0];
    const block = await screen.findByTestId('reading-plan-end-block');
    expect(block.previousElementSibling).toHaveAttribute('data-testid', `v${reading.end}`);
    expect(screen.getByTestId('reading-plan-start-block')).toHaveTextContent(/^Today's reading/);
    await service.setReadingDone(e.id, 1, 0, true);
    // A ticked reading keeps its banners, with the way on to the next day.
    expect(await screen.findByRole('button', { name: 'Read ahead: Day 2' })).toBeInTheDocument();
    expect(screen.getByTestId('reading-plan-start-block')).toBeInTheDocument();
    expect(await service.dayProgress(e.id, 1)).toEqual([0]);
  });

  it('marking from a block without an active reading activates it first', async () => {
    const { e } = await setup();
    render(<Chapter ids={seq(1, 1, 1, 12)} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Mark as read' }));
    await waitFor(() => expect(useActiveReadingStore.getState().ref).toMatchObject({ enrollmentId: e.id, day: 1, index: 0 }));
  });

  it('reflects a tick made elsewhere in the plan views', async () => {
    const { service, e, plan } = await setup();
    openPlanReading({ enrollmentId: e.id, day: 1, index: 0, reading: plan.days[0].readings[0] });
    render(<Chapter ids={seq(1, 1, 1, 12)} />);
    await screen.findByRole('button', { name: 'Mark as read' });
    await service.setReadingDone(e.id, 1, 0, true);
    expect(await within(screen.getByTestId('reading-plan-end-block')).findByText('Marked as read')).toBeInTheDocument();
    expect(screen.getByTestId('reading-plan-start-block')).toHaveTextContent('Marked as read');
    await service.setReadingDone(e.id, 1, 0, false);
    expect(await screen.findByRole('button', { name: 'Mark as read' })).toBeInTheDocument();
  });

  it('the end block has the same link back to the Reading plans app', async () => {
    const { e, plan } = await setup();
    openPlanReading({ enrollmentId: e.id, day: 1, index: 0, reading: plan.days[0].readings[0] });
    openApp.mockClear();
    render(<Chapter ids={seq(1, 1, 1, 12)} />);
    const end = await screen.findByTestId('reading-plan-end-block');
    await userEvent.setup().click(within(end).getByRole('button', { name: 'Back to reading plans' }));
    expect(useReadingPlanNavStore.getState().request).toBeNull();
    expect(openApp).toHaveBeenCalledWith('reading-plans');
  });

  it('Read ahead opens the first reading of the next day', async () => {
    const { service, e, plan } = await setup();
    openPlanReading({ enrollmentId: e.id, day: 1, index: 0, reading: plan.days[0].readings[0] });
    render(<Chapter ids={seq(1, 1, 1, 12)} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Mark as read' }));
    await waitFor(async () => expect(await service.dayProgress(e.id, 1)).toEqual([0]));
    await user.click(await screen.findByRole('button', { name: 'Read ahead: Day 2' }));
    const next = plan.days[1].readings[0];
    await waitFor(() => expect(navigate).toHaveBeenLastCalledWith(next.start));
    await waitFor(() => expect(useActiveReadingStore.getState().info).toMatchObject({ day: 2, index: 0 }));
  });

  it('Mark read and continue ticks the reading, then opens the next due reading of the day', async () => {
    const { service } = installTestService();
    const e = await service.startPlan('stock:mcheyne');
    const plan = await service.planFor(e);
    const [first, second] = plan.days[0].readings;
    openPlanReading({ enrollmentId: e.id, day: 1, index: 0, reading: first });
    const { vid: v } = ReadingPlans;
    const f = ReadingPlans.splitVid(first.end);
    render(<Chapter ids={[first.end, v(f.book, f.chapter, f.verse + 1)]} />);
    const btn = await screen.findByRole('button', { name: /^Mark read and continue: / });
    expect(await service.dayProgress(e.id, 1)).toEqual([]);
    await userEvent.setup().click(btn);
    await waitFor(async () => expect(await service.dayProgress(e.id, 1)).toEqual([0]));
    await waitFor(() => expect(navigate).toHaveBeenLastCalledWith(second.start));
    await waitFor(() => expect(useActiveReadingStore.getState().info).toMatchObject({ day: 1, index: 1 }));
  });

  it('offers the next passage of the same day on a multi-passage day', async () => {
    const { service } = installTestService();
    const e = await service.startPlan('stock:mcheyne');
    const plan = await service.planFor(e);
    const first = plan.days[0].readings[0];
    openPlanReading({ enrollmentId: e.id, day: 1, index: 0, reading: first });
    await waitFor(() => expect(useActiveReadingStore.getState().info?.next).toMatchObject({ day: 1, index: 1 }));
    expect(useActiveReadingStore.getState().info?.readingCount).toBeGreaterThan(1);
    render(<Chapter ids={[first.start, first.end]} />);
    expect(await screen.findByTestId('reading-plan-start-block')).toHaveTextContent(/^Today's reading/);
  });

  it('one start banner per chapter for a reading that was not opened: Undo once read, close; marking is left to the end banner', async () => {
    const { service } = installTestService();
    const e = await service.startPlan('stock:gospels-30'); // today: Matthew 1-5
    const user = userEvent.setup();
    const { rerender } = render(<Chapter ids={seq(40, 2, 1, 4)} />);
    const banner = await screen.findByTestId('reading-plan-start-block');
    expect(banner).toHaveTextContent(/Matthew 1-5 · chapter 2 of 5/);
    expect(banner.nextElementSibling).toHaveAttribute('data-testid', `v${vid(40, 2, 1)}`);
    expect(within(banner).queryByRole('button', { name: /mark/i })).not.toBeInTheDocument();
    await service.setReadingDone(e.id, 1, 0, true);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await service.dayProgress(e.id, 1)).toEqual([]));
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('reading-plan-start-block')).not.toBeInTheDocument();
    // The chapter it ends in has the same start banner, and the end banner.
    rerender(<Chapter ids={seq(40, 5, 1, 48)} />);
    expect(await screen.findByTestId('reading-plan-end-block')).toBeInTheDocument();
    const last = screen.getByTestId('reading-plan-start-block');
    expect(last).toHaveTextContent(/Matthew 1-5 · chapter 5 of 5/);
    expect(within(last).queryByRole('button', { name: /mark/i })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('reading-plan-end-block')).getByRole('button', { name: /^Mark/ })).toBeInTheDocument();
  });

  it('has the start banner in a middle chapter of a ticked reading that was not opened', async () => {
    const { service } = installTestService();
    const e = await service.startPlan('stock:gospels-30');
    await service.setReadingDone(e.id, 1, 0, true);
    render(<Chapter ids={seq(40, 3, 1, 17)} />);
    const banner = await screen.findByTestId('reading-plan-start-block');
    expect(banner).toHaveTextContent(/Matthew 1-5 · chapter 3 of 5/);
    expect(banner).toHaveTextContent('Marked as read');
  });

  it("goes on from day to day: yesterday's last reading leads to today's, and the next day's has its banner", async () => {
    const { service, setNow } = installTestService(new Date(2026, 9, 1, 12, 0));
    const e = await service.startPlan('stock:gospels-30');
    const { days } = (await service.detail(e.id)).plan;
    await service.setReadingDone(e.id, 1, 0, true);
    setNow(new Date(2026, 9, 2, 12, 0));
    const user = userEvent.setup();
    const { unmount } = render(<Chapter ids={seq(40, 5, 1, 48)} />);
    expect(await screen.findByTestId('reading-plan-start-block')).toHaveTextContent(/^Previous day's reading \(The Gospels in 30 days\): Matthew 1-5/);
    const start = screen.getByTestId('reading-plan-start-block');
    expect(within(start).queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    await user.click(within(start).getByRole('button', { name: "Start today's reading" }));
    expect(navigate).toHaveBeenLastCalledWith(days[1].readings[0].start);
    navigate.mockClear();
    const end = screen.getByTestId('reading-plan-end-block');
    expect(end).toHaveTextContent('Marked as read');
    await user.click(within(end).getByRole('button', { name: /^Next reading: / }));
    expect(navigate).toHaveBeenLastCalledWith(days[1].readings[0].start);
    unmount();
    // Day 3, reached by moving through the text.
    const at = ReadingPlans.splitVid(days[2].readings[0].start);
    render(<Chapter ids={seq(at.book, at.chapter, 1, 5)} />);
    expect(await screen.findByTestId('reading-plan-start-block')).toHaveTextContent(/^Day 3 /);
  });

  it("the next day's reading leads to today's while that is unread, but not once that is done or when it was opened", async () => {
    const { service } = installTestService();
    const e = await service.startPlan('stock:gospels-30');
    const { days } = (await service.detail(e.id)).plan;
    const second = days[1].readings[0];
    const at = ReadingPlans.splitVid(second.start);
    render(<Chapter ids={seq(at.book, at.chapter, 1, 5)} />);
    const banner = await screen.findByTestId('reading-plan-start-block');
    expect(banner).toHaveTextContent(/^Day 2 /);
    await userEvent.setup().click(within(banner).getByRole('button', { name: "Start today's reading" }));
    expect(navigate).toHaveBeenLastCalledWith(days[0].readings[0].start);
    // Opened from the plan.
    openPlanReading({ enrollmentId: e.id, day: 2, index: 0, reading: second });
    await waitFor(() => expect(screen.queryByRole('button', { name: "Start today's reading" })).not.toBeInTheDocument());
    // Not opened, today's done.
    resetActiveReadingForTests();
    expect(await screen.findByRole('button', { name: "Start today's reading" })).toBeInTheDocument();
    await service.setReadingDone(e.id, 1, 0, true);
    await waitFor(() => expect(screen.queryByRole('button', { name: "Start today's reading" })).not.toBeInTheDocument());
    expect(screen.getByTestId('reading-plan-start-block')).toBeInTheDocument();
  });

  it('a read-ahead reading stops at its own day: next never chains into the next day', () => {
    const reading = { start: vid(1, 1, 1), end: vid(1, 1, 5) };
    const info = {
      enrollmentId: 'e', planKey: 'k', planName: 'P', day: 3, index: 0, dayCount: 10, readingCount: 1, reading, done: false,
      next: { day: 4, index: 0, reading },
    } as never;
    expect(readerReadingOf(info)).toMatchObject({ next: null, nextDay: 4 });
    expect(readerReadingOf({ ...(info as object), next: { day: 3, index: 1, reading } } as never).next).toMatchObject({ day: 3, index: 1 });
  });
});
