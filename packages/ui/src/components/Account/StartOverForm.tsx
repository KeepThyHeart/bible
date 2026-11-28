import { useState } from 'react';
import type { FormEvent } from 'react';
import { ErrorLine, TextField } from './fields';
import { DEFAULT_START_OVER_LABELS } from './labels';
import { PasswordStrengthMeter, usePasswordStrength } from './PasswordStrengthMeter';
import type { StartOverFormProps } from './types';

const MIN_SCORE = 3;

/** Reset-link "start over": a new password for an empty account; the email is retyped when the account has one. */
export function StartOverForm({ hasEmail, checkStrength, onSubmit, busy = false, error, labels }: StartOverFormProps) {
  const l = { ...DEFAULT_START_OVER_LABELS, ...labels };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const strength = usePasswordStrength(password, checkStrength);
  const differ = confirm !== '' && confirm !== password;
  const canSubmit = !busy && (!hasEmail || email.trim() !== '') && strength !== null && strength.score >= MIN_SCORE && password === confirm;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    onSubmit({ newPassword: password, ...(hasEmail ? { email: email.trim() } : {}) }).catch(() => undefined);
  }

  return (
    <form className="kth-account" onSubmit={submit} noValidate>
      <h2 className="kth-account__title">{l.title}</h2>
      <p className="kth-account__intro">{l.intro}</p>
      <p className="kth-account__notice">{l.warning}</p>
      {hasEmail ? <TextField label={l.email} type="email" value={email} onChange={setEmail} autoComplete="off" disabled={busy} /> : null}
      <TextField label={l.newPassword} type="password" value={password} onChange={setPassword} autoComplete="new-password" disabled={busy} />
      <PasswordStrengthMeter strength={strength} label={l.strength} scoreLabels={[]} minScore={MIN_SCORE} tooWeak={l.tooWeak} active={password !== ''} />
      <TextField label={l.confirmPassword} type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" disabled={busy} invalid={differ} />
      {differ ? <p className="kth-account__error" role="alert">{l.passwordsDiffer}</p> : null}
      <ErrorLine text={error} />
      <div className="kth-account__actions">
        <button type="submit" className="kth-btn kth-btn--danger" disabled={!canSubmit} aria-busy={busy || undefined}>{busy ? l.busy : l.submit}</button>
      </div>
    </form>
  );
}
