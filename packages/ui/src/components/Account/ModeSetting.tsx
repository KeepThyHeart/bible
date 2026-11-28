import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckField, ErrorLine, TextField } from './fields';
import { DEFAULT_MODE_LABELS } from './labels';
import type { AccountMode, ModeSettingProps } from './types';

export function ModeSetting({ mode, hasVerifiedEmail, escrowAvailable, escrowStale = false, escrowStored = false, onSetMode, onCancel, busy = false, error, labels }: ModeSettingProps) {
  const l = { ...DEFAULT_MODE_LABELS, ...labels };
  const name = useId();
  const [choice, setChoice] = useState<AccountMode>(mode);
  const [clearHistory, setClearHistory] = useState(true);
  const [password, setPassword] = useState('');
  const canRecoverable = hasVerifiedEmail && escrowAvailable;
  const goingPrivate = choice === 'private' && (mode === 'recoverable' || escrowStored);
  // Choosing Recoverable while the stored wrap is stale re-adds a fresh one; choosing private drops a stored wrap.
  const changed = choice !== mode || (choice === 'private' && escrowStored) || (choice === 'recoverable' && escrowStale);
  const canSubmit = !busy && changed && password !== '' && (choice === 'private' || canRecoverable);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    onSetMode({ mode: choice, password, clearHistory: goingPrivate ? clearHistory : false }).then(() => setPassword(''), () => undefined);
  }

  const option = (value: AccountMode, text: string, hint: string, disabled: boolean) => {
    const id = `${name}-${value}`;
    return (
      <div className="kth-account__check">
        <input id={id} type="radio" name={name} value={value} checked={choice === value} disabled={disabled || busy} onChange={() => setChoice(value)} aria-describedby={`${id}-hint`} />
        <div>
          <label htmlFor={id}>{text}{mode === value && !(value === 'recoverable' && !hasVerifiedEmail) ? <>{' '}<span className="kth-account__tag">{l.current}</span></> : null}</label>
          <p id={`${id}-hint`} className="kth-field__hint">{hint}</p>
        </div>
      </div>
    );
  };

  return (
    <form className="kth-account" onSubmit={submit} noValidate>
      <h2 className="kth-account__title">{l.title}</h2>
      {escrowStale ? <p className="kth-account__notice" role="status">{l.escrowStale}</p> : null}
      <div role="radiogroup" aria-label={l.title} className="kth-account__stack">
        {option('recoverable', l.recoverable, l.recoverableHint, !canRecoverable)}
        {option('private', l.private, l.privateHint, false)}
      </div>
      {!escrowAvailable ? <p className="kth-account__muted">{l.noEscrow}</p> : !hasVerifiedEmail ? <p className="kth-account__muted">{l.needsEmail}</p> : null}
      {mode === 'recoverable' && !hasVerifiedEmail ? <p className="kth-account__muted">{l.pendingVerify}</p> : null}
      {goingPrivate ? (
        <>
          <p className="kth-account__notice">{l.signsOutOthers}</p>
          <CheckField checked={clearHistory} onChange={setClearHistory} hint={l.clearHistoryHint} disabled={busy}>{l.clearHistory}</CheckField>
        </>
      ) : null}
      <TextField label={l.password} type="password" value={password} onChange={setPassword} autoComplete="current-password" disabled={busy} />
      <ErrorLine text={error} />
      <div className="kth-account__actions">
        <button type="submit" className="kth-btn kth-btn--primary" disabled={!canSubmit} aria-busy={busy || undefined}>{busy ? l.busy : l.submit}</button>
        {onCancel ? <button type="button" className="kth-btn kth-btn--ghost" onClick={onCancel}>{l.cancel}</button> : null}
      </div>
    </form>
  );
}
