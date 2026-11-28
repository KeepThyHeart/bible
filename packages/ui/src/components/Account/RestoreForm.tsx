import { useState } from 'react';
import type { FormEvent } from 'react';
import { CheckField, ErrorLine, TextField } from './fields';
import { DEFAULT_RESTORE_LABELS } from './labels';
import { PasswordStrengthMeter, usePasswordStrength } from './PasswordStrengthMeter';
import { StartOverForm } from './StartOverForm';
import type { RestoreFormProps } from './types';

const MIN_SCORE = 3;

/** Opened from the reset link. Recoverable accounts restore with a new password; private ones can only start fresh. */
export function RestoreForm({ mode, checkStrength, onRestore, onStartFresh, hasEmail = false, busy = false, error, labels, startOverLabels }: RestoreFormProps) {
  const l = { ...DEFAULT_RESTORE_LABELS, ...labels };
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [noSignIn, setNoSignIn] = useState(false);
  const [fresh, setFresh] = useState(mode === 'private');
  const strength = usePasswordStrength(password, checkStrength);
  const differ = confirm !== '' && confirm !== password;
  const canSubmit = !busy && strength !== null && strength.score >= MIN_SCORE && password === confirm;

  if (fresh || mode === 'private') {
    return (
      <div>
        {mode === 'private' ? <p className="kth-account__intro">{l.privateIntro}</p> : null}
        <StartOverForm hasEmail={hasEmail} checkStrength={checkStrength} onSubmit={onStartFresh} busy={busy} error={error} labels={startOverLabels} />
      </div>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    onRestore({ newPassword: password, signIn: !noSignIn }).catch(() => undefined);
  }

  return (
    <form className="kth-account" onSubmit={submit} noValidate>
      <h2 className="kth-account__title">{l.title}</h2>
      <p className="kth-account__intro">{l.intro}</p>
      <TextField label={l.newPassword} type="password" value={password} onChange={setPassword} autoComplete="new-password" disabled={busy} />
      <PasswordStrengthMeter strength={strength} label={l.strength} scoreLabels={[]} minScore={MIN_SCORE} tooWeak={l.tooWeak} active={password !== ''} />
      <TextField label={l.confirmPassword} type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" disabled={busy} invalid={differ} />
      {differ ? <p className="kth-account__error" role="alert">{l.passwordsDiffer}</p> : null}
      <CheckField checked={noSignIn} onChange={setNoSignIn} disabled={busy}>{l.noSignIn}</CheckField>
      <ErrorLine text={error} />
      <div className="kth-account__actions">
        <button type="submit" className="kth-btn kth-btn--primary" disabled={!canSubmit} aria-busy={busy || undefined}>{busy ? l.busy : l.submit}</button>
        <button type="button" className="kth-account__link" onClick={() => setFresh(true)} disabled={busy}>{l.startFresh}</button>
      </div>
    </form>
  );
}
