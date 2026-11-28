import { render, screen, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Sync } from '@bible/core/browser';
import type { AccountsInfo } from '../../../../electron/modules/accounts/types';
import en from '../../../../locales/en/accounts.json';
import { AccountSection } from './AccountSection';
import { tokenFromLink, useAccountsStore } from './useAccountsStore';

const catalog = en as Record<string, string>;
vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, params?: Record<string, unknown>) => {
      let s = catalog[key] ?? key;
      // A minimal ICU plural: `{count, plural, one {..} other {..}}` (the real catalog uses i18next-icu).
      const count = typeof params?.count === 'number' ? params.count : undefined;
      if (count !== undefined) {
        s = s.replace(/\{count, plural, one \{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\} other \{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}\}/, (_m, one: string, other: string) => (count === 1 ? one : other).replace(/#/g, String(count)));
      }
      for (const [k, v] of Object.entries(params ?? {})) if (v !== `{${k}}`) s = s.split(`{${k}}`).join(String(v));
      return s;
    },
  }),
}));
vi.mock('../../stores/useBackupStore', () => ({ useBackupStore: { getState: () => ({ openDialog: vi.fn() }) } }));
vi.mock('@bible/core/browser', async (orig) => {
  const mod = await orig<typeof import('@bible/core/browser')>();
  return { ...mod, Sync: { ...mod.Sync, passwordStrength: async () => ({ score: 4, feedback: [] }) } };
});

const SERVER: Sync.InfoResponse = {
  apiVersion: 1, signupOpen: true, quotaBytes: 1000, minKdf: { m: 1, t: 1 }, minAge: 16,
  escrow: { kid: 'k', pub: 'p' } as never, allowUsernameOnly: true, historyDays: 30,
};
const idle: Sync.SyncStatus = { state: 'idle', accountEmail: 'neo', pending: 0, opaque: 0 };
const ACCOUNT = { emailVerified: false, bytesUsed: 1, quotaBytes: 1000, createdAt: '2026-01-01T00:00:00Z', recordCount: 1, hasUsername: true, hasEmail: false } as Sync.AccountResponse;

function makeInfo(over: Partial<AccountsInfo> = {}): AccountsInfo {
  return {
    settings: { serverUrl: 'https://sync.example.org', askPasswordEachLaunch: false, secretStoreWeak: false, networkAllowed: true, recoveryDismissedAt: null },
    server: SERVER, account: null, email: null, bnWarnings: [], ...over,
  };
}

let state: { status: Sync.SyncStatus; info: AccountsInfo };
type Fn = (...args: unknown[]) => Promise<unknown>;
const api: Record<string, ReturnType<typeof vi.fn<Fn>>> = {};
const methods = ['status', 'info', 'signUp', 'signIn', 'unlock', 'recover', 'signOut', 'changePassword', 'newRecoveryCode', 'devices',
  'revokeDevice', 'syncNow', 'setServerUrl', 'setAskPasswordEachLaunch', 'requestStartOver', 'resendVerification',
  'saveRecoveryCode', 'deleteAccount', 'exportServerData', 'profile', 'addOrChangeEmail', 'resendEmailVerification', 'dismissRecoveryNotice', 'removeEmail', 'setUsername', 'mode',
  'setMode', 'deleteHistory', 'resetMode', 'rotate', 'restoreWithEmailLink', 'startOver', 'getSyncWriting', 'setSyncWriting',
  'confirmDeletes', 'keepMine', 'keepDeleted', 'historyDeleted', 'historyVersions', 'historyActivity', 'historyRestore',
  'historyRestoreVersion', 'historyUndo', 'openBackupsFolder'];
const bridge = {
  invoke: (_ns: string, method: string, ...args: unknown[]) =>
    (api[method] as unknown as Fn)(...args).then(
      (value: unknown) => ({ ok: true, value }),
      (err: Error & { code?: string }) => ({ ok: false, error: { code: err.code ?? 'internal', message: err.message } }),
    ),
  on: () => () => undefined,
};

beforeEach(() => {
  for (const m of methods) api[m] = vi.fn().mockResolvedValue(undefined);
  state = { status: { state: 'signed-out', pending: 0, opaque: 0 }, info: makeInfo() };
  api.status!.mockImplementation(async () => state.status);
  api.info!.mockImplementation(async () => state.info);
  api.devices!.mockResolvedValue([]);
  api.profile!.mockResolvedValue({});
  api.mode!.mockResolvedValue({ mode: 'private', escrowStale: false });
  api.getSyncWriting!.mockResolvedValue({ enabled: false });
  useAccountsStore.setState({
    status: null, info: null, devices: [], busy: false, error: null, pendingRecoveryCode: null,
    profile: null, mode: null, syncWriting: false, noteHistoryId: null, resetFlow: null,
  });
  (window as unknown as { electron: unknown }).electron = { modules: bridge };
});

function signedIn(over: { account?: Partial<Sync.AccountResponse>; status?: Partial<Sync.SyncStatus>; profile?: object } = {}): void {
  state.status = { ...idle, ...over.status };
  state.info = makeInfo({ account: { ...ACCOUNT, ...over.account } });
  api.profile!.mockResolvedValue(over.profile ?? { username: 'neo' });
}

describe('signed out (0235)', () => {
  it('signs in with a username', async () => {
    render(<AccountSection />);
    await userEvent.type(await screen.findByLabelText('Email or username'), 'neo');
    await userEvent.type(screen.getByLabelText('Password'), 'pw one two');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(api.signIn).toHaveBeenCalledWith({ login: 'neo', password: 'pw one two', remember: false });
  });

  it('signs up with a username only and shows "taken" under the field, not as a generic error', async () => {
    api.signUp!.mockRejectedValue(Object.assign(new Error('conflict_username'), { code: 'conflict' }));
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Create an account' }));
    await userEvent.type(await screen.findByLabelText('Username'), 'neo');
    await userEvent.type(screen.getByLabelText('Password'), 'a very long unusual passphrase');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'a very long unusual passphrase');
    for (const b of screen.getAllByRole('checkbox')) if (!(b as HTMLInputElement).disabled && !(b as HTMLInputElement).checked) await userEvent.click(b);
    const create = screen.getByRole('button', { name: 'Create account' });
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    await waitFor(() => expect(api.signUp).toHaveBeenCalled());
    const call = api.signUp!.mock.calls[0]![0] as Record<string, unknown>;
    expect(call.username).toBe('neo');
    expect(call.email === undefined || call.email === '').toBe(true);
    expect(await screen.findByText(catalog['accounts.signUp.usernameTaken']!)).toBeInTheDocument();
    expect(screen.queryByText(catalog['accounts.error.conflict_username']!)).not.toBeInTheDocument();
  });

  it('reset link: checks the pasted link, then restores by email and shows the recovery code', async () => {
    api.resetMode!.mockResolvedValue({ mode: 'recoverable' });
    api.restoreWithEmailLink!.mockResolvedValue({ recoveryCode: 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789' });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'I have a reset link' }));
    await userEvent.type(await screen.findByLabelText(catalog['accounts.reset.field']!), 'https://bible.example.org/reset?token=TOKEN123');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(api.resetMode).toHaveBeenCalledWith({ token: 'TOKEN123' });
    await userEvent.type(await screen.findByLabelText('New password'), 'a very long unusual passphrase');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a very long unusual passphrase');
    const submit = screen.getByRole('button', { name: 'Restore my account' });
    await waitFor(() => expect(submit).toBeEnabled());
    await userEvent.click(submit);
    expect(api.restoreWithEmailLink).toHaveBeenCalledWith({ token: 'TOKEN123', newPassword: 'a very long unusual passphrase', signIn: true });
    expect(await screen.findByText('Save your recovery code')).toBeInTheDocument();
  });

  it('reset link of a private account offers start fresh only', async () => {
    api.resetMode!.mockResolvedValue({ mode: 'private' });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'I have a reset link' }));
    await userEvent.type(await screen.findByLabelText(catalog['accounts.reset.field']!), 'TOKEN123');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(catalog['restore.privateIntro'] ?? catalog['accounts.restore.privateIntro']!)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restore my account' })).not.toBeInTheDocument();
  });

  it('shows an expired link as such', async () => {
    api.resetMode!.mockRejectedValue(Object.assign(new Error('bad_request'), { code: 'invalid_input' }));
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'I have a reset link' }));
    await userEvent.type(await screen.findByLabelText(catalog['accounts.reset.field']!), 'TOKEN123');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(catalog['accounts.reset.invalid']!)).toBeInTheDocument();
  });

  it('tokenFromLink handles URLs, fragments, path segments and bare codes', () => {
    expect(tokenFromLink('https://x.org/reset?token=AB')).toBe('AB');
    expect(tokenFromLink('https://x.org/reset#token=CD')).toBe('CD');
    expect(tokenFromLink('https://x.org/reset/EF')).toBe('EF');
    expect(tokenFromLink('  GH  ')).toBe('GH');
  });
});

describe('signed in (0235)', () => {
  it('a username-only account sees no verify-email gating and its username', async () => {
    signedIn();
    render(<AccountSection />);
    expect(await screen.findByText('neo')).toBeInTheDocument();
    expect(screen.queryByTestId('accounts-unverified')).not.toBeInTheDocument();
  });

  it('an unverified email-only account still sees the banner', async () => {
    signedIn({ account: { hasUsername: false, hasEmail: true }, profile: { email: 'me@example.org' } });
    render(<AccountSection />);
    expect(await screen.findByTestId('accounts-unverified')).toBeInTheDocument();
    expect(screen.getByText('me@example.org')).toBeInTheDocument();
  });

  it('Sync my writing: on needs no password, off asks for it and says what happens', async () => {
    signedIn();
    render(<AccountSection />);
    const label = 'Sync my writing (notes, journal, prayers)';
    // The panel's switch opens the setting; its own switch (the second one) makes the change.
    await userEvent.click(await screen.findByRole('switch', { name: label }));
    await userEvent.click((await screen.findAllByRole('switch', { name: label }))[1]!);
    await waitFor(() => expect(api.setSyncWriting).toHaveBeenCalledWith({ enabled: true }));
    api.getSyncWriting!.mockResolvedValue({ enabled: true });
    await act(async () => { await useAccountsStore.getState().refresh(); }); // allow-getstate: test
    await userEvent.click(await screen.findByRole('switch', { name: label, checked: true }));
    await userEvent.click((await screen.findAllByRole('switch', { name: label }))[1]!);
    expect(await screen.findByText(catalog['accounts.syncWriting.confirmOff']!.replace('{days}', '30'))).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Your password'), 'pw one two');
    await userEvent.click(screen.getByRole('button', { name: 'Turn off and remove from server' }));
    await waitFor(() => expect(api.setSyncWriting).toHaveBeenLastCalledWith({ enabled: false, password: 'pw one two' }));
  });

  it('lists recently deleted items and restores the selection; skipped items are named from the list', async () => {
    signedIn();
    api.historyDeleted!.mockResolvedValue({
      items: [
        { id: 'r1', type: 'user_note', typeLabel: 'user_note', deletedAt: 1_700_000_000_000, summary: 'First note' },
        { id: 'r2', type: 'user_note', typeLabel: 'user_note', deletedAt: 1_700_000_100_000, summary: 'Second note' },
      ],
      more: false, unreadable: 0,
    });
    api.historyRestore!.mockResolvedValue({ restored: 1, deleted: 0, skipped: [{ id: 'r2', reason: 'changed-later' }] });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Recently deleted' }));
    expect(await screen.findByText('First note')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
    await userEvent.click(screen.getByRole('button', { name: /^Restore selected/ }));
    expect(api.historyRestore).toHaveBeenCalledWith({ ids: ['r1', 'r2'], withLinks: true, confirm: true });
    expect((await screen.findAllByText(/Second note/)).length).toBeGreaterThan(0);
    expect(await screen.findByText(new RegExp(catalog['accounts.skip.changed-later']!))).toBeInTheDocument();
  });

  it('Activity shows batches with Undo; a system batch has none', async () => {
    signedIn();
    api.historyActivity!.mockResolvedValue({
      batches: [
        { id: 'b1', at: 1_700_000_000_000, device: 'Laptop', system: false, undoDeletes: 0, items: [{ id: 'r1', type: 'user_note', typeLabel: 'user_note', summary: 'Edited note', op: 'edit', unverified: false }] },
        { id: 'sys', at: 1_700_000_100_000, system: true, undoDeletes: 0, items: [] },
      ],
      more: false, unreadable: 0,
    });
    api.historyUndo!.mockResolvedValue({ restored: 1, deleted: 0, skipped: [] });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Recent activity' }));
    expect(await screen.findByText(/Edited note/)).toBeInTheDocument();
    const undos = screen.getAllByRole('button', { name: 'Undo' });
    expect(undos).toHaveLength(1);
    await userEvent.click(undos[0]!);
    expect(api.historyUndo).toHaveBeenCalledWith({ batchId: 'b1', confirm: true });
  });

  it('note history: the store entry opens versions for a note id and restores one', async () => {
    signedIn();
    api.historyVersions!.mockResolvedValue({
      id: 'REC',
      versions: [
        { id: '9', at: 1_700_000_100_000, device: 'Laptop', deleted: false, text: 'new text', current: true },
        { id: '5', at: 1_700_000_000_000, device: 'Phone', deleted: false, text: 'old text', current: false },
      ],
    });
    api.historyRestoreVersion!.mockResolvedValue({ restored: 1, deleted: 0, skipped: [] });
    render(<AccountSection />);
    await screen.findByText('neo');
    act(() => useAccountsStore.getState().openNoteHistory('note-42')); // allow-getstate: test
    await waitFor(() => expect(api.historyVersions).toHaveBeenCalledWith({ noteId: 'note-42' }));
    const panel = await screen.findByTestId('accounts-note-history');
    await userEvent.click(within(panel).getAllByRole('option')[1]!.querySelector('button')!);
    await userEvent.click(await within(panel).findByRole('button', { name: 'Restore this version' }));
    expect(api.historyRestoreVersion).toHaveBeenCalledWith({ id: 'REC', versionId: '5' });
  });

  it('paused sync: Continue asks first, then confirms; Keep sends keepDeleted / keepMine', async () => {
    signedIn({ status: { paused: { direction: 'send', deletes: 40, byKind: { user_note: 40 } } } });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, continue' }));
    expect(api.confirmDeletes).toHaveBeenCalledWith({ direction: 'send' });
    await userEvent.click(screen.getByRole('button', { name: 'Keep them' }));
    expect(api.keepDeleted).toHaveBeenCalledTimes(1);
  });

  it('paused (receive): "Keep mine" calls keepMine', async () => {
    signedIn({ status: { paused: { direction: 'receive', deletes: 30, byKind: { user_note: 30 } } } });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep mine' }));
    expect(api.keepMine).toHaveBeenCalledTimes(1);
  });

  it('backup_failed warning shows with a button to open the backups folder', async () => {
    signedIn({ status: { warning: { code: 'backup_failed', message: 'backup failed' } } });
    render(<AccountSection />);
    const warn = await screen.findByTestId('accounts-backup-failed');
    await userEvent.click(within(warn).getByRole('button', { name: 'Open backups folder' }));
    expect(api.openBackupsFolder).toHaveBeenCalledTimes(1);
  });

  it('rotateRecommended prompts for the password and then shows the new recovery code', async () => {
    signedIn({ account: { rotateRecommended: true } });
    api.rotate!.mockResolvedValue({ recoveryCode: 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789' });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Create new keys' }));
    await userEvent.type(await screen.findByLabelText(catalog['accounts.rotate.password']!), 'pw one two');
    await userEvent.click(screen.getAllByRole('button', { name: 'Create new keys' }).at(-1)!);
    expect(api.rotate).toHaveBeenCalledWith({ currentPassword: 'pw one two' });
    expect(await screen.findByText('Save your recovery code')).toBeInTheDocument();
  });

  it('identity: sets a username with the password', async () => {
    signedIn({ profile: { email: 'me@example.org' }, account: { hasUsername: false, hasEmail: true, emailVerified: true } });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Email and username' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Choose a username' }));
    await userEvent.type(screen.getByLabelText('New username'), 'neo');
    await userEvent.type(screen.getByLabelText('Current password'), 'pw one two');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.setUsername).toHaveBeenCalledWith({ username: 'neo', password: 'pw one two' }));
  });

  it('identity: Resend for a pending email calls main with no address (review 1 #8)', async () => {
    signedIn({ profile: { username: 'neo', emailPending: 'new@example.org' } });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Email and username' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Resend the link' }));
    await waitFor(() => expect(api.resendEmailVerification).toHaveBeenCalledWith());
    expect(await screen.findByText('Link sent again.')).toBeInTheDocument();
  });

  it('recovery notice: dismissing is saved through main; a saved dismissal hides it (review 1 #7)', async () => {
    signedIn({ account: { lastRecoveryAt: '2026-05-05T10:00:00Z' } });
    const { unmount } = render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(api.dismissRecoveryNotice).toHaveBeenCalledWith({ at: '2026-05-05T10:00:00Z' });
    unmount();
    state.info = makeInfo({ account: { ...ACCOUNT, lastRecoveryAt: '2026-05-05T10:00:00Z' }, settings: { ...makeInfo().settings, recoveryDismissedAt: '2026-05-05T10:00:00Z' } });
    render(<AccountSection />);
    await screen.findByRole('button', { name: 'Email and username' });
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it('mode: going private sends the password and the clear-history choice; a returned code is shown', async () => {
    signedIn({ profile: { email: 'me@example.org' }, account: { hasUsername: true, hasEmail: true, emailVerified: true } });
    api.mode!.mockResolvedValue({ mode: 'recoverable', escrowStale: false });
    api.setMode!.mockResolvedValue({ recoveryCode: 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789' });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Change protection' }));
    await userEvent.click(await screen.findByRole('radio', { name: /Only I can unlock/ }));
    await userEvent.type(screen.getByLabelText('Your password'), 'pw one two');
    await userEvent.click(screen.getByRole('button', { name: 'Change setting' }));
    await waitFor(() => expect(api.setMode).toHaveBeenCalledWith(expect.objectContaining({ mode: 'private', password: 'pw one two' })));
    expect(await screen.findByText('Save your recovery code')).toBeInTheDocument();
  });

  it('delete history asks for the password and calls main', async () => {
    signedIn();
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete history...' }));
    await userEvent.type(await screen.findByLabelText(catalog['accounts.deleteHistory.password']!), 'pw one two');
    await userEvent.click(screen.getByRole('button', { name: 'Delete history' }));
    await waitFor(() => expect(api.deleteHistory).toHaveBeenCalledWith({ password: 'pw one two' }));
    expect(await screen.findByText(catalog['accounts.deleteHistory.done']!)).toBeInTheDocument();
  });

  it('shows how many writing items stay on this device', async () => {
    signedIn({ status: { localOnly: 4 } });
    render(<AccountSection />);
    expect(await screen.findByText('4 items kept on this device only')).toBeInTheDocument();
  });
});

describe('review 2 fixes (desktop)', () => {
  it('#7 counts are pluralised: 1 change, 2 changes', async () => {
    signedIn({ status: { pending: 1, localOnly: 1 } });
    const { unmount } = render(<AccountSection />);
    expect(await screen.findByText('1 change waiting to sync')).toBeInTheDocument();
    expect(screen.getByText('1 item kept on this device only')).toBeInTheDocument();
    unmount();
    signedIn({ status: { pending: 2 } });
    render(<AccountSection />);
    expect(await screen.findByText('2 changes waiting to sync')).toBeInTheDocument();
  });

  it('#7 an unverified account that cannot upload shows a neutral waiting badge, not "Sync problem"', async () => {
    signedIn({ account: { hasUsername: false, hasEmail: true }, profile: { email: 'me@example.org' },
      status: { state: 'error', error: { code: 'email_unverified', message: 'x' } } });
    const { container } = render(<AccountSection />);
    expect((await screen.findAllByText('Waiting for email verification')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Sync problem')).not.toBeInTheDocument();
    expect(container.querySelector('.kth-account__badge--waiting')).not.toBeNull();
    expect(container.querySelector('.kth-account__badge--error')).toBeNull();
  });

  it('#6 a stored wrap with an unverified email reads "Recoverable once your email is verified"', async () => {
    signedIn({ account: { hasUsername: true, hasEmail: true, emailVerified: false }, profile: { username: 'neo', emailPending: 'n@example.org' } });
    api.mode!.mockResolvedValue({ mode: 'recoverable', escrowStale: false, escrowStored: true });
    render(<AccountSection />);
    expect(await screen.findByText('Recoverable once your email is verified')).toBeInTheDocument();
    expect(screen.queryByText('Encrypted, and we can help you recover it')).not.toBeInTheDocument();
  });

  it('#6 removal of the email is blocked only while email recovery really works', async () => {
    signedIn({ account: { hasUsername: true, hasEmail: true, emailVerified: true }, profile: { username: 'neo', email: 'n@example.org' } });
    api.mode!.mockResolvedValue({ mode: 'recoverable', escrowStale: false, escrowStored: true });
    const a = render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Email and username' }));
    expect(await screen.findByRole('button', { name: 'Remove email' })).toBeDisabled();
    a.unmount();
    useAccountsStore.setState({ status: null, info: null, profile: null, mode: null });
    signedIn({ account: { hasUsername: true, hasEmail: true, emailVerified: false }, profile: { username: 'neo', email: 'n@example.org' } });
    render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Email and username' }));
    expect(await screen.findByRole('button', { name: 'Remove email' })).toBeEnabled();
  });

  it('#11 the retention text and the history entry points follow historyDays', async () => {
    signedIn();
    state.info = makeInfo({ account: ACCOUNT, server: { ...SERVER, historyDays: 7 } });
    api.historyDeleted!.mockResolvedValue({ items: [], more: false, unreadable: 0 });
    const { unmount } = render(<AccountSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Recently deleted' }));
    expect(await screen.findByText('Deleted items are kept for 7 days.')).toBeInTheDocument();
    unmount();
    useAccountsStore.setState({ status: null, info: null, profile: null, mode: null });
    state.info = makeInfo({ account: ACCOUNT, server: { ...SERVER, historyDays: 0 } });
    render(<AccountSection />);
    await screen.findByText('neo');
    expect(screen.queryByRole('button', { name: 'Recently deleted' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recent activity' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: catalog['accounts.deleteHistory.button']! })).not.toBeInTheDocument();
  });

  it('nit 04: the current version is marked and Restore is disabled while it is selected', async () => {
    signedIn();
    api.historyVersions!.mockResolvedValue({
      id: 'REC',
      versions: [
        { id: '9', at: 1_700_000_100_000, device: 'Laptop', deleted: false, text: 'new text', current: true },
        { id: '5', at: 1_700_000_000_000, device: 'Phone', deleted: false, text: 'old text', current: false },
      ],
    });
    render(<AccountSection />);
    await screen.findByText('neo');
    act(() => useAccountsStore.getState().openNoteHistory('note-42')); // allow-getstate: test
    const panel = await screen.findByTestId('accounts-note-history');
    expect(within(panel).getByText('Current')).toBeInTheDocument();
    await userEvent.click(within(panel).getAllByRole('option')[0]!.querySelector('button')!);
    expect(within(panel).getByRole('button', { name: 'Restore this version' })).toBeDisabled();
  });
});
