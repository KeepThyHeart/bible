/** Review 2 screens: the backups list, history entry points hidden at historyDays 0, the retention text, neutral waiting status. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import type { UserDbRequest } from '../../userdb/protocol';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p && 'count' in p ? `${key}#${String(p.count)}` : key),
  }),
}));

import { AccountStore } from './accountStore';
import type { AccountsTransport } from './accountStore';
import { SignedInView, AccountScreen } from './AccountScreens';

const IDLE = { state: 'idle', pending: 0, opaque: 0, accountEmail: 'a@b.c' } as const;
const BACKUPS = [
  { name: 'kth-daily-1700000000000.zip', kind: 'daily', at: 1700000000000, size: 2048 },
  { name: 'kth-event-1700000100000.zip', kind: 'event', at: 1700000100000, size: 3 * 1048576 },
];

function make(o: { historyDays?: number; status?: object; verified?: boolean } = {}) {
  const requests: UserDbRequest[] = [];
  const transport: AccountsTransport = {
    async request(req) {
      requests.push(req);
      if (req.op !== 'sync') return null;
      if (req.action === 'configure' || req.action === 'status') return { ...IDLE, ...o.status };
      if (req.action === 'backups') return req.method === 'list' ? BACKUPS : new Uint8Array([9]);
      if (req.action === 'engine') return false;
      if (req.action === 'account') return req.method === 'mode' ? { mode: 'private', escrowStale: false } : { email: 'a@b.c' };
      if (req.action === 'api') {
        if (req.method === 'info') return { apiVersion: 1, signupOpen: true, quotaBytes: 1, minKdf: { m: 1, t: 1 }, minAge: 13, historyDays: o.historyDays ?? 30 };
        if (req.method === 'account') return { emailVerified: o.verified ?? true, bytesUsed: 1, quotaBytes: 10, createdAt: '', recordCount: 0, hasEmail: true };
        if (req.method === 'devices') return { devices: [] };
      }
      return null;
    },
    onEvent: () => () => undefined,
  };
  const saved: Array<{ name: string; bytes: Uint8Array }> = [];
  const store = new AccountStore({ connect: async () => transport, baseUrl: 'http://x', storage: { getItem: () => null, setItem: () => undefined }, saveBytes: (name, _m, bytes) => { saved.push({ name, bytes }); } });
  return { store, requests, saved };
}

beforeEach(() => { vi.clearAllMocks(); });

describe('signed-in screen', () => {
  it('lists the backups on this device and downloads one on click', async () => {
    const { store, requests, saved } = make();
    await store.start();
    await store.loadAccount();
    render(<SignedInView store={store} />);
    expect(await screen.findByText('accounts.backups.title')).toBeTruthy();
    expect(screen.getByText('accounts.backups.daily')).toBeTruthy();
    expect(screen.getByText('accounts.backups.event')).toBeTruthy();
    expect(requests.some((r) => r.op === 'sync' && r.action === 'backups' && r.method === 'read')).toBe(false);   // no bytes until Download
    fireEvent.click(screen.getAllByText('accounts.backups.download')[1]);
    await waitFor(() => expect(saved).toEqual([{ name: BACKUPS[1].name, bytes: new Uint8Array([9]) }]));
  });

  it('shows Recently deleted, Activity and Delete history only when the server keeps history', async () => {
    const on = make({ historyDays: 30 });
    await on.store.start(); await on.store.loadAccount();
    const a = render(<SignedInView store={on.store} />);
    expect(a.queryByText('accounts.accountPanel.recentlyDeleted')).toBeTruthy();
    expect(a.queryByText('accounts.accountPanel.activity')).toBeTruthy();
    expect(a.queryByText('accounts.deleteHistory.link')).toBeTruthy();
    a.unmount();
    const off = make({ historyDays: 0 });
    await off.store.start(); await off.store.loadAccount();
    const b = render(<SignedInView store={off.store} />);
    expect(b.queryByText('accounts.accountPanel.recentlyDeleted')).toBeNull();
    expect(b.queryByText('accounts.accountPanel.activity')).toBeNull();
    expect(b.queryByText('accounts.deleteHistory.link')).toBeNull();
  });

  it('an unverified email-only account waits quietly: neutral badge, no red error line', async () => {
    const { store } = make({ status: { state: 'error', pending: 1, error: { code: 'email_unverified', message: 'x' } } });
    await store.start();
    store['onStatus']({ ...IDLE, state: 'error', pending: 1, error: { code: 'email_unverified', message: 'x' } } as never);
    await store.loadAccount();
    const { container } = render(<SignedInView store={store} />);
    expect(container.querySelector('.kth-account__badge--waiting')).not.toBeNull();
    expect(container.querySelector('.kth-account__badge--error')).toBeNull();
    expect(screen.queryByText('accounts.error.email_unverified')).toBeNull();
    // the pending count goes through the plural key
    expect(screen.getByText('accounts.accountPanel.pendingCount#1')).toBeTruthy();
  });
});

describe('Recently deleted retention', () => {
  it('is filled from info.historyDays', async () => {
    const { store } = make({ historyDays: 7 });
    await store.start();
    await store.loadInfo();
    store['set']({ deleted: [] });
    render(<AccountScreen dialog="trash" store={store} />);
    expect(await screen.findByText('accounts.recentlyDeleted.introDays#7')).toBeTruthy();
  });
});

describe('note History entry', () => {
  it('is hidden when the server keeps no history (historyDays 0), shown otherwise', async () => {
    const { noteHistory } = await import('./noteHistoryEntry');
    let enabled = true;
    noteHistory.set({ signedIn: () => true, historyEnabled: () => enabled, open: () => undefined, subscribe: () => () => undefined });
    expect(noteHistory.available()).toBe(true);
    enabled = false;
    expect(noteHistory.available()).toBe(false);
    noteHistory.set(null);
  });
});
