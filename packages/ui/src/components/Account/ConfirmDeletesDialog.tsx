import { useEffect, useId, useRef } from 'react';
import { DEFAULT_CONFIRM_DELETES_LABELS } from './labels';
import type { ConfirmDeletesDialogProps } from './types';
import { fill } from './util';

export function ConfirmDeletesDialog({ count, byType, onConfirm, onCancel, labels }: ConfirmDeletesDialogProps) {
  const l = { ...DEFAULT_CONFIRM_DELETES_LABELS, ...labels };
  const tid = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  return (
    <div className="kth-account__dialog" role="alertdialog" aria-modal="true" aria-labelledby={tid} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <h3 id={tid} className="kth-account__subtitle">{fill(l.title, { n: count })}</h3>
      <p>{fill(l.body, { n: count })}</p>
      {byType && byType.length > 0 ? (
        <ul className="kth-account__list">{byType.map((t) => <li key={t.typeLabel}>{t.typeLabel}: {t.count}</li>)}</ul>
      ) : null}
      <div className="kth-account__actions">
        <button type="button" className="kth-btn kth-btn--danger" onClick={onConfirm}>{l.confirm}</button>
        <button type="button" ref={cancel} className="kth-btn kth-btn--ghost" onClick={onCancel}>{l.cancel}</button>
      </div>
    </div>
  );
}
