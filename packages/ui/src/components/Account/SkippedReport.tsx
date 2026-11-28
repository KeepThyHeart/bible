import type { SkippedItem } from './types';

/** Internal: the "these items were skipped" list shown after a restore or undo. Summaries only, never content. */
export function SkippedReport({ title, items }: { title: string; items: SkippedItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="kth-account__notice" role="status">
      <p><strong>{title}</strong></p>
      <ul className="kth-account__list">
        {items.map((s, i) => <li key={s.id ?? i}>{s.summary}: {s.reason}</li>)}
      </ul>
    </div>
  );
}
