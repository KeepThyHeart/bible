import { useState } from 'react';
import type { FormEvent } from 'react';
import { CheckField, ErrorLine, TextField } from './fields';
import { DEFAULT_SIGN_UP_LABELS } from './labels';
import { PasswordStrengthMeter, usePasswordStrength } from './PasswordStrengthMeter';
import type { SignUpFormProps } from './types';
import { fill, normaliseUsername, safeLinkUrl } from './util';

export function SignUpForm({ onSubmit, checkStrength, minScore = 3, minAge, termsUrl, privacyUrl, escrowAvailable = true, allowUsernameOnly = true, usernameTaken = false, busy = false, error, labels }: SignUpFormProps) {
  const termsHref = safeLinkUrl(termsUrl);
  const privacyHref = safeLinkUrl(privacyUrl);
  const l = { ...DEFAULT_SIGN_UP_LABELS, ...labels };
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [privateOpt, setPrivateOpt] = useState(false);
  const [syncWriting, setSyncWriting] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [terms, setTerms] = useState(false);
  const [age, setAge] = useState(false);
  // The "email or username" hint waits for a submit attempt, or for the user to touch one of the two fields.
  const [attempted, setAttempted] = useState(false);
  const strength = usePasswordStrength(password, checkStrength);
  const differ = confirm !== '' && confirm !== password;
  const strongEnough = strength !== null && strength.score >= minScore;
  const hasEmail = email.trim() !== '';
  const hasUsername = username.trim() !== '';
  const usernameValue = hasUsername ? normaliseUsername(username) : null;
  const usernameBad = hasUsername && usernameValue === null;
  const identityOk = hasEmail || (allowUsernameOnly && usernameValue !== null);
  const forcedPrivate = !hasEmail || !escrowAvailable;
  const isPrivate = forcedPrivate || privateOpt;
  const canSubmit = !busy && identityOk && !usernameBad && strongEnough && password === confirm && terms && age;

  function submit(e: FormEvent) {
    e.preventDefault();
    setAttempted(true);
    if (!canSubmit) return;
    onSubmit({
      ...(hasEmail ? { email: email.trim() } : {}), ...(usernameValue ? { username: usernameValue } : {}),
      password, consentTerms: terms, ageConfirmed: age, private: isPrivate, syncWriting,
    }).catch(() => undefined);
  }

  return (
    <form className="kth-account" onSubmit={submit} noValidate>
      <h2 className="kth-account__title">{l.title}</h2>
      <p className="kth-account__intro">{l.emailExplainer}</p>
      <TextField label={allowUsernameOnly ? l.emailOptional : l.email} type="email" value={email} onChange={(v) => { setEmail(v); setAttempted(true); }} autoComplete="email" disabled={busy} required={!allowUsernameOnly} />
      <TextField label={l.username} value={username} onChange={(v) => { setUsername(v); setAttempted(true); }} autoComplete="username" disabled={busy} required={!hasEmail && allowUsernameOnly}
        invalid={usernameBad || usernameTaken} hint={l.usernameHint} maxLength={64} />
      {usernameBad ? <p className="kth-account__error" role="alert">{l.usernameInvalid}</p> : null}
      {usernameTaken ? <p className="kth-account__error" role="alert">{l.usernameTaken}</p> : null}
      {attempted && !hasEmail && !hasUsername ? <p className="kth-account__muted">{l.usernameOrEmailRequired}</p> : null}
      <TextField label={l.password} type="password" value={password} onChange={setPassword} autoComplete="new-password" disabled={busy} />
      <PasswordStrengthMeter strength={strength} label={l.strength} scoreLabels={l.strengthScores} minScore={minScore} tooWeak={l.tooWeak} active={password !== ''} />
      <TextField label={l.confirmPassword} type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" disabled={busy} invalid={differ} />
      {differ ? <p className="kth-account__error" role="alert">{l.passwordsDiffer}</p> : null}
      <CheckField checked={terms} onChange={setTerms} disabled={busy}>{l.consentTerms}</CheckField>
      {termsUrl || privacyUrl ? (
        <p className="kth-account__links">
          {termsUrl ? (termsHref ? <a href={termsHref} target="_blank" rel="noreferrer noopener">{l.termsLink}</a> : <span>{l.termsLink}</span>) : null}
          {privacyUrl ? (privacyHref ? <a href={privacyHref} target="_blank" rel="noreferrer noopener">{l.privacyLink}</a> : <span>{l.privacyLink}</span>) : null}
        </p>
      ) : null}
      <CheckField checked={age} onChange={setAge} disabled={busy}>{fill(l.ageConfirm, { age: minAge })}</CheckField>
      <CheckField checked={isPrivate} onChange={setPrivateOpt} disabled={busy || forcedPrivate} hint={forcedPrivate ? l.privateModeForced : l.privateModeHint}>{l.privateMode}</CheckField>
      <CheckField checked={syncWriting} onChange={setSyncWriting} disabled={busy} hint={l.syncWritingHint}>{l.syncWriting}</CheckField>
      <p className="kth-account__notice">{isPrivate ? l.noRecoveryWarning : l.recoverableNote}</p>
      <ErrorLine text={error} />
      <div className="kth-account__actions">
        <button type="submit" className="kth-btn kth-btn--primary" disabled={!canSubmit} aria-busy={busy || undefined}>
          {busy ? l.busy : l.submit}
        </button>
      </div>
    </form>
  );
}
