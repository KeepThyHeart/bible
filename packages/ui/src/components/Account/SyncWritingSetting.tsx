import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ErrorLine, TextField } from './fields';
import { DEFAULT_SYNC_WRITING_LABELS } from './labels';
import type { SyncWritingSettingProps } from './types';

export function SyncWritingSetting({ enabled, onChange, busy = false, error, labels }: SyncWritingSettingProps) {
  const l = { ...DEFAULT_SYNC_WRITING_LABELS, ...labels };
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState('');

  function toggle(next: boolean) {
    if (next) { onChange({ enabled: true }).catch(() => undefined); return; }
    setConfirming(true);
  }
  function turnOff(e: FormEvent) {
    e.preventDefault();
    if (busy || password === '') return;
    onChange({ enabled: false, password }).then(() => { setConfirming(false); setPassword(''); }, () => undefined);
  }

  return (
    <section className="kth-account">
      <h2 className="kth-account__title">{l.title}</h2>
      <div className="kth-account__check">
        <input id={id} type="checkbox" role="switch" checked={enabled} disabled={busy || confirming} onChange={(e) => toggle(e.currentTarget.checked)} aria-describedby={`${id}-hint`} />
        <div>
          <label htmlFor={id}>{l.label}</label>
          <p id={`${id}-hint`} className="kth-field__hint">{l.hint}</p>
        </div>
      </div>
      {confirming ? (
        <form className="kth-account__section kth-account__stack" onSubmit={turnOff} noValidate>
          <p className="kth-account__notice" role="alert">{l.confirmOff}</p>
          <TextField label={l.password} type="password" value={password} onChange={setPassword} autoComplete="current-password" disabled={busy} />
          <ErrorLine text={error} />
          <div className="kth-account__actions">
            <button type="submit" className="kth-btn kth-btn--danger" disabled={busy || password === ''} aria-busy={busy || undefined}>{busy ? l.busy : l.turnOff}</button>
            <button type="button" className="kth-btn kth-btn--ghost" onClick={() => { setConfirming(false); setPassword(''); }}>{l.cancel}</button>
          </div>
        </form>
      ) : <ErrorLine text={error} />}
    </section>
  );
}
