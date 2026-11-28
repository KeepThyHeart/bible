import { useMemo, useState } from 'react';
import { ErrorLine } from './fields';
import { DEFAULT_RECENTLY_DELETED_LABELS } from './labels';
import { SkippedReport } from './SkippedReport';
import type { RecentlyDeletedProps, RestoreReport } from './types';
import { fill, formatDateTime } from './util';

export function RecentlyDeleted({ items, onRestore, busy = false, error, labels, intro }: RecentlyDeletedProps) {
  const l = { ...DEFAULT_RECENTLY_DELETED_LABELS, ...labels };
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const [report, setReport] = useState<RestoreReport | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, typeof items>();
    for (const it of items) m.set(it.typeLabel, [...(m.get(it.typeLabel) ?? []), it]);
    return [...m.entries()];
  }, [items]);
  const disabled = busy || working;
  const live = new Set(items.map((i) => i.id));
  const chosen = [...selected].filter((id) => live.has(id));

  function toggle(id: string, on: boolean) {
    setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  }
  async function restore(ids: string[]) {
    if (ids.length === 0) return;
    setWorking(true);
    try {
      const r = await onRestore(ids);
      setReport(r ?? null);
      setSelected(new Set());
    } catch { /* the host reports failures */ } finally { setWorking(false); }
  }

  return (
    <section className="kth-account">
      <h2 className="kth-account__title">{l.title}</h2>
      <p className="kth-account__intro">{intro ?? l.intro}</p>
      {items.length === 0 ? <p className="kth-account__muted">{l.empty}</p> : (
        <div className="kth-account__actions">
          <button type="button" className="kth-btn kth-btn--sm" disabled={disabled} onClick={() => setSelected(new Set(items.map((i) => i.id)))}>{l.selectAll}</button>
          <button type="button" className="kth-btn kth-btn--sm" disabled={disabled || chosen.length === 0} onClick={() => setSelected(new Set())}>{l.selectNone}</button>
          <button type="button" className="kth-btn kth-btn--sm kth-btn--primary" disabled={disabled || chosen.length === 0} aria-busy={working || undefined}
            onClick={() => { void restore(chosen); }}>{working ? l.busy : fill(l.restoreSelected, { n: chosen.length })}</button>
        </div>
      )}
      {groups.map(([typeLabel, list]) => (
        <div key={typeLabel} className="kth-account__section kth-account__group">
          <h3 className="kth-account__subtitle">{typeLabel}</h3>
          <ul className="kth-account__devices">
            {list.map((it) => (
              <li key={it.id} className="kth-account__device">
                <div className="kth-account__check">
                  <input id={`rd-${it.id}`} type="checkbox" checked={selected.has(it.id)} disabled={disabled} onChange={(e) => toggle(it.id, e.currentTarget.checked)} />
                  <div>
                    <label htmlFor={`rd-${it.id}`}>{it.summary}</label>
                    <p className="kth-field__hint">{l.deleted}: {formatDateTime(it.deletedAt)}</p>
                  </div>
                </div>
                <button type="button" className="kth-btn kth-btn--sm" disabled={disabled} aria-label={`${l.restore}: ${it.summary}`} onClick={() => { void restore([it.id]); }}>{l.restore}</button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {report ? <p role="status">{fill(l.restoredCount, { n: report.restored })}</p> : null}
      {report ? <SkippedReport title={l.skippedTitle} items={report.skipped} /> : null}
      <ErrorLine text={error} />
    </section>
  );
}
