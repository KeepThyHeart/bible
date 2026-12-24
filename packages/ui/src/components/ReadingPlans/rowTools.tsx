/** The day editor's row buttons (up, down, add after, delete) and drag-and-drop reordering by a handle. */
import { useState } from 'react';
import type { DragEvent } from 'react';

const icon = (d: string) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const UP = 'M12 19V5M5 12l7-7 7 7';
const DOWN = 'M12 5v14M5 12l7 7 7-7';
const PLUS = 'M12 5v14M5 12h14';
const TRASH = 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5';
const GRIP = 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01';

export interface RowToolsProps {
  labels: { up: string; down: string; insert: string; remove: string };
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  /** Add an empty row right after this one. */
  onInsert: () => void;
  onRemove: () => void;
}

export function RowTools({ labels, first, last, onUp, onDown, onInsert, onRemove }: RowToolsProps) {
  return (
    <div className="kth-rp-tools">
      <button type="button" className="kth-btn kth-rp-tools__btn" aria-label={labels.up} title={labels.up} disabled={first} onClick={onUp}>{icon(UP)}</button>
      <button type="button" className="kth-btn kth-rp-tools__btn" aria-label={labels.down} title={labels.down} disabled={last} onClick={onDown}>{icon(DOWN)}</button>
      <button type="button" className="kth-btn kth-rp-tools__btn" aria-label={labels.insert} title={labels.insert} onClick={onInsert}>{icon(PLUS)}</button>
      <button type="button" className="kth-btn kth-rp-tools__btn kth-rp-tools__btn--delete" aria-label={labels.remove} title={labels.remove} onClick={onRemove}>{icon(TRASH)}</button>
    </div>
  );
}

/** `items` with the one at `from` moved to index `to`. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * Reorder rows by dragging a handle (mouse only: the up and down buttons are the keyboard way). Put `rowProps(i)` on
 * each row and render `handle(i)` in it.
 */
export function useRowDrag(onMove: (from: number, to: number) => void, title: string) {
  const [drag, setDrag] = useState<{ from: number; gap: number | null } | null>(null);
  /** The gap (0 = before the first row) nearest the pointer. */
  const gapAt = (e: DragEvent<HTMLElement>, i: number) => {
    const box = e.currentTarget.getBoundingClientRect();
    return e.clientY < box.top + box.height / 2 ? i : i + 1;
  };
  const rowProps = (i: number) => {
    // The gaps on either side of the dragged row change nothing, so they show no line.
    const gap = drag && drag.gap !== drag.from && drag.gap !== drag.from + 1 ? drag.gap : null;
    return {
      'data-dragging': drag?.from === i ? '' : undefined,
      'data-drop': gap === i ? 'before' : gap === i + 1 ? 'after' : undefined,
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!drag) return; // something else is being dragged over the page
        e.preventDefault();
        e.stopPropagation();
        const next = gapAt(e, i);
        if (next !== drag.gap) setDrag({ ...drag, gap: next });
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!drag) return;
        e.preventDefault();
        e.stopPropagation();
        const at = gapAt(e, i);
        const to = at > drag.from ? at - 1 : at;
        setDrag(null);
        if (to !== drag.from) onMove(drag.from, to);
      },
    };
  };
  const handle = (i: number) => (
    <span
      className="kth-rp-tools__handle"
      draggable
      aria-hidden="true"
      title={title}
      onDragStart={(e: DragEvent<HTMLElement>) => {
        e.stopPropagation();
        const row = e.currentTarget.parentElement;
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', '');
          if (row) e.dataTransfer.setDragImage(row, 0, 0);
        }
        setDrag({ from: i, gap: null });
      }}
      onDragEnd={() => setDrag(null)}
    >
      {icon(GRIP)}
    </span>
  );
  return { rowProps, handle };
}
