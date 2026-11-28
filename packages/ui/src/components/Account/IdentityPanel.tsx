import { useState } from 'react';
import type { FormEvent } from 'react';
import { ErrorLine, TextField } from './fields';
import { DEFAULT_IDENTITY_LABELS } from './labels';
import type { IdentityPanelProps } from './types';
import { normaliseUsername } from './util';

type Editing = null | 'email' | 'username' | 'remove';

export function IdentityPanel({ email, emailPending, username, mode, emailVerified = true, escrowStale = false, escrowStored, onSetEmail, onRemoveEmail, onSetUsername, onResendEmail, onClose, busy = false, error, labels }: IdentityPanelProps) {
  const l = { ...DEFAULT_IDENTITY_LABELS, ...labels };
  const [editing, setEditing] = useState<Editing>(null);
  const [value, setValue] = useState('');
  const [password, setPassword] = useState('');
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  // Email recovery (a stored, current wrap and a verified address) must be switched off before the address can go.
  const recoveryWorks = (escrowStored ?? mode === 'recoverable') && emailVerified && !escrowStale;
  const canRemove = !!email && !!username && !recoveryWorks;
  const usernameValue = editing === 'username' ? normaliseUsername(value) : null;
  const usernameBad = editing === 'username' && value.trim() !== '' && usernameValue === null;
  const valueOk = editing === 'email' ? value.trim() !== '' : editing === 'username' ? usernameValue !== null : true;
  const canSubmit = !busy && editing !== null && valueOk && password !== '';

  function open(e: Editing) { setEditing(e); setValue(''); setPassword(''); }
  function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!canSubmit) return;
    const done = () => { setEditing(null); setPassword(''); setValue(''); };
    const p = editing === 'email' ? onSetEmail({ email: value.trim(), password })
      : editing === 'username' ? onSetUsername({ username: usernameValue ?? '', password })
        : onRemoveEmail({ password });
    p.then(done, () => undefined);
  }

  function resend() {
    if (!onResendEmail || resending) return;
    setResending(true);
    onResendEmail().then(() => setResent(true), () => undefined).finally(() => setResending(false));
  }

  return (
    <section className="kth-account">
      <h2 className="kth-account__title">{l.title}</h2>
      <p className="kth-account__row"><span className="kth-account__muted">{l.email}</span> <strong className="kth-account__email">{email ?? l.noEmail}</strong></p>
      {emailPending ? <p className="kth-account__notice" role="status">{l.pendingEmail} <strong>{emailPending}</strong> {l.verifyHint}</p> : null}
      {emailPending && onResendEmail ? (
        <div className="kth-account__actions">
          <button type="button" className="kth-btn" disabled={busy || resending} onClick={resend}>{l.resend}</button>
          {resent ? <span className="kth-account__muted" role="status">{l.resent}</span> : null}
        </div>
      ) : null}
      <p className="kth-account__row"><span className="kth-account__muted">{l.username}</span> <strong>{username ?? l.noUsername}</strong></p>
      {editing === null ? (
        <div className="kth-account__actions">
          <button type="button" className="kth-btn" onClick={() => open('email')}>{email ? l.changeEmail : l.addEmail}</button>
          <button type="button" className="kth-btn" onClick={() => open('username')}>{username ? l.changeUsername : l.setUsername}</button>
          {email ? <button type="button" className="kth-btn kth-btn--danger" disabled={!canRemove} onClick={() => open('remove')}>{l.removeEmail}</button> : null}
          {onClose ? <button type="button" className="kth-btn kth-btn--ghost" onClick={onClose}>{l.cancel}</button> : null}
        </div>
      ) : null}
      {email && !canRemove && editing === null ? <p className="kth-account__muted">{l.removeEmailBlocked}</p> : null}
      {editing !== null ? (
        <form className="kth-account__section kth-account__stack" onSubmit={submit} noValidate>
          {editing === 'email' ? <TextField label={l.newEmail} type="email" value={value} onChange={setValue} autoComplete="email" disabled={busy} /> : null}
          {editing === 'username' ? <TextField label={l.newUsername} value={value} onChange={setValue} autoComplete="username" disabled={busy} invalid={usernameBad} /> : null}
          {usernameBad ? <p className="kth-account__error" role="alert">{l.usernameInvalid}</p> : null}
          {editing === 'remove' ? <p>{l.removeEmail}: {email}</p> : null}
          <TextField label={l.currentPassword} type="password" value={password} onChange={setPassword} autoComplete="current-password" disabled={busy} />
          <ErrorLine text={error} />
          <div className="kth-account__actions">
            <button type="submit" className="kth-btn kth-btn--primary" disabled={!canSubmit} aria-busy={busy || undefined}>{busy ? l.busy : l.save}</button>
            <button type="button" className="kth-btn kth-btn--ghost" onClick={() => setEditing(null)}>{l.cancel}</button>
          </div>
        </form>
      ) : <ErrorLine text={error} />}
    </section>
  );
}
