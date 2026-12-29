import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReadingPlans } from '@bible/core/browser';
import { parseListenLink } from '@bible/audio';
import { enT, enLocalizer } from '../../testing/enCatalog';
import { qrSvg } from '../../../../../web/src/modules/present/lib/qr';
import { decodeQrSvg } from './qrTestDecoder';
import { installTestService, uninstallTestService } from './ReadingPlans/testSupport';
import { usePreferencesStore } from '../../stores/usePreferencesStore';

vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => enT(k, p), locale: 'en', localizer: enLocalizer }),
}));
let accountsUrl = '';
vi.mock('./readingPlansAPI', async (orig) => ({
  ...(await orig<typeof import('./readingPlansAPI')>()),
  listenAddressFromAccounts: async () => accountsUrl,
  makeQrSvg: async (text: string) => qrSvg(text),
}));

import ListenQrDialog from './ListenQrDialog';

async function todayView(planKey = 'stock:gospels-30') {
  const { service } = installTestService();
  await service.startPlan(planKey);
  return (await service.todayViews())[0];
}

let fetchSpy: ReturnType<typeof vi.fn>;
let xhrSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  accountsUrl = '';
  usePreferencesStore.setState({ readingPlanListenWebUrl: '' });
  fetchSpy = vi.fn(() => { throw new Error('no network expected'); });
  xhrSpy = vi.fn(() => { throw new Error('no network expected'); });
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubGlobal('XMLHttpRequest', xhrSpy);
});
afterEach(() => { uninstallTestService(); vi.unstubAllGlobals(); });

describe('ListenQrDialog', () => {
  it('shows a code that decodes to the link, and makes no network request', async () => {
    const view = await todayView();
    usePreferencesStore.setState({ readingPlanListenWebUrl: 'https://bible.example.org' });
    render(<ListenQrDialog open onClose={() => undefined} view={view} translation="KJV" />);
    const img = await screen.findByTestId('listen-qr-image');
    const link = screen.getByTestId('listen-qr-link').textContent!;
    const svg = decodeURIComponent((img as HTMLImageElement).src.replace(/^data:image\/svg\+xml;utf8,/, ''));
    expect(decodeQrSvg(svg)).toBe(link);
    expect(link.startsWith('https://bible.example.org/#/@listen/1/KJV/')).toBe(true);
    const parsed = parseListenLink(link.slice(link.indexOf('#')))!;
    expect(parsed.plan).toBe('gospels-30');
    expect(parsed.day).toBe(1);
    expect(parsed.passages.length).toBeGreaterThan(0);
    expect(screen.getByText(/Your progress is not saved/)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
  });

  it('falls back to the accounts server address', async () => {
    const view = await todayView();
    accountsUrl = 'https://accounts.example.org';
    render(<ListenQrDialog open onClose={() => undefined} view={view} translation="KJV" />);
    await waitFor(() => expect(screen.getByTestId('listen-qr-link').textContent).toContain('https://accounts.example.org/#/@listen/1/KJV/'));
  });

  it('with no address explains, shows no code, and Save stores a valid address', async () => {
    const view = await todayView();
    const user = userEvent.setup();
    render(<ListenQrDialog open onClose={() => undefined} view={view} translation="KJV" />);
    expect(await screen.findByTestId('listen-qr-noaddress')).toBeInTheDocument();
    expect(screen.queryByTestId('listen-qr-image')).toBeNull();
    expect(screen.queryByTestId('listen-qr-link')).toBeNull();
    await user.type(screen.getByLabelText('Web app address'), 'http://example.org');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a full address that starts with https://');
    await user.clear(screen.getByLabelText('Web app address'));
    await user.type(screen.getByLabelText('Web app address'), 'https://bible.example.org');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(usePreferencesStore.getState().readingPlanListenWebUrl).toBe('https://bible.example.org');
    expect(await screen.findByTestId('listen-qr-image')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('warns about a loopback address', async () => {
    const view = await todayView();
    usePreferencesStore.setState({ readingPlanListenWebUrl: 'http://localhost:3000' });
    render(<ListenQrDialog open onClose={() => undefined} view={view} translation="KJV" />);
    expect(await screen.findByText(/only works on this computer/)).toBeInTheDocument();
  });

  it('too long for a code: shows the message and the link with Copy, and no image', async () => {
    const view = await todayView();
    usePreferencesStore.setState({ readingPlanListenWebUrl: `https://${'a'.repeat(60)}.example.org/${'path/'.repeat(25)}` });
    render(<ListenQrDialog open onClose={() => undefined} view={view} translation="KJV" />);
    expect(await screen.findByText(/too long for a code/)).toBeInTheDocument();
    expect(screen.getByTestId('listen-qr-link')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(screen.queryByTestId('listen-qr-image')).toBeNull();
  });

  it('Copy puts the link on the clipboard and shows Copied', async () => {
    const view = await todayView();
    const user = userEvent.setup();
    usePreferencesStore.setState({ readingPlanListenWebUrl: 'https://bible.example.org' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<ListenQrDialog open onClose={() => undefined} view={view} translation="KJV" />);
    await screen.findByTestId('listen-qr-image');
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith(screen.getByTestId('listen-qr-link').textContent);
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });
});

describe('listenAddress helpers', () => {
  it('strips the stock prefix and version, and ignores user plans', async () => {
    const { stockPlanId } = await import('./listenAddress');
    expect(stockPlanId('stock:gospels-30@2')).toBe('gospels-30');
    expect(stockPlanId('user:abc')).toBeUndefined();
    expect(ReadingPlans.stockPlanIds()).toContain('gospels-30');
  });
});
