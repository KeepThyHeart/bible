import { useMemo, useState } from 'react';
import { diffLines } from './diff';
import { ErrorLine } from './fields';
import { DEFAULT_ITEM_HISTORY_LABELS } from './labels';
import type { ItemHistoryProps } from './types';
import { formatDateTime } from './util';

export function ItemHistory({ versions, current, onRestore, busy = false, error, labels }: ItemHistoryProps) {
  const l = { ...DEFAULT_ITEM_HISTORY_LABELS, ...labels };
  const [selId, setSelId] = useState<string | null>((versions.find((v) => !v.current) ?? versions[0])?.id ?? null);
  const [working, setWorking] = useState(false);
  const sel = versions.find((v) => v.id === selId) ?? versions.find((v) => !v.current) ?? versions[0];
  // From the chosen version to now: "del" lines are in that version only, "add" lines were added since.
  const ops = useMemo(() => (sel ? diffLines(sel.deleted ? '' : sel.text, current) : []), [sel, current]);
  const changed = ops.some((o) => o.op !== 'same');
  const disabled = busy || working;

  async function restore() {
    if (!sel) return;
    setWorking(true);
    try { await onRestore(sel.id); } catch { /* the host reports failures */ } finally { setWorking(false); }
  }

  return (
    <section className="kth-account">
      <h2 className="kth-account__title">{l.title}</h2>
      {versions.length === 0 ? <p className="kth-account__muted">{l.empty}</p> : (
        <>
          <h3 className="kth-account__subtitle">{l.versions}</h3>
          <ul className="kth-account__devices" role="listbox" aria-label={l.versions}>
            {versions.map((v) => (
              <li key={v.id} role="option" aria-selected={sel?.id === v.id} className="kth-account__device">
                <button type="button" className={sel?.id === v.id ? 'kth-btn kth-btn--sm kth-btn--primary' : 'kth-btn kth-btn--sm'} onClick={() => setSelId(v.id)}>
                  {formatDateTime(v.at)}
                </button>
                <span className="kth-account__muted">{l.device}: {v.device}</span>
                {v.deleted ? <span className="kth-account__tag">{l.deleted}</span> : null}
                {v.current ? <span className="kth-account__tag">{l.current}</span> : null}
              </li>
            ))}
          </ul>
          <h3 className="kth-account__subtitle">{l.diffTitle}</h3>
          {changed ? (
            <pre className="kth-account__diff" aria-label={l.diffTitle}>
              {ops.map((o, i) => (
                <span key={i} className={`kth-account__diff-line kth-account__diff-line--${o.op}`} data-op={o.op}>
                  <span aria-hidden="true">{o.op === 'add' ? '+ ' : o.op === 'del' ? '- ' : '  '}</span>
                  <span className="kth-account__sr">{o.op === 'add' ? l.added : o.op === 'del' ? l.removed : ''}</span>
                  {o.text}{'\n'}
                </span>
              ))}
            </pre>
          ) : <p className="kth-account__muted">{l.noChange}</p>}
          <div className="kth-account__actions">
            <button type="button" className="kth-btn kth-btn--primary" disabled={disabled || !sel || sel.current === true} aria-busy={working || undefined} onClick={() => { void restore(); }}>
              {working ? l.busy : l.restore}
            </button>
          </div>
        </>
      )}
      <ErrorLine text={error} />
    </section>
  );
}
