import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccountPanel, Activity, ConfirmDeletesDialog, IdentityPanel, ItemHistory, ModeSetting, RecentlyDeleted, RestoreForm,
  SignUpForm, SyncPausedBanner, SyncWritingSetting, diffLines,
} from './index';
import type { ActivityBatch, PasswordStrength } from './types';
import { normaliseUsername } from './util';

const strong = async (): Promise<PasswordStrength> => ({ score: 4, feedback: [] });
const ok = async () => undefined;
const apply = (a: string, ops: ReturnType<typeof diffLines>) => ops.filter((o) => o.op !== 'add').map((o) => o.text).join('\n') === a;

describe('diffLines', () => {
  it('handles identical, empty and whole-replace inputs', () => {
    expect(diffLines('a\nb', 'a\nb').every((o) => o.op === 'same')).toBe(true);
    expect(diffLines('', 'x')).toEqual([{ op: 'add', text: 'x' }]);
    expect(diffLines('x', '')).toEqual([{ op: 'del', text: 'x' }]);
    expect(diffLines('', '')).toEqual([]);
  });
  it('finds the minimal line changes', () => {
    const a = 'one\ntwo\nthree\nfour';
    const b = 'one\n2\nthree\nfour\nfive';
    const ops = diffLines(a, b);
    expect(ops).toEqual([
      { op: 'same', text: 'one' }, { op: 'del', text: 'two' }, { op: 'add', text: '2' },
      { op: 'same', text: 'three' }, { op: 'same', text: 'four' }, { op: 'add', text: 'five' },
    ]);
    expect(apply(a, ops)).toBe(true);
    expect(ops.filter((o) => o.op !== 'del').map((o) => o.text).join('\n')).toBe(b);
  });
  it('handles interleaved changes via LCS', () => {
    const ops = diffLines('a\nb\nc\nd\ne', 'b\nx\nd\ny');
    expect(ops.filter((o) => o.op !== 'add').map((o) => o.text).join('\n')).toBe('a\nb\nc\nd\ne');
    expect(ops.filter((o) => o.op !== 'del').map((o) => o.text).join('\n')).toBe('b\nx\nd\ny');
    expect(ops.filter((o) => o.op === 'same').map((o) => o.text)).toEqual(['b', 'd']);
  });
  it('falls back to a whole replace beyond 2000 lines', () => {
    const big = Array.from({ length: 2001 }, (_, i) => `l${i}`).join('\n');
    const ops = diffLines(big, `${big}\nz`);
    expect(ops.some((o) => o.op === 'same')).toBe(false);
    expect(ops.filter((o) => o.op === 'del')).toHaveLength(2001);
    expect(ops.filter((o) => o.op === 'add')).toHaveLength(2002);
    const t0 = diffLines(Array.from({ length: 2000 }, (_, i) => `a${i}`).join('\n'), Array.from({ length: 2000 }, (_, i) => `b${i}`).join('\n'));
    expect(t0).toHaveLength(4000);
  });
});

describe('normaliseUsername', () => {
  it('applies NFKC + lower-case and the rule', () => {
    expect(normaliseUsername(' Bob.Smith ')).toBe('bob.smith');
    expect(normaliseUsername('ＡＢＣ')).toBe('abc');
    expect(normaliseUsername('ab')).toBeNull();
    expect(normaliseUsername('-abc')).toBeNull();
    expect(normaliseUsername('a b c')).toBeNull();
    expect(normaliseUsername('é'.repeat(5))).toBeNull();
  });
});

describe('SignUpForm (accounts v2)', () => {
  async function consent(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByLabelText(/I agree to the Terms/));
    await user.click(screen.getByLabelText('I am at least 13 years old.'));
  }
  async function passwords(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText('Password'), 'correct horse');
    await user.type(screen.getByLabelText('Confirm password'), 'correct horse');
    await screen.findByText('Strong');
  }

  it('signs up with a username only: private is forced and locked, syncWriting defaults off', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(ok);
    render(<SignUpForm onSubmit={onSubmit} checkStrength={strong} minAge={13} />);
    const priv = screen.getByLabelText('Only I can unlock my data');
    expect(priv).toBeChecked();
    expect(priv).toBeDisabled();
    expect(screen.getByLabelText('Sync my writing (notes, journal, prayers)')).not.toBeChecked();
    await passwords(user); await consent(user);
    const submit = screen.getByRole('button', { name: 'Create account' });
    expect(submit).toBeDisabled(); // no identity yet
    await user.type(screen.getByLabelText('Username'), 'Bad Name');
    expect(screen.getByText(/Use 3 to 32 characters/)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await user.clear(screen.getByLabelText('Username'));
    await user.type(screen.getByLabelText('Username'), 'Pilgrim_1');
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(onSubmit).toHaveBeenCalledWith({ username: 'pilgrim_1', password: 'correct horse', consentTerms: true, ageConfirmed: true, private: true, syncWriting: false });
    expect((onSubmit.mock.calls as unknown as Array<[object]>)[0][0]).not.toHaveProperty('email');
  });

  it('with an email, private is optional and defaults off; both options are submitted', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(ok);
    render(<SignUpForm onSubmit={onSubmit} checkStrength={strong} minAge={13} />);
    await user.type(screen.getByLabelText('Email address (optional)'), 'a@b.co');
    const priv = screen.getByLabelText('Only I can unlock my data');
    expect(priv).not.toBeChecked();
    expect(priv).toBeEnabled();
    await user.click(priv);
    await user.click(screen.getByLabelText('Sync my writing (notes, journal, prayers)'));
    await passwords(user); await consent(user);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(onSubmit).toHaveBeenCalledWith({ email: 'a@b.co', password: 'correct horse', consentTerms: true, ageConfirmed: true, private: true, syncWriting: true });
  });

  it('forces private when the server offers no escrow, and requires an email when username-only is off', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<SignUpForm onSubmit={ok} checkStrength={strong} minAge={13} escrowAvailable={false} />);
    await user.type(screen.getByLabelText('Email address (optional)'), 'a@b.co');
    expect(screen.getByLabelText('Only I can unlock my data')).toBeChecked();
    expect(screen.getByLabelText('Only I can unlock my data')).toBeDisabled();
    unmount();
    render(<SignUpForm onSubmit={ok} checkStrength={strong} minAge={13} allowUsernameOnly={false} />);
    await user.type(screen.getByLabelText('Username'), 'pilgrim');
    await passwords(user); await consent(user);
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
    expect(screen.getByLabelText('Email address')).toBeInTheDocument();
  });

  it('shows the explainer and the 409 taken message', () => {
    render(<SignUpForm onSubmit={ok} checkStrength={strong} minAge={13} usernameTaken />);
    expect(screen.getByText(/only used to help you recover your account/)).toBeInTheDocument();
    expect(screen.getByText('That username is taken. Choose another.')).toBeInTheDocument();
    expect(screen.getByText(/works only when "Only I can unlock my data" is off/)).toBeInTheDocument();
  });

  it('keeps the email-or-username hint hidden until the user touches those fields', async () => {
    const user = userEvent.setup();
    render(<SignUpForm onSubmit={ok} checkStrength={strong} minAge={13} />);
    expect(screen.queryByText('Enter an email address or a username.')).toBeNull();
    await user.type(screen.getByLabelText('Username'), 'pilgrim');
    expect(screen.queryByText('Enter an email address or a username.')).toBeNull();
    await user.clear(screen.getByLabelText('Username'));
    expect(screen.getByText('Enter an email address or a username.')).toBeInTheDocument();
  });
});

describe('AccountPanel (accounts v2)', () => {
  const status = { state: 'idle' as const, pending: 0, opaque: 0 };
  const base = { status, usage: { bytesUsed: 1, quotaBytes: 10 }, devices: [], onSyncNow: vi.fn(), onRevoke: ok, onChangePassword: vi.fn(), onNewRecoveryCode: vi.fn(), onSignOut: ok };

  it('shows no-email, username, mode, local-only count and the buttons call back', async () => {
    const user = userEvent.setup();
    const cb = { onIdentity: vi.fn(), onMode: vi.fn(), onTrash: vi.fn(), onActivity: vi.fn(), onSyncWriting: vi.fn() };
    render(<AccountPanel {...base} {...cb} username="pilgrim" mode="private" localOnly={3} syncWriting={false} />);
    // a username-only account is shown by its username (no "No email", no separate Username row)
    expect(screen.queryByText('No email')).not.toBeInTheDocument();
    expect(screen.getByText('pilgrim')).toBeInTheDocument();
    expect(screen.getByText('Only I can unlock')).toBeInTheDocument();
    expect(screen.getByText('3 items kept on this device only')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Email and username' }));
    await user.click(screen.getByRole('button', { name: 'Change protection' }));
    await user.click(screen.getByRole('button', { name: 'Recently deleted' }));
    await user.click(screen.getByRole('button', { name: 'Recent activity' }));
    await user.click(screen.getByRole('switch', { name: /Sync my writing/ }));
    for (const f of Object.values(cb)) expect(f).toHaveBeenCalledTimes(1);
  });

  it('shows and dismisses the recovery notice and the rotate prompt', async () => {
    const user = userEvent.setup();
    const onDismissRecoveryNotice = vi.fn();
    const onRotate = vi.fn();
    render(<AccountPanel {...base} email="a@b.co" mode="recoverable" lastRecoveryAt="2026-11-01T10:00:00Z" onDismissRecoveryNotice={onDismissRecoveryNotice} rotateRecommended onRotate={onRotate} />);
    expect(screen.getByText(/recovered by email on/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissRecoveryNotice).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Create new keys' }));
    expect(onRotate).toHaveBeenCalled();
  });
});

describe('IdentityPanel', () => {
  it('adds an email, asking for the password', async () => {
    const user = userEvent.setup();
    const onSetEmail = vi.fn(ok);
    render(<IdentityPanel username="pilgrim" mode="private" onSetEmail={onSetEmail} onRemoveEmail={ok} onSetUsername={ok} />);
    await user.click(screen.getByRole('button', { name: 'Add an email' }));
    await user.type(screen.getByLabelText('New email address'), 'a@b.co');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Current password'), 'pw');
    await user.click(save);
    expect(onSetEmail).toHaveBeenCalledWith({ email: 'a@b.co', password: 'pw' });
  });

  it('shows the pending address and blocks removal unless there is a username and private mode', () => {
    const { unmount } = render(<IdentityPanel email="a@b.co" emailPending="new@b.co" mode="private" onSetEmail={ok} onRemoveEmail={ok} onSetUsername={ok} />);
    expect(screen.getByText('new@b.co')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove email' })).toBeDisabled();
    unmount();
    const r = render(<IdentityPanel email="a@b.co" username="pilgrim" mode="recoverable" onSetEmail={ok} onRemoveEmail={ok} onSetUsername={ok} />);
    expect(within(r.container).getByRole('button', { name: 'Remove email' })).toBeDisabled();
    r.unmount();
    render(<IdentityPanel email="a@b.co" username="pilgrim" mode="private" onSetEmail={ok} onRemoveEmail={ok} onSetUsername={ok} />);
    expect(screen.getByRole('button', { name: 'Remove email' })).toBeEnabled();
  });

  it('removes the email with the password and validates a new username', async () => {
    const user = userEvent.setup();
    const onRemoveEmail = vi.fn(ok);
    const onSetUsername = vi.fn(ok);
    render(<IdentityPanel email="a@b.co" username="pilgrim" mode="private" onSetEmail={ok} onRemoveEmail={onRemoveEmail} onSetUsername={onSetUsername} />);
    await user.click(screen.getByRole('button', { name: 'Change username' }));
    await user.type(screen.getByLabelText('New username'), 'x');
    await user.type(screen.getByLabelText('Current password'), 'pw');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText(/Use 3 to 32 characters/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('New username'), 'yz');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSetUsername).toHaveBeenCalledWith({ username: 'xyz', password: 'pw' });
    await user.click(await screen.findByRole('button', { name: 'Remove email' }));
    await user.type(screen.getByLabelText('Current password'), 'pw2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onRemoveEmail).toHaveBeenCalledWith({ password: 'pw2' });
  });
});

describe('IdentityPanel resend (review 1 #8)', () => {
  it('offers Resend only for a pending email and confirms once sent', async () => {
    const user = userEvent.setup();
    const onResend = vi.fn(ok);
    const { unmount } = render(<IdentityPanel email="a@b.co" mode="private" onSetEmail={ok} onRemoveEmail={ok} onSetUsername={ok} onResendEmail={onResend} />);
    expect(screen.queryByRole('button', { name: 'Resend the link' })).toBeNull();
    unmount();
    render(<IdentityPanel emailPending="new@b.co" username="u" mode="private" onSetEmail={ok} onRemoveEmail={ok} onSetUsername={ok} onResendEmail={onResend} />);
    await user.click(screen.getByRole('button', { name: 'Resend the link' }));
    expect(onResend).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Link sent again.')).toBeInTheDocument();
  });
});

describe('ModeSetting escrowStored (review 1 #3)', () => {
  it('lets "Only I can unlock" be submitted while a wrap is stored but the mode reads private', async () => {
    const user = userEvent.setup();
    const onSetMode = vi.fn(ok);
    render(<ModeSetting mode="private" hasVerifiedEmail={false} escrowAvailable escrowStored onSetMode={onSetMode} />);
    await user.type(screen.getByLabelText('Your password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Change setting' }));
    expect(onSetMode).toHaveBeenCalledWith({ mode: 'private', password: 'pw', clearHistory: true });
  });

  it('without a stored wrap a private account has nothing to submit', async () => {
    const user = userEvent.setup();
    render(<ModeSetting mode="private" hasVerifiedEmail escrowAvailable onSetMode={ok} />);
    await user.type(screen.getByLabelText('Your password'), 'pw');
    expect(screen.getByRole('button', { name: 'Change setting' })).toBeDisabled();
  });
});

describe('ModeSetting', () => {
  it('going private warns, offers history clearing (default on) and submits', async () => {
    const user = userEvent.setup();
    const onSetMode = vi.fn(ok);
    render(<ModeSetting mode="recoverable" hasVerifiedEmail escrowAvailable onSetMode={onSetMode} />);
    await user.click(screen.getByRole('radio', { name: /Only I can unlock/ }));
    expect(screen.getByText('Going private signs out your other devices.')).toBeInTheDocument();
    expect(screen.getByLabelText(/clear the 30-day history/)).toBeChecked();
    await user.type(screen.getByLabelText('Your password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Change setting' }));
    expect(onSetMode).toHaveBeenCalledWith({ mode: 'private', password: 'pw', clearHistory: true });
  });

  it('can be unchecked, and recoverable needs a verified email and escrow', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ModeSetting mode="private" hasVerifiedEmail={false} escrowAvailable onSetMode={ok} />);
    expect(screen.getByRole('radio', { name: /we can help you recover it/ })).toBeDisabled();
    expect(screen.getByText('This needs a verified email address.')).toBeInTheDocument();
    unmount();
    const onSetMode = vi.fn(ok);
    render(<ModeSetting mode="recoverable" hasVerifiedEmail escrowAvailable onSetMode={onSetMode} />);
    await user.click(screen.getByRole('radio', { name: /Only I can unlock/ }));
    await user.click(screen.getByLabelText(/clear the 30-day history/));
    await user.type(screen.getByLabelText('Your password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Change setting' }));
    expect(onSetMode).toHaveBeenCalledWith({ mode: 'private', password: 'pw', clearHistory: false });
  });

  it('shows the stale-escrow hint and re-adds the wrap by choosing recoverable', async () => {
    const user = userEvent.setup();
    const onSetMode = vi.fn(ok);
    render(<ModeSetting mode="private" hasVerifiedEmail escrowAvailable escrowStale onSetMode={onSetMode} />);
    expect(screen.getByText(/email recovery is paused/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /we can help you recover it/ }));
    await user.type(screen.getByLabelText('Your password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Change setting' }));
    expect(onSetMode).toHaveBeenCalledWith({ mode: 'recoverable', password: 'pw', clearHistory: false });
  });
});

describe('SyncWritingSetting', () => {
  it('turning on needs no password; turning off confirms and asks for it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(ok);
    const { rerender } = render(<SyncWritingSetting enabled={false} onChange={onChange} />);
    await user.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith({ enabled: true });
    rerender(<SyncWritingSetting enabled onChange={onChange} />);
    await user.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/removed from the server and its 30-day history/)).toBeInTheDocument();
    const off = screen.getByRole('button', { name: /Turn off/ });
    expect(off).toBeDisabled();
    await user.type(screen.getByLabelText('Your password'), 'pw');
    await user.click(off);
    expect(onChange).toHaveBeenLastCalledWith({ enabled: false, password: 'pw' });
  });
});

describe('RestoreForm', () => {
  it('restores with a strong matching password; the no-sign-in box flips signIn', async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn(ok);
    render(<RestoreForm mode="recoverable" checkStrength={strong} onRestore={onRestore} onStartFresh={ok} />);
    await user.type(screen.getByLabelText('New password'), 'correct horse');
    await user.type(screen.getByLabelText('Confirm new password'), 'correct horse');
    const submit = screen.getByRole('button', { name: 'Restore my account' });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(onRestore).toHaveBeenLastCalledWith({ newPassword: 'correct horse', signIn: true });
    await user.click(screen.getByLabelText(/don't sign in here/));
    await user.click(submit);
    expect(onRestore).toHaveBeenLastCalledWith({ newPassword: 'correct horse', signIn: false });
  });

  it('start fresh asks the email to be retyped when the account has one; private accounts go straight there', async () => {
    const user = userEvent.setup();
    const onStartFresh = vi.fn(ok);
    const { unmount } = render(<RestoreForm mode="recoverable" hasEmail checkStrength={strong} onRestore={ok} onStartFresh={onStartFresh} />);
    await user.click(screen.getByRole('button', { name: 'Start fresh instead' }));
    await user.type(screen.getByLabelText('New password'), 'correct horse');
    await user.type(screen.getByLabelText('Confirm new password'), 'correct horse');
    const submit = screen.getByRole('button', { name: 'Start over' });
    expect(submit).toBeDisabled(); // email not retyped
    await user.type(screen.getByLabelText('Retype your account email address'), 'a@b.co');
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(onStartFresh).toHaveBeenCalledWith({ newPassword: 'correct horse', email: 'a@b.co' });
    unmount();
    render(<RestoreForm mode="private" checkStrength={strong} onRestore={ok} onStartFresh={ok} />);
    expect(screen.getByText(/Only I can unlock/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Retype your account email address')).toBeNull();
  });
});

describe('RecentlyDeleted', () => {
  const items = [
    { id: 'n1', type: 'user_note', typeLabel: 'Notes', summary: 'Romans note', deletedAt: '2026-11-01T10:00:00Z' },
    { id: 'n2', type: 'user_note', typeLabel: 'Notes', summary: 'John note', deletedAt: '2026-11-02T10:00:00Z' },
    { id: 'h1', type: 'user_text_markup', typeLabel: 'Highlights', summary: 'Gen 1:1', deletedAt: '2026-11-03T10:00:00Z' },
  ];
  it('groups by type, restores a selection and one item, and shows the skipped report', async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn(async () => ({ restored: 1, skipped: [{ id: 'n2', summary: 'John note', reason: 'its parent is gone' }] }));
    render(<RecentlyDeleted items={items} onRestore={onRestore} />);
    expect(screen.getByRole('heading', { name: 'Notes' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Highlights' })).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: /Restore selected/ });
    expect(btn).toBeDisabled();
    await user.click(screen.getByLabelText('Romans note'));
    await user.click(screen.getByLabelText('John note'));
    await user.click(screen.getByRole('button', { name: 'Restore selected (2)' }));
    expect(onRestore).toHaveBeenLastCalledWith(['n1', 'n2']);
    expect(await screen.findByText('1 items restored.')).toBeInTheDocument();
    expect(screen.getByText(/John note: its parent is gone/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore: Gen 1:1' }));
    expect(onRestore).toHaveBeenLastCalledWith(['h1']);
  });
  it('select all and an empty state', async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn(ok);
    const { unmount } = render(<RecentlyDeleted items={items} onRestore={onRestore} />);
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Restore selected (3)' }));
    expect(onRestore).toHaveBeenLastCalledWith(['n1', 'n2', 'h1']);
    unmount();
    render(<RecentlyDeleted items={[]} onRestore={ok} />);
    expect(screen.getByText('Nothing was deleted recently.')).toBeInTheDocument();
  });
});

describe('ItemHistory', () => {
  const versions = [
    { id: 'v2', at: '2026-11-02T10:00:00Z', device: 'Phone', text: 'one\ntwo' },
    { id: 'v1', at: '2026-11-01T10:00:00Z', device: 'Laptop', text: 'one\nzero\ntwo' },
    { id: 'v0', at: '2026-10-30T10:00:00Z', device: 'Laptop', text: '', deleted: true },
  ];
  it('lists versions, diffs the selected one against now and restores it', async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn(ok);
    const { container } = render(<ItemHistory versions={versions} current={'one\ntwo\nthree'} onRestore={onRestore} />);
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(container.querySelectorAll('[data-op="add"]')).toHaveLength(1);
    expect(container.querySelector('[data-op="add"]')).toHaveTextContent('three');
    await user.click(within(screen.getAllByRole('option')[1]).getByRole('button'));
    expect(container.querySelector('[data-op="del"]')).toHaveTextContent('zero');
    await user.click(screen.getByRole('button', { name: 'Restore this version' }));
    expect(onRestore).toHaveBeenCalledWith('v1');
  });
  it('says when nothing differs and when there are no versions', () => {
    const { unmount } = render(<ItemHistory versions={[versions[0]]} current={'one\ntwo'} onRestore={ok} />);
    expect(screen.getByText('Same as now.')).toBeInTheDocument();
    unmount();
    render(<ItemHistory versions={[]} current="" onRestore={ok} />);
    expect(screen.getByText('No earlier versions.')).toBeInTheDocument();
  });
});

describe('Activity partial batch', () => {
  it('shows "N+ items" and asks for the whole batch count before undoing', async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn(async (_id: string, o?: { confirm?: boolean }) => (o?.confirm === false ? { skipped: [], needsConfirm: 5000 } : { skipped: [] }));
    const items = [{ id: 'i1', summary: 'a', typeLabel: 'Notes', op: 'add' as const }];
    render(<Activity batches={[{ id: 'p1', at: '2026-11-02T10:00:00Z', device: 'Phone', items, undoDeletes: 1, partial: true }]} onUndo={onUndo} />);
    expect(screen.getByText('1+ items in this change')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledWith('p1', { confirm: false });
    expect((await screen.findAllByText(/5000|5,000/)).length).toBeGreaterThan(0);
  });
});

describe('Activity', () => {
  const batches: ActivityBatch[] = [
    { id: 'b1', at: '2026-11-02T10:00:00Z', device: 'Phone', items: [{ id: 'i1', summary: 'Romans note', typeLabel: 'Notes', op: 'edit' }, { id: 'i2', summary: 'Gen 1:1', typeLabel: 'Highlights', op: 'delete' }], undoDeletes: 0 },
    { id: 'b2', at: '2026-11-01T10:00:00Z', device: 'Laptop', items: [{ id: 'i3', summary: 'x', typeLabel: 'Notes', op: 'add' }], undoDeletes: 25 },
    { id: '0000000000000000', at: '2026-10-30T10:00:00Z', device: 'Laptop', system: true, items: [] },
  ];
  it('shows batches with op badges, hides Undo on system batches and undoes directly under the threshold', async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn(async () => ({ skipped: [{ summary: 'Gen 1:1', reason: 'changed since' }] }));
    render(<Activity batches={batches} onUndo={onUndo} />);
    expect(screen.getByText('Initial upload')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Undo' })).toHaveLength(2);
    expect(screen.getByText('Deleted')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Undo' })[0]);
    expect(onUndo).toHaveBeenCalledWith('b1');
    expect(await screen.findByText(/Gen 1:1: changed since/)).toBeInTheDocument();
  });
  it('asks to confirm when the undo would delete more than the threshold', async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn(ok);
    render(<Activity batches={batches} onUndo={onUndo} confirmThreshold={10} />);
    await user.click(screen.getAllByRole('button', { name: 'Undo' })[1]);
    expect(onUndo).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('25');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onUndo).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole('button', { name: 'Undo' })[1]);
    await user.click(screen.getByRole('button', { name: 'Yes, continue' }));
    expect(onUndo).toHaveBeenCalledWith('b2');
  });
});

describe('SyncPausedBanner and ConfirmDeletesDialog', () => {
  const deletes = [{ typeLabel: 'Notes', count: 40 }, { typeLabel: 'Highlights', count: 3 }];
  it('send variant: Continue / Keep them', async () => {
    const user = userEvent.setup();
    const onContinue = vi.fn(); const onKeep = vi.fn();
    render(<SyncPausedBanner direction="send" deletes={deletes} onContinue={onContinue} onKeep={onKeep} />);
    expect(screen.getByText('Notes: 40')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep mine' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Keep them' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onKeep).toHaveBeenCalled(); expect(onContinue).toHaveBeenCalled();
  });
  it('receive variant: Keep mine', async () => {
    const user = userEvent.setup();
    const onKeep = vi.fn();
    render(<SyncPausedBanner direction="receive" deletes={deletes} onContinue={vi.fn()} onKeep={onKeep} />);
    expect(screen.queryByRole('button', { name: 'Keep them' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Keep mine' }));
    expect(onKeep).toHaveBeenCalled();
  });
  it('dialog confirms and cancels (Escape too)', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(); const onCancel = vi.fn();
    render(<ConfirmDeletesDialog count={12} byType={deletes} onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByRole('heading')).toHaveTextContent('Delete 12 items?');
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Yes, continue' }));
    expect(onConfirm).toHaveBeenCalled();
  });
});

describe('review 2 fixes', () => {
  const idle = { state: 'idle' as const, pending: 0, opaque: 0 };
  const panel = { status: idle, usage: { bytesUsed: 1, quotaBytes: 10 }, devices: [], onSyncNow: vi.fn(), onRevoke: ok, onChangePassword: vi.fn(), onNewRecoveryCode: vi.fn(), onSignOut: ok };

  it('#3 sign-up: the "we cannot reset it" warning only shows for a private account', async () => {
    const user = userEvent.setup();
    render(<SignUpForm onSubmit={ok} checkStrength={strong} minAge={13} />);
    expect(screen.getByText(/we cannot reset it for you/)).toBeInTheDocument();           // no email: forced private
    await user.type(screen.getByLabelText(/Email address/), 'a@b.co');
    expect(screen.queryByText(/we cannot reset it for you/)).toBeNull();
    expect(screen.getByText(/we can help you recover them by email/)).toBeInTheDocument();
    await user.click(screen.getByLabelText(/Only I can unlock my data/));
    expect(screen.getByText(/we cannot reset it for you/)).toBeInTheDocument();
  });

  it('#5 stale wrap: choosing Recoverable again is a change while the mode reads recoverable', async () => {
    const user = userEvent.setup();
    const onSetMode = vi.fn(ok);
    render(<ModeSetting mode="recoverable" hasVerifiedEmail escrowAvailable escrowStale onSetMode={onSetMode} />);
    await user.type(screen.getByLabelText('Your password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Change setting' }));
    expect(onSetMode).toHaveBeenCalledWith({ mode: 'recoverable', password: 'pw', clearHistory: false });
  });

  it('#6 unverified: no "Current setting" on Recoverable, a "once verified" note, and honest panel text', () => {
    const m = render(<ModeSetting mode="recoverable" hasVerifiedEmail={false} escrowAvailable onSetMode={ok} />);
    expect(m.container.querySelector('.kth-account__tag')).toBeNull();
    expect(screen.getByText('Recoverable once your email is verified.')).toBeInTheDocument();
    m.unmount();
    const p = render(<AccountPanel {...panel} mode="recoverable" emailVerified={false} />);
    expect(screen.getByText('Recoverable once your email is verified')).toBeInTheDocument();
    expect(screen.queryByText('Encrypted, and we can help you recover it')).toBeNull();
    p.unmount();
    const q = render(<AccountPanel {...panel} mode="recoverable" escrowStale />);
    expect(screen.getByText('Email recovery is paused')).toBeInTheDocument();
    q.unmount();
    render(<AccountPanel {...panel} mode="recoverable" emailVerified />);
    expect(screen.getByText('Encrypted, and we can help you recover it')).toBeInTheDocument();
  });

  it('#6 removal is blocked only while recovery really works (verified, stored, current)', () => {
    const props = { email: 'a@b.co', username: 'pilgrim', onSetEmail: ok, onRemoveEmail: ok, onSetUsername: ok };
    const a = render(<IdentityPanel {...props} mode="recoverable" escrowStored emailVerified />);
    expect(screen.getByRole('button', { name: 'Remove email' })).toBeDisabled();
    a.unmount();
    const b = render(<IdentityPanel {...props} mode="recoverable" escrowStored emailVerified={false} />);
    expect(screen.getByRole('button', { name: 'Remove email' })).toBeEnabled();
    b.unmount();
    render(<IdentityPanel {...props} mode="recoverable" escrowStored emailVerified escrowStale />);
    expect(screen.getByRole('button', { name: 'Remove email' })).toBeEnabled();
  });

  it('#7 an unverified email-only account shows a neutral waiting badge, not "Sync problem"', () => {
    const { container } = render(<AccountPanel {...panel} status={{ state: 'error', pending: 1, opaque: 0, error: { code: 'email_unverified', message: 'x' } }}
      tCount={(k, n) => (k === 'pending' ? `${n} change waiting to sync` : undefined)} />);
    expect(screen.getByText('Waiting for email verification')).toBeInTheDocument();
    expect(screen.queryByText('Sync problem')).toBeNull();
    expect(container.querySelector('.kth-account__badge--waiting')).not.toBeNull();
    expect(container.querySelector('.kth-account__badge--error')).toBeNull();
    expect(screen.getByText('1 change waiting to sync')).toBeInTheDocument();
  });

  it('#7 counts use the host formatter when given', () => {
    render(<AccountPanel {...panel} status={{ ...idle, pending: 2 }} localOnly={1} tCount={(k, n) => `${k}:${n}`} />);
    expect(screen.getByText('pending:2')).toBeInTheDocument();
    expect(screen.getByText('localOnly:1')).toBeInTheDocument();
  });

  it('#11 the retention text comes from the host', () => {
    render(<RecentlyDeleted items={[]} onRestore={ok} intro="Deleted items are kept for 7 days." />);
    expect(screen.getByText('Deleted items are kept for 7 days.')).toBeInTheDocument();
  });

  it('nit: space before the Current setting tag; the current version is marked and not restorable', async () => {
    const user = userEvent.setup();
    const m = render(<ModeSetting mode="private" hasVerifiedEmail escrowAvailable onSetMode={ok} />);
    expect(m.container.querySelector('label[for$="-private"]')!.textContent).toBe('Only I can unlock Current setting');
    m.unmount();
    const versions = [
      { id: 'v2', at: '2026-11-02T10:00:00Z', device: 'Phone', text: 'two', current: true },
      { id: 'v1', at: '2026-11-01T10:00:00Z', device: 'Laptop', text: 'one' },
    ];
    const onRestore = vi.fn(ok);
    render(<ItemHistory versions={versions} current="two" onRestore={onRestore} />);
    expect(screen.getByText('Current')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore this version' })).toBeEnabled();   // opens on the older version
    await user.click(within(screen.getAllByRole('option')[0]).getByRole('button'));
    expect(screen.getByRole('button', { name: 'Restore this version' })).toBeDisabled();
  });
});
