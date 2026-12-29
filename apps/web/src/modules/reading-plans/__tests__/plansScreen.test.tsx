/** The plans screen at phone width: empty, add a stock plan, tick; and the question after listening (nothing is ticked without it). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReadingPlans, UserData } from '@bible/core/browser';
import { PendingListenStore, PENDING_LISTEN_KEY } from '@bible/audio';
import type { PendingListen } from '@bible/audio';
import { PlansScreen } from '../ReadingPlansApp';
import { translatorFor } from '../rpT';
import { resetListenForTests } from '../listen';
import { resetWebPlansForTests } from '../webPlanService';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en', resolvedLanguage: 'en' } }),
}));

const english = JSON.parse(readFileSync(resolve(__dirname, '../../../../../desktop/locales/en/readingPlans.json'), 'utf8')) as Record<string, string>;
const t = translatorFor({}, english, 'en');

function makeService() {
  const db = new UserData.MemoryUserDb();
  let n = 0;
  return new ReadingPlans.ReadingPlanService(new ReadingPlans.UserDataReadingPlanStore(db.items), { newId: () => `id${++n}` });
}

const pendingFor = (enrollmentId: string, over: Partial<PendingListen> = {}): PendingListen => ({
  v: 1, enrollmentId, planName: "M'Cheyne", day: 1, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(),
  readings: [{ reading: 0, label: 'Matthew 1-2', heard: true }, { reading: 1, label: 'Matthew 3', heard: false }],
  ...over,
});

beforeEach(() => { localStorage.clear(); resetListenForTests(); resetWebPlansForTests(); });
afterEach(() => cleanup());

const mount = (service: ReadingPlans.ReadingPlanService) => render(<PlansScreen t={t} locale="en" service={service} />);

describe('reading plans screen', () => {
  it('shows the empty state with a way to add a plan', async () => {
    mount(makeService());
    expect(await screen.findByTestId('reading-plans-empty')).toBeTruthy();
    expect(screen.getByText(english['readingPlans.empty.title'])).toBeTruthy();
  });

  it('adds a stock plan from the library, shows today, and ticks a reading', async () => {
    const service = makeService();
    mount(service);
    fireEvent.click(await screen.findByText(/\+ Add reading plan/));
    fireEvent.click(await screen.findByLabelText("Start Reading Plan: M'Cheyne"));
    fireEvent.click(await screen.findByTestId('rp-start'));
    const card = await screen.findByRole('region', { name: "M'Cheyne" });
    expect(card).toBeTruthy();
    const boxes = await screen.findAllByRole('checkbox');
    fireEvent.click(boxes[0]);
    await waitFor(async () => {
      const [e] = await service.enrollments();
      expect(await service.dayProgress(e.id, 1)).toContain(0);
    });
  });

  it('shows no Listen button while audio is off', async () => {
    const service = makeService();
    await service.startPlan('stock:mcheyne');
    mount(service);
    await screen.findByRole('region', { name: "M'Cheyne" });
    expect(screen.queryByText("Listen to today's reading")).toBeNull();
  });
});

describe('the question after listening', () => {
  async function withPending(over: Partial<PendingListen> = {}) {
    const service = makeService();
    const e = await service.startPlan('stock:mcheyne');
    new PendingListenStore(localStorage).save(pendingFor(e.id, over));
    return { service, e };
  }

  it('asks, with heard readings selected, and ticks nothing until confirmed', async () => {
    const { service, e } = await withPending();
    mount(service);
    expect(await screen.findByTestId('rp-listen-confirm')).toBeTruthy();
    const boxes = screen.getByTestId('rp-listen-confirm').querySelectorAll('input[type=checkbox]');
    expect((boxes[0] as HTMLInputElement).checked).toBe(true);
    expect((boxes[1] as HTMLInputElement).checked).toBe(false);
    expect(await service.dayProgress(e.id, 1)).toEqual([]);
    expect(localStorage.getItem(PENDING_LISTEN_KEY)).not.toBeNull();
  });

  it('Mark as done ticks the chosen readings as audio and forgets the record', async () => {
    const { service, e } = await withPending();
    mount(service);
    fireEvent.click(await screen.findByText('Mark as done'));
    await waitFor(() => expect(screen.queryByTestId('rp-listen-confirm')).toBeNull());
    expect(await service.dayProgress(e.id, 1)).toEqual([0]);
    expect((await service.completions(e.id)).map((c) => c.via)).toEqual(['audio']);
    expect(localStorage.getItem(PENDING_LISTEN_KEY)).toBeNull();
  });

  it('Not now forgets the record and ticks nothing', async () => {
    const { service, e } = await withPending();
    mount(service);
    fireEvent.click(await screen.findByText('Not now'));
    await waitFor(() => expect(screen.queryByTestId('rp-listen-confirm')).toBeNull());
    expect(await service.dayProgress(e.id, 1)).toEqual([]);
    expect(localStorage.getItem(PENDING_LISTEN_KEY)).toBeNull();
  });

  it('a failed save says so and keeps the record', async () => {
    const { service, e } = await withPending();
    vi.spyOn(service, 'setReadingsDone').mockRejectedValue(new Error('disk'));
    mount(service);
    fireEvent.click(await screen.findByText('Mark as done'));
    expect(await screen.findByText(english['readingPlans.listen.confirm.failed'])).toBeTruthy();
    expect(screen.getByTestId('rp-listen-confirm')).toBeTruthy();
    expect(localStorage.getItem(PENDING_LISTEN_KEY)).not.toBeNull();
    expect(await service.dayProgress(e.id, 1)).toEqual([]);
  });

  it('drops readings already ticked elsewhere, and asks nothing when none are left', async () => {
    const { service, e } = await withPending();
    await service.setReadingsDone(e.id, 1, [0, 1]);
    mount(service);
    await screen.findByRole('region', { name: "M'Cheyne" });
    await waitFor(() => expect(localStorage.getItem(PENDING_LISTEN_KEY)).toBeNull());
    expect(screen.queryByTestId('rp-listen-confirm')).toBeNull();
  });

  it('asks nothing when no reading was heard and the list did not finish', async () => {
    const { service } = await withPending({ endedAt: undefined, readings: [{ reading: 0, label: 'Matthew 1-2', heard: false }] });
    mount(service);
    await screen.findByRole('region', { name: "M'Cheyne" });
    expect(screen.queryByTestId('rp-listen-confirm')).toBeNull();
  });
});
