import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReadingPlans } from '@bible/core/browser';
import { enT, enLocalizer } from '../../../testing/enCatalog';
import { installTestService, uninstallTestService } from './testSupport';
import * as appHost from '../../../apps/appHost';
import { useLayoutStore } from '../../../stores/useLayoutStore';
import { resetActiveReadingForTests } from '../useActiveReadingStore';
import ReadingPlanBar, { resetReadingPlanBarForTests } from './ReadingPlanBar';

vi.mock('../../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => enT(k, p), locale: 'en', localizer: enLocalizer }),
}));
vi.mock('../../../services/electronAPI', () => ({ bibleAPI: { getAllBooks: vi.fn().mockResolvedValue([]) } }));

describe('ReadingPlanBar', () => {
  beforeEach(() => { resetReadingPlanBarForTests(); });
  afterEach(() => { uninstallTestService(); resetActiveReadingForTests(); });

  it('shows nothing when there are no plans', async () => {
    installTestService();
    render(<ReadingPlanBar currentBook={40} currentChapter={1} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('reading-plan-bar')).not.toBeInTheDocument();
  });

  it("shows for an overlapping chapter and 'Mark read' ticks it", async () => {
    const { service } = installTestService();
    await service.startPlan('stock:gospels-30');
    render(<ReadingPlanBar currentBook={40} currentChapter={1} />);
    expect(await screen.findByText(/Today's reading \(The Gospels in 30 days\): Matthew 1-5 · chapter 1 of 5/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark read' }));
    const enrollment = (await service.enrollments())[0];
    await waitFor(async () => expect(await service.dayProgress(enrollment.id, 1)).toEqual([0]));
    expect(await screen.findByText('Marked as read')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await service.dayProgress(enrollment.id, 1)).toEqual([]));
  });

  it('stays away in Standard and Reading modes, which have the banner at the start of the chapter', async () => {
    const { service } = installTestService();
    await service.startPlan('stock:gospels-30');
    const { rerender } = render(<ReadingPlanBar currentBook={40} currentChapter={1} displayMode="study" />);
    expect(await screen.findByTestId('reading-plan-bar')).toBeInTheDocument();
    for (const mode of ['standard', 'reading']) {
      rerender(<ReadingPlanBar currentBook={40} currentChapter={1} displayMode={mode} />);
      expect(screen.queryByTestId('reading-plan-bar')).not.toBeInTheDocument();
    }
  });

  it('Reading plans opens the app and ticks nothing', async () => {
    const { service } = installTestService();
    const e = await service.startPlan('stock:gospels-30');
    const open = vi.spyOn(appHost, 'openApp').mockResolvedValue({} as never);
    render(<ReadingPlanBar currentBook={40} currentChapter={1} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Reading plans' }));
    expect(open).toHaveBeenCalledWith('reading-plans');
    expect(await service.dayProgress(e.id, 1)).toEqual([]);
    open.mockRestore();
  });

  it('has no Reading plans button while the plans are on show beside the Bible', async () => {
    const { service } = installTestService();
    await service.startPlan('stock:gospels-30');
    useLayoutStore.setState({
      panels: new Map([['p1', { panelId: 'p1', contentType: 'reading-plans' }]]), dockviewApi: { getPanel: () => ({ api: { isVisible: true } }) },
    } as never);
    render(<ReadingPlanBar currentBook={40} currentChapter={1} />);
    expect(await screen.findByRole('button', { name: 'Mark read' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reading plans' })).not.toBeInTheDocument();
    useLayoutStore.setState({ panels: new Map(), dockviewApi: null });
  });

  it('is hidden for a chapter that is not today\'s reading, and can be dismissed', async () => {
    const { service } = installTestService();
    await service.startPlan('stock:gospels-30');
    const { rerender } = render(<ReadingPlanBar currentBook={43} currentChapter={21} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('reading-plan-bar')).not.toBeInTheDocument();
    rerender(<ReadingPlanBar currentBook={40} currentChapter={1} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('reading-plan-bar')).not.toBeInTheDocument();
  });

  it('is the same in every chapter of a reading, the last one too', async () => {
    const { service } = installTestService();
    await service.startPlan('stock:gospels-30');
    const { rerender } = render(<ReadingPlanBar currentBook={40} currentChapter={2} />);
    expect(await screen.findByText(/Matthew 1-5 · chapter 2 of 5/)).toBeInTheDocument();
    rerender(<ReadingPlanBar currentBook={40} currentChapter={5} />);
    expect(await screen.findByText(/Matthew 1-5 · chapter 5 of 5/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark read' })).toBeInTheDocument();
  });

  it("on the previous day's finished reading, leads to today's", async () => {
    const { service, setNow } = installTestService(new Date(2026, 9, 1, 12, 0));
    const e = await service.startPlan('stock:gospels-30');
    await service.setReadingDone(e.id, 1, 0, true);
    setNow(new Date(2026, 9, 2, 12, 0));
    render(<ReadingPlanBar currentBook={40} currentChapter={5} displayMode="study" />);
    expect(await screen.findByText(/^Previous day's reading .*Matthew 1-5$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Start today's reading" })).toBeInTheDocument();
  });

  it('lists the same readings as the plan store focus (a fixed plan three days behind shows day 1, not today)', async () => {
    const { service, setNow } = installTestService(new Date(2026, 9, 1, 12, 0));
    const e = await service.startPlan('stock:gospels-30', { pacing: 'fixed' });
    setNow(new Date(2026, 9, 4, 12, 0));
    const view = (await service.todayViews())[0];
    const [first] = ReadingPlans.todaysReadings(view);
    expect(first.day).toBe(1);
    const span = ReadingPlans.chapterSpan(first.reading);
    render(<ReadingPlanBar currentBook={span.first.book} currentChapter={span.first.chapter} />);
    expect(await screen.findByTestId('reading-plan-bar')).toHaveTextContent(`chapter 1 of ${span.count}`);
    cleanup();
    // Today's own scheduled day (4) is not on the bar while day 1 is the focus.
    const day4 = ReadingPlans.chapterSpan((await service.detail(e.id)).plan.days[3].readings[0]);
    render(<ReadingPlanBar currentBook={day4.last.book} currentChapter={day4.last.chapter} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('reading-plan-bar')).not.toBeInTheDocument();
  });
});
