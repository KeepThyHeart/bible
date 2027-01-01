import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getBookName, ReadingPlans } from '@bible/core/browser';
import { enT, enLocalizer } from '../../../testing/enCatalog';
import { installTestService, uninstallTestService } from './testSupport';
import ReadingPlanDetail from './ReadingPlanDetail';
import { phoneLinkFor } from './phoneLink';
import type { ReadingPlanLabelSet } from './useReadingPlanLabels';

const h = vi.hoisted(() => ({ web: 'https://bible.example.org' as string | undefined, copy: vi.fn(async (_text: string) => true) }));
vi.mock('../../../config/appConfig', async (original) => ({ ...(await original<object>()), getWebAppUrl: () => h.web }));
vi.mock('../../../services/verseCopyService', async (original) => ({ ...(await original<object>()), copyToClipboard: h.copy }));
vi.mock('../../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => enT(k, p), locale: 'en', localizer: enLocalizer }),
}));
vi.mock('../../../services/electronAPI', () => ({ bibleAPI: { getAllBooks: vi.fn().mockResolvedValue([]) } }));
vi.mock('../../../stores/crossStoreBridge', () => ({ navigateToVerseInPrimary: vi.fn() }));
vi.mock('../../../apps/appHost', async (original) => ({ ...(await original<object>()), openApp: vi.fn().mockResolvedValue(undefined) }));

const labels = {
  formatReading: (r: ReadingPlans.Reading) => ReadingPlans.formatReading(r, getBookName),
  bookName: () => '', trackName: (_id: string, f?: string) => f ?? '', formatDate: (iso: string) => iso,
  localizePlanName: (_k: string, f: string) => f, weekdayNames: [],
} as unknown as ReadingPlanLabelSet;
const { vid } = ReadingPlans;
const onError = vi.fn();

/** Reads a QR code back (byte mode, level M, versions 1-10), sharing nothing with the encoder. Returns its text. */
function readQr(svg: string): string {
  const size = Number(/viewBox="0 0 (\d+)/.exec(svg)![1]) - 8;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (const m of svg.matchAll(/M(\d+) (\d+)h(\d+)v1/g)) for (let i = 0; i < Number(m[3]); i++) dark[Number(m[2]) - 4][Number(m[1]) - 4 + i] = true;
  const version = (size - 17) / 4;
  const centres = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]][version - 1];
  const inAlignment = (r: number, c: number) => centres.some((y) => centres.some((x) => {
    const onFinder = (y === 6 && x === 6) || (y === 6 && x === size - 7) || (y === size - 7 && x === 6);
    return !onFinder && Math.abs(r - y) <= 2 && Math.abs(c - x) <= 2;
  }));
  const isFunction = (r: number, c: number) => (r < 9 && c < 9) || (r < 9 && c >= size - 8) || (r >= size - 8 && c < 9) || r === 6 || c === 6
    || inAlignment(r, c) || (version >= 7 && ((r < 6 && c >= size - 11) || (c < 6 && r >= size - 11)));
  // The mask: format bits 12-10 (row 8, columns 2-4), under the fixed XOR 101010000010010.
  const mask = [2, 3, 4].reduce((n, c) => n * 2 + Number(dark[8][c]), 0) ^ 0b101;
  const flip = (r: number, c: number) => [
    (r + c) % 2, r % 2, c % 3, (r + c) % 3, (Math.floor(r / 2) + Math.floor(c / 3)) % 2, ((r * c) % 2) + ((r * c) % 3),
    (((r * c) % 2) + ((r * c) % 3)) % 2, (((r + c) % 2) + ((r * c) % 3)) % 2,
  ][mask] === 0;
  const bits: number[] = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) if (!isFunction(r, c)) bits.push(Number(dark[r][c] !== flip(r, c)));
    }
  }
  const words = Array.from({ length: bits.length >> 3 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));
  const blocks = [[16], [28], [44], [32, 32], [43, 43], [27, 27, 27, 27], [31, 31, 31, 31], [38, 38, 39, 39], [36, 36, 36, 37, 37], [43, 43, 43, 43, 44]][version - 1];
  const data: number[][] = blocks.map(() => []);
  let at = 0;
  for (let i = 0; i < Math.max(...blocks); i++) blocks.forEach((length, b) => { if (i < length) data[b].push(words[at++]); });
  const stream = data.flat().map((w) => w.toString(2).padStart(8, '0')).join('');
  expect(stream.slice(0, 4)).toBe('0100'); // byte mode
  const countBits = version < 10 ? 8 : 16;
  const length = parseInt(stream.slice(4, 4 + countBits), 2);
  const bytes = Array.from({ length }, (_, i) => parseInt(stream.slice(4 + countBits + i * 8, 12 + countBits + i * 8), 2));
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const shownCode = () => readQr(decodeURIComponent(screen.getByTestId('phone-qr').getAttribute('src')!.split(',')[1]));
const parsed = (url: string) => ReadingPlans.parsePlanRoute(url.split('#/@plans/')[1]);
const show = (id: string) => render(<ReadingPlanDetail enrollmentId={id} labels={labels} displayName={(_k, f) => f} onBack={vi.fn()} onOpenSettings={vi.fn()} onError={onError} />);
const openDialog = async () => { await userEvent.click(await screen.findByRole('button', { name: 'Listen on phone' })); return screen.findByTestId('listen-on-phone'); };

async function customPlan(days: number, readings = 2) {
  const { service, setNow } = installTestService();
  const plan = await service.savePlan({
    name: 'Mine', days: Array.from({ length: days }, (_, d) => ({ readings: Array.from({ length: readings }, (_x, i) => ({ start: vid(19, 1 + ((d + i) % 150), 1), end: vid(19, 1 + ((d + i) % 150), 2) })) })),
  });
  return { service, setNow, e: await service.startPlan(plan.key) };
}

beforeEach(() => { h.web = 'https://bible.example.org'; h.copy.mockClear().mockResolvedValue(true); onError.mockClear(); });
afterEach(() => uninstallTestService());

describe('Listen on phone', () => {
  it('a ready-made plan: the code, read back, is the link that is copied, and opens the plan at its day', async () => {
    const { service } = installTestService();
    const e = await service.startPlan('stock:mcheyne');
    await service.setDaysDoneThrough(e.id, 11, true);
    show(e.id);
    await openDialog();
    expect(screen.getByTestId('phone-includes')).toHaveTextContent('Opens at day 12. Includes the whole plan.');
    await userEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
    const url = h.copy.mock.calls[0][0];
    expect(shownCode()).toBe(url);
    expect(url.startsWith('https://bible.example.org/#/@plans/s/mcheyne/')).toBe(true);
    expect(parsed(url)).toMatchObject({ kind: 'stock', id: 'mcheyne', day: 12 });
  });

  it('an own plan: says which days fit, and the code carries exactly those', async () => {
    const { service, e } = await customPlan(40);
    await service.setDaysDoneThrough(e.id, 11, true);
    show(e.id);
    await openDialog();
    const link = parsed(shownCode());
    if (link?.kind !== 'custom') throw new Error('expected a custom link');
    const last = link.firstDay + link.days.length - 1;
    expect(link).toMatchObject({ name: 'Mine', firstDay: 12, dayCount: 40 });
    expect(last).toBeGreaterThan(12);
    expect(screen.getByTestId('phone-includes')).toHaveTextContent(`Includes days 12-${last}`);
    expect(screen.getByText('For later days, scan a new code then.')).toBeInTheDocument();
  });

  it('marks through the day given, and the code moves on with the plan', async () => {
    const { service, e } = await customPlan(40);
    show(e.id);
    await openDialog();
    const box = screen.getByRole('spinbutton');
    expect(box).toHaveValue(1);
    const markButton = screen.getByRole('button', { name: 'Mark as read' });
    for (const bad of ['', '0', '41', '1.5']) { fireEvent.change(box, { target: { value: bad } }); expect(markButton).toBeDisabled(); }
    fireEvent.change(box, { target: { value: '5' } });
    await userEvent.click(markButton);
    expect(await screen.findByText('Read through day 5')).toBeInTheDocument();
    expect(await service.dayProgress(e.id, 5)).toEqual([0, 1]);
    expect(await service.dayProgress(e.id, 6)).toEqual([]);
    await waitFor(() => expect(parsed(shownCode())).toMatchObject({ day: 6 }));
    expect(box).toHaveValue(5);
  });

  it('marking the last day still says so, although the plan is then finished', async () => {
    const { e } = await customPlan(3);
    show(e.id);
    await openDialog();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } });
    await userEvent.click(screen.getByRole('button', { name: 'Mark as read' }));
    expect(await screen.findByText('Read through day 3')).toBeInTheDocument();
  });

  it("goes on with the next day once today's has been read", async () => {
    const { service, e } = await customPlan(5);
    for (const reading of [0, 1]) await service.setReadingDone(e.id, 1, reading, true);
    expect(phoneLinkFor(await service.detail(e.id), 'Mine', service.today())).toMatchObject({ day: 2, link: { link: { day: 2 } } });
  });

  it('says nothing was marked when it failed', async () => {
    const { service, e } = await customPlan(5);
    vi.spyOn(service, 'setDaysDoneThrough').mockRejectedValue(new Error('disk full'));
    show(e.id);
    await openDialog();
    await userEvent.click(screen.getByRole('button', { name: 'Mark as read' }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith('disk full'));
    expect(screen.queryByText(/^Read through day/)).not.toBeInTheDocument();
  });

  it('a day too long for a code is explained, and days can still be marked', async () => {
    const { e } = await customPlan(2, 49);
    show(e.id);
    await openDialog();
    expect(screen.getByRole('alert')).toHaveTextContent('Day 1 has too many readings to fit in a code.');
    expect(screen.queryByTestId('phone-qr')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark as read' })).toBeEnabled();
  });

  it('is not offered by a build without a web app, or for a finished plan', async () => {
    const { service, e } = await customPlan(2);
    h.web = undefined;
    const first = show(e.id);
    await screen.findByTestId('reading-plan-detail');
    expect(screen.queryByRole('button', { name: 'Listen on phone' })).not.toBeInTheDocument();
    first.unmount();
    h.web = 'https://bible.example.org';
    await service.setDaysDoneThrough(e.id, 2, true);
    show(e.id);
    await screen.findByTestId('reading-plan-detail');
    expect(screen.queryByRole('button', { name: 'Listen on phone' })).not.toBeInTheDocument();
  });
});

describe('the day a dated plan is on', () => {
  // 1 October 2026 is a Thursday; the plan is read on weekdays.
  async function dated() {
    const { service, setNow } = installTestService();
    const e = await service.startPlan('stock:mcheyne', { pacing: 'fixed', readingDays: [1, 2, 3, 4, 5], startDate: '2026-10-01' });
    const at = async (day: number) => {
      setNow(new Date(2026, 9, day, 12, 0));
      const found = phoneLinkFor(await service.detail(e.id), 'Mine', service.today());
      const link = found?.link?.link;
      return link && { day: link.day, today: link.today };
    };
    return { service, e, at };
  }
  it('is sent beside the day to go on from when the reader is behind', async () => {
    const { at } = await dated();
    expect(await at(6)).toEqual({ day: 1, today: 4 });
  });
  it('on a rest day is the last reading day, so the phone does not run a day ahead', async () => {
    const { service, e, at } = await dated();
    await service.setDaysDoneThrough(e.id, 2, true);
    expect(await at(3)).toEqual({ day: 3, today: 2 });
  });
});
