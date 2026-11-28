import { useState } from 'react';
import { ConfirmDeletesDialog } from './ConfirmDeletesDialog';
import { ErrorLine } from './fields';
import { DEFAULT_ACTIVITY_LABELS } from './labels';
import { SkippedReport } from './SkippedReport';
import type { ActivityBatch, ActivityOp, ActivityProps, UndoReport } from './types';
import { fill, formatDateTime } from './util';

export function Activity({ batches, onUndo, confirmThreshold = 10, maxItemsShown = 5, busy = false, error, labels, confirmLabels }: ActivityProps) {
  const l = { ...DEFAULT_ACTIVITY_LABELS, ...labels };
  const [working, setWorking] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<ActivityBatch | null>(null);
  const [exactDeletes, setExactDeletes] = useState<number | null>(null);
  const [reports, setReports] = useState<Record<string, UndoReport>>({});
  const opLabel: Record<ActivityOp, string> = { add: l.opAdd, edit: l.opEdit, delete: l.opDelete };

  async function undo(b: ActivityBatch, probe = false) {
    setConfirming(null);
    setWorking(b.id);
    try {
      // A partial batch's delete count is unknown here: the host counts the whole batch first (`confirm: false`).
      const r = probe ? await onUndo(b.id, { confirm: false }) : await onUndo(b.id);
      if (r && r.needsConfirm !== undefined) { setExactDeletes(r.needsConfirm); setConfirming(b); }
      else if (r) setReports((s) => ({ ...s, [b.id]: r }));
    } catch { /* the host reports failures */ } finally { setWorking(null); }
  }
  function ask(b: ActivityBatch) {
    setExactDeletes(null);
    if (b.partial) void undo(b, true);
    else if ((b.undoDeletes ?? 0) > confirmThreshold) setConfirming(b);
    else void undo(b);
  }

  return (
    <section className="kth-account">
      <h2 className="kth-account__title">{l.title}</h2>
      {batches.length === 0 ? <p className="kth-account__muted">{l.empty}</p> : null}
      <ul className="kth-account__devices">
        {batches.map((b) => (
          <li key={b.id} className="kth-account__stack kth-account__section" data-batch={b.id}>
            <div className="kth-account__row kth-account__row--between">
              <div>
                <strong>{formatDateTime(b.at)}</strong>{' '}
                <span className="kth-account__muted">{l.device}: {b.device}</span>
                {b.undone ? <span className="kth-account__tag">{l.undone}</span> : null}
              </div>
              {b.system || b.undone ? null : (
                <button type="button" className="kth-btn kth-btn--sm" disabled={busy || working !== null} aria-busy={working === b.id || undefined} onClick={() => ask(b)}>
                  {working === b.id ? l.busy : l.undo}
                </button>
              )}
            </div>
            {b.system ? <p>{l.system}</p> : (
              <ul className="kth-account__list">
                {b.items.slice(0, maxItemsShown).map((it) => (
                  <li key={it.id}>
                    <span className={`kth-account__op kth-account__op--${it.op}`}>{opLabel[it.op]}</span> {it.typeLabel}: {it.summary}
                  </li>
                ))}
                {b.partial
                  ? <li className="kth-account__muted" data-testid="activity-partial">{fill(l.partial, { n: b.items.length })}</li>
                  : b.items.length > maxItemsShown ? <li className="kth-account__muted">{fill(l.more, { n: b.items.length - maxItemsShown })}</li> : null}
              </ul>
            )}
            {reports[b.id] ? <SkippedReport title={l.skippedTitle} items={reports[b.id].skipped} /> : null}
          </li>
        ))}
      </ul>
      {confirming ? (
        <ConfirmDeletesDialog count={exactDeletes ?? confirming.undoDeletes ?? 0} labels={confirmLabels} onCancel={() => setConfirming(null)} onConfirm={() => { void undo(confirming); }} />
      ) : null}
      <ErrorLine text={error} />
    </section>
  );
}
